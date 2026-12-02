//! The `mcp --http` server. It listens at the address the operator named, warns when that address
//! is not loopback, writes the URL line, and hands each socket to the protocol crate's transport
//! until the run's signal is cancelled.

use std::future::Future;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::pin::pin;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use dns_lookup::{
    AddrInfoHints, AddrInfoIter, LookupError, LookupErrorKind, SockType, getaddrinfo,
};
use loomcli_core::{
    DiagnosticParts, DiagnosticRule, Error, FatalError, InternalError, Log, LogFields, Out,
    RunSignal, View, diagnostic_rule,
};
use loomcli_mcp::{Authorization, HttpOptions, HttpTransport, ToolSource};
use tokio::net::{TcpListener, TcpStream};

use super::address::HttpAddress;
use super::messages;
use super::settings::{Authorize, McpHttpRequest, McpSettings};

/// An `authorize` hook given to `mcp()` that failed while it judged an HTTP request.
const BROKEN_AUTHORIZE_HOOK: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/broken-authorize-hook",
    "Broken MCP authorize hook",
    "The MCP plugin's HTTP server calls the authorize hook with each request's headers, and the hook answers true to serve the request or false to refuse it, without failing. A failure is a defect in the hook: the server answered that request with 500 and kept serving, and it reports the first failure once, when it stops.",
);

/// The Developer Diagnostic's sentence for a failure of the authorize hook, which stays English.
const BROKEN_AUTHORIZE_HOOK_SENTENCE: &str = "The authorize hook given to mcp() threw while it judged a request, so the server answered that request with 500.";

/// The Developer Diagnostic's correction for a failure of the authorize hook.
const BROKEN_AUTHORIZE_HOOK_CORRECTION: &str =
    "Return true or false from authorize for every request, and throw from it for none.";

/// How long the listener waits after an accept error before it accepts again, so a process out of
/// descriptors does not spin.
const ACCEPT_BACKOFF: Duration = Duration::from_millis(10);

/// What the HTTP server reads of the run: the application's name, `log`, `out`, and the signal.
pub(super) struct HttpContext<R> {
    pub(super) name: String,
    pub(super) log: Log,
    pub(super) out: Out<R>,
    pub(super) signal: RunSignal,
}

/// The listener the server accepts sockets from. A test supplies one that fails.
pub(super) trait Listening: Send {
    /// The address it bound.
    fn bound(&self) -> io::Result<SocketAddr>;
    /// The next socket it accepted.
    fn accept(&mut self) -> impl Future<Output = io::Result<TcpStream>> + Send;
}

impl Listening for TcpListener {
    fn bound(&self) -> io::Result<SocketAddr> {
        self.local_addr()
    }

    async fn accept(&mut self) -> io::Result<TcpStream> {
        TcpListener::accept(self).await.map(|(socket, _)| socket)
    }
}

/// The reference spelling of an I/O error's system code, or `unknown` when it carries none.
#[cfg(unix)]
fn code_of(error: &io::Error) -> String {
    use nix::errno::Errno;

    let Some(raw) = error.raw_os_error() else {
        return "unknown".to_owned();
    };
    // libuv spells the shared ENOTSUP / EOPNOTSUPP code ENOTSUP on Linux.
    if raw == Errno::ENOTSUP as i32 {
        return "ENOTSUP".to_owned();
    }
    match Errno::from_raw(raw) {
        // Node's getSystemErrorName spelling for a number it cannot name: a code, not a sentence.
        Errno::UnknownErrno => format!("Unknown system error {}", -i64::from(raw)),
        errno => format!("{errno:?}"),
    }
}

// The non-Unix build falls back to the I/O kinds for the bind-specific messages.
#[cfg(not(unix))]
fn code_of(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::AddrInUse => "EADDRINUSE",
        io::ErrorKind::PermissionDenied => "EACCES",
        io::ErrorKind::AddrNotAvailable => "EADDRNOTAVAIL",
        io::ErrorKind::OutOfMemory => "ENOMEM",
        io::ErrorKind::InvalidInput => "EINVAL",
        _ => "unknown",
    }
    .to_owned()
}

/// Binds the address, a name to the first address it resolves to, or fails with the sentence
/// that names the address and why not.
pub(super) async fn bind(name: &str, address: &HttpAddress) -> Result<TcpListener, Error> {
    bind_with(name, address, lookup, TcpListener::bind).await
}

fn lookup(host: &str) -> Result<AddrInfoIter, LookupError> {
    let hints = AddrInfoHints {
        socktype: SockType::Stream.into(),
        ..AddrInfoHints::default()
    };
    getaddrinfo(Some(host), None, Some(hints))
}

/// Node 22's DNSException names EAI_NONAME and EAI_NODATA ENOTFOUND. For EAI_SYSTEM, libuv
/// uses the underlying errno. Other resolver errors keep their name.
fn lookup_code(error: LookupError) -> String {
    use LookupErrorKind as Kind;

    let code = match error.kind() {
        Kind::NoName | Kind::NoData => "ENOTFOUND",
        Kind::Again => "EAI_AGAIN",
        Kind::Badflags => "EAI_BADFLAGS",
        Kind::Fail => "EAI_FAIL",
        Kind::Family => "EAI_FAMILY",
        Kind::Memory => "EAI_MEMORY",
        Kind::Service => "EAI_SERVICE",
        Kind::Socktype => "EAI_SOCKTYPE",
        Kind::System => return code_of(&error.into()),
        Kind::Unknown | Kind::IO => match error.error_num() {
            // dns-lookup does not classify these statuses. libc omits the platform extensions
            // from Linux and Darwin netdb.h, so use their header values here.
            #[cfg(target_os = "linux")]
            -9 => "EAI_ADDRFAMILY",
            #[cfg(all(target_os = "linux", target_env = "gnu"))]
            -101 => "EAI_CANCELED",
            #[cfg(target_vendor = "apple")]
            1 => "EAI_ADDRFAMILY",
            #[cfg(target_vendor = "apple")]
            12 => "EAI_BADHINTS",
            #[cfg(target_vendor = "apple")]
            13 => "EAI_PROTOCOL",
            #[cfg(any(target_os = "linux", target_vendor = "apple"))]
            nix::libc::EAI_OVERFLOW => "EAI_OVERFLOW",
            _ => return code_of(&error.into()),
        },
    };
    code.to_owned()
}

async fn bind_with<F: Future<Output = io::Result<TcpListener>>>(
    name: &str,
    address: &HttpAddress,
    lookup: impl FnOnce(&str) -> Result<AddrInfoIter, LookupError> + Send + 'static,
    listen: impl FnOnce(SocketAddr) -> F,
) -> Result<TcpListener, Error> {
    let fail = |code: &str| -> Error {
        FatalError::new(messages::bind_failed(name, &address.written, code)).into()
    };
    let resolved = match address.host.parse::<IpAddr>() {
        Ok(ip) => SocketAddr::new(ip, address.port),
        Err(_) => {
            let host = address.host.clone();
            let mut resolved = tokio::task::spawn_blocking(move || lookup(&host))
                .await
                .map_err(|_| fail("unknown"))?
                .map_err(|error| fail(&lookup_code(error)))?;
            let mut socket = resolved
                .next()
                .transpose()
                .map_err(|error| fail(&code_of(&error)))?
                .ok_or_else(|| fail("ENOTFOUND"))?
                .sockaddr;
            socket.set_port(address.port);
            socket
        }
    };
    listen(resolved)
        .await
        .map_err(|error| fail(&code_of(&error)))
}

/// Whether a bound address is loopback: in 127.0.0.0/8, `::1`, or an IPv4-mapped loopback
/// address.
fn is_loopback(bound: IpAddr) -> bool {
    bound.to_canonical().is_loopback()
}

/// The URL line: the endpoint at the host the URL names and the port the server bound. An
/// unspecified address is no address to connect to, so its line names the loopback address that
/// reaches it from this machine.
pub(super) fn endpoint_line(bound: SocketAddr, address: &HttpAddress) -> String {
    let host = match bound.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => "127.0.0.1".to_owned(),
        IpAddr::V6(ip) if ip.is_unspecified() => "[::1]".to_owned(),
        _ => address.url_host.clone(),
    };
    format!("http://{host}:{}/mcp\n", bound.port())
}

/// The warning a bind writes: none on a loopback address, and otherwise open access without an
/// authorize hook, or credentials in the clear with one.
pub(super) fn warning(
    bound: IpAddr,
    address: &HttpAddress,
    hooked: bool,
) -> Option<loomcli_core::Phrase> {
    if is_loopback(bound) {
        None
    } else if hooked {
        Some(messages::cleartext_warning(&address.written))
    } else {
        Some(messages::open_network_warning(&address.written))
    }
}

/// The first failure of the authorize hook in the run, which the server reports once it stops.
type FirstFailure = Arc<Mutex<Option<Error>>>;

/// The author's hook as the transport calls it: each refusal is a `debug` line, and each failure
/// an `error` event that carries it, the first kept for the report when the server stops.
fn authorizer(
    options: HttpOptions,
    log: &Log,
    authorize: Option<Authorize>,
    first: &FirstFailure,
) -> HttpOptions {
    let Some(authorize) = authorize else {
        return options;
    };
    let (log, first) = (log.clone(), Arc::clone(first));
    options.authorize(move |headers| {
        let (authorize, log, first) = (Arc::clone(&authorize), log.clone(), Arc::clone(&first));
        async move {
            match authorize(McpHttpRequest { headers }).await {
                Ok(true) => Authorization::Allowed,
                Ok(false) => {
                    log.debug(messages::UNAUTHORIZED_LINE, ());
                    Authorization::Refused
                }
                Err(error) => {
                    log.error(
                        messages::HOOK_THREW_LINE,
                        LogFields::new().error_field("error", &error),
                    );
                    first
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .get_or_insert(error);
                    Authorization::Failed
                }
            }
        }
    })
}

/// The transport's options: `base`, which holds the token that stops it, with the wrapped hook,
/// the settings' limits, and the `Origin` line.
fn transport_options<R>(
    base: HttpOptions,
    context: &HttpContext<R>,
    settings: &McpSettings,
    first: &FirstFailure,
) -> HttpOptions {
    let log = context.log.clone();
    let options = base
        .max_body_bytes(settings.max_body_bytes)
        .session_idle(settings.session_idle)
        .on_origin_refused(move |origin| {
            log.debug(
                messages::ORIGIN_REFUSED_LINE,
                LogFields::new().field("origin", origin),
            );
        });
    authorizer(options, &context.log, settings.authorize.clone(), first)
}

/// Warns when the bound address is not loopback, then writes the URL line, stdout's one line.
/// A signal cancelled meanwhile writes nothing more.
async fn announce<R: Send + Sync + 'static>(
    context: &HttpContext<R>,
    view: &View<String>,
    bound: SocketAddr,
    address: &HttpAddress,
    hooked: bool,
) -> Result<(), Error> {
    if context.signal.is_cancelled() {
        return Ok(());
    }
    if let Some(warning) = warning(bound.ip(), address, hooked) {
        context.out.warn(warning).await?;
    }
    if context.signal.is_cancelled() {
        return Ok(());
    }
    context
        .out
        .render(&endpoint_line(bound, address), view)
        .await
}

/// Accepts each socket and hands it to the transport until `stopped` resolves, then closes the
/// listener. An accept error is an `error` event, and the listener keeps serving; a connection
/// aborted before its accept is no error.
async fn accept_until_stopped<S: ToolSource, L: Listening>(
    mut listener: L,
    transport: &HttpTransport<S>,
    context_log: &Log,
    stopped: impl Future<Output = ()>,
) {
    let mut stopped = pin!(stopped);
    loop {
        tokio::select! {
            biased;
            () = &mut stopped => return,
            accepted = listener.accept() => match accepted {
                Ok(socket) => transport.watch(socket),
                // A client that reset before its accept is skipped without a line, as libuv's
                // accept loop skips ECONNABORTED.
                Err(error) if error.kind() == io::ErrorKind::ConnectionAborted => {}
                Err(error) => {
                    let code = code_of(&error);
                    // Node's accept error uses the syscall and system code as its message.
                    let message = if code == "unknown" {
                        // Unix TCP listeners supply a system code. Keep a fallback for other errors.
                        error.to_string()
                    } else {
                        format!("accept {code}")
                    };
                    context_log.error(
                        messages::SERVER_ERROR_LINE,
                        LogFields::new()
                            .field("code", code)
                            .field("error", serde_json::json!({"name": "Error", "message": message})),
                    );
                    tokio::select! {
                        () = &mut stopped => return,
                        () = tokio::time::sleep(ACCEPT_BACKOFF) => {}
                    }
                }
            },
        }
    }
}

/// Serves the tools over HTTP on a bound listener until the run's signal is cancelled, and
/// returns once every call has settled. A failed announcement stops the server at once, without
/// the signal, and the run fails with it once every call has settled. When the authorize hook
/// failed during the run, the server reports its first failure once it stops, as a defect.
pub(super) async fn serve_on<S, L, R>(
    context: &HttpContext<R>,
    serving: Serving<'_, S>,
    listener: L,
) -> Result<(), Error>
where
    S: ToolSource,
    L: Listening,
    R: Send + Sync + 'static,
{
    let bound = listener.bound().map_err(|error| -> Error {
        FatalError::new(messages::bind_failed(
            &context.name,
            &serving.address.written,
            code_of(&error),
        ))
        .into()
    })?;
    let first = FirstFailure::default();
    // The server stops on the run's signal, or on its own when the announcement fails.
    let stop = context.signal.token().child_token();
    let options = transport_options(
        HttpOptions::new(stop.clone()),
        context,
        serving.settings,
        &first,
    );
    let transport = serving.server(options);
    let announced = async {
        let announced = announce(
            context,
            serving.view,
            bound,
            serving.address,
            serving.settings.authorize.is_some(),
        )
        .await;
        if announced.is_err() {
            stop.cancel();
        }
        announced
    };
    let accepting = accept_until_stopped(listener, &transport, &context.log, stop.cancelled());
    let (announced, ()) = tokio::join!(announced, accepting);
    transport.closed().await;
    let failure = first.lock().unwrap_or_else(PoisonError::into_inner).take();
    if let Some(failure) = failure {
        return Err(InternalError::new(
            BROKEN_AUTHORIZE_HOOK,
            DiagnosticParts::new(BROKEN_AUTHORIZE_HOOK_SENTENCE)
                .correction(BROKEN_AUTHORIZE_HOOK_CORRECTION),
            failure,
        )
        .into());
    }
    announced
}

/// What `mcp --http` serves: the address, the plugin's settings, the view the URL line renders
/// through, and the server's transport.
pub(super) struct Serving<'a, S> {
    pub(super) address: &'a HttpAddress,
    pub(super) settings: &'a McpSettings,
    pub(super) view: &'a View<String>,
    pub(super) server: &'a (dyn Fn(HttpOptions) -> HttpTransport<S> + Sync),
}

impl<S> Serving<'_, S> {
    fn server(&self, options: HttpOptions) -> HttpTransport<S> {
        (self.server)(options)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use std::future::pending;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use loomcli_core::{
        Application, BoxFuture, Child, Context, Env, ExitCode, InputStream, Libc, LogEvent,
        LogLevel, OutputStream, Plugin, ProcessHandle, ProcessTerminal, ReleaseFacts, RunOptions,
        SignalSource, SpawnRequest,
    };
    use loomcli_mcp::{McpServer, ProtocolError, ServerInfo, Tool, ToolCall, ToolResult};
    use loomcli_testing::{MockFields, MockProcess, mock_process};
    use tokio_util::sync::CancellationToken;

    use super::*;
    use crate::mcp::address::address_of;
    use crate::mcp::plugin::exact_text;

    fn named(written: &str) -> HttpAddress {
        address_of(written).unwrap()
    }

    fn at(address: &str) -> SocketAddr {
        address.parse().unwrap()
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn bind_failure_names_the_system_error() {
        for (raw, code) in [
            (nix::libc::EAFNOSUPPORT, "EAFNOSUPPORT"),
            (nix::libc::EPERM, "EPERM"),
        ] {
            let app = Application::new("fixture").action(move |_: Context| async move {
                bind_with("fixture", &named("0"), lookup, |_| async {
                    Err(io::Error::from_raw_os_error(raw))
                })
                .await?;
                Ok(())
            });
            let process = mock_process(MockFields::new());
            app.run(RunOptions::new().process(process.clone())).await;
            assert_eq!(process.exit_code().map(ExitCode::get), Some(1));
            assert_eq!(process.stdout_text(), "");
            assert_eq!(
                process.stderr_text(),
                format!(
                    "fixture mcp cannot serve at 0, because listening failed with the system error {code}. Run it with another address, or free the one it names.\n"
                )
            );
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn bind_distinguishes_temporary_and_permanent_lookup_errors() {
        use nix::libc::{EAI_AGAIN, EAI_FAIL, EAI_NONAME};

        let host_unresolved = "fixture mcp cannot serve at fixture.invalid:8080, because its host name does not resolve. Run it with an address, or with a host name that resolves.\n";
        for (raw, code, stderr) in [
            (EAI_AGAIN, "EAI_AGAIN", host_unresolved),
            (EAI_NONAME, "ENOTFOUND", host_unresolved),
            #[cfg(any(target_os = "linux", target_vendor = "apple"))]
            (nix::libc::EAI_NODATA, "ENOTFOUND", host_unresolved),
            (
                EAI_FAIL,
                "EAI_FAIL",
                "fixture mcp cannot serve at fixture.invalid:8080, because listening failed with the system error EAI_FAIL. Run it with another address, or free the one it names.\n",
            ),
        ] {
            // The reference uses the same sentence for ENOTFOUND and EAI_AGAIN.
            assert_eq!(lookup_code(LookupError::new(raw)), code);
            let app = Application::new("fixture").action(move |_: Context| async move {
                bind_with(
                    "fixture",
                    &named("fixture.invalid:8080"),
                    move |_| Err(LookupError::new(raw)),
                    |_| async { panic!("attempted to listen after lookup failed") },
                )
                .await?;
                Ok(())
            });
            let process = mock_process(MockFields::new());
            app.run(RunOptions::new().process(process.clone())).await;
            assert_eq!(process.exit_code().map(ExitCode::get), Some(1));
            assert_eq!(process.stdout_text(), "");
            assert_eq!(process.stderr_text(), stderr);
        }
    }

    // What a bind tells the operator, from the reference's `mcp-http.test.ts`.

    #[test]
    fn writes_no_warning_for_a_loopback_address_ipv4_mapped_included() {
        for bound in ["127.0.0.1", "127.0.0.5", "::1", "::ffff:127.0.0.1"] {
            assert!(
                warning(bound.parse().unwrap(), &named("0"), false).is_none(),
                "{bound}"
            );
        }
    }

    #[test]
    fn warns_about_open_access_without_a_hook_and_about_cleartext_credentials_with_one() {
        assert_eq!(
            warning("0.0.0.0".parse().unwrap(), &named("0.0.0.0:8080"), false)
                .as_ref()
                .map(loomcli_core::Phrase::text),
            Some(
                "Serving at 0.0.0.0:8080, which other hosts can reach, with no authorize hook, so any host that reaches it can call the tools without credentials. Serve on 127.0.0.1, or put the server behind something that authenticates."
            )
        );
        assert_eq!(
            warning("10.1.2.3".parse().unwrap(), &named("10.1.2.3:8080"), true)
                .as_ref()
                .map(loomcli_core::Phrase::text),
            Some(
                "Serving at 10.1.2.3:8080 over plain HTTP, so requests and their credentials cross the network unencrypted, where anyone on the path can read and replay them. Put TLS in front of the server, such as a reverse proxy that terminates it."
            )
        );
    }

    #[test]
    fn names_the_loopback_address_that_reaches_an_unspecified_address_in_the_url_line() {
        assert_eq!(
            endpoint_line(at("0.0.0.0:8080"), &named("0.0.0.0:8080")),
            "http://127.0.0.1:8080/mcp\n"
        );
        assert_eq!(
            endpoint_line(at("[::]:8080"), &named("[::]:8080")),
            "http://[::1]:8080/mcp\n"
        );
        assert_eq!(
            endpoint_line(at("[::1]:41000"), &named("[::1]:0")),
            "http://[::1]:41000/mcp\n"
        );
    }

    // The listener's lifecycle, from the reference's `mcp-http-lifecycle.test.ts`.

    struct NoTools;

    impl ToolSource for NoTools {
        async fn list_tools(&self) -> Result<Vec<Tool>, ProtocolError> {
            Ok(Vec::new())
        }

        async fn call_tool(&self, _: ToolCall) -> Result<ToolResult, ProtocolError> {
            Ok(ToolResult::default())
        }
    }

    /// A listener that reports a bound address, cancels the run when it is asked for it if the
    /// test says so, and can fail its first accept with a system error.
    struct FakeListener {
        bound: SocketAddr,
        cancel_on_bound: Option<CancellationToken>,
        fail_first: Option<i32>,
        accepts: Arc<AtomicUsize>,
    }

    impl Listening for FakeListener {
        fn bound(&self) -> io::Result<SocketAddr> {
            if let Some(cancel) = &self.cancel_on_bound {
                cancel.cancel();
            }
            Ok(self.bound)
        }

        async fn accept(&mut self) -> io::Result<TcpStream> {
            let count = self.accepts.fetch_add(1, Ordering::SeqCst);
            if count == 0
                && let Some(code) = self.fail_first
            {
                return Err(io::Error::from_raw_os_error(code));
            }
            pending().await
        }
    }

    /// A stderr that cancels the run once it has written the network warning, as the reference's
    /// test aborts while the warning is written.
    struct CancellingStderr {
        inner: Arc<dyn OutputStream>,
        cancel: Option<CancellationToken>,
    }

    impl OutputStream for CancellingStderr {
        fn write<'a>(&'a self, bytes: &'a [u8]) -> BoxFuture<'a, io::Result<()>> {
            Box::pin(async move {
                let written = self.inner.write(bytes).await;
                if String::from_utf8_lossy(bytes).contains("can call")
                    && let Some(cancel) = &self.cancel
                {
                    cancel.cancel();
                }
                written
            })
        }
    }

    /// A stdout whose every write fails with ENOSPC, a write error other than a closed reader, so
    /// it leaves the run's signal alone.
    struct FullStdout;

    impl OutputStream for FullStdout {
        fn write<'a>(&'a self, _: &'a [u8]) -> BoxFuture<'a, io::Result<()>> {
            Box::pin(async { Err(io::Error::from_raw_os_error(28)) })
        }
    }

    /// The mock process with a stderr that may cancel the run, and a stdout the test may replace.
    struct Process {
        inner: Arc<MockProcess>,
        stderr: Arc<CancellingStderr>,
        stdout: Option<Arc<dyn OutputStream>>,
    }

    impl ProcessHandle for Process {
        fn argv(&self) -> Vec<String> {
            self.inner.argv()
        }
        fn program(&self) -> Vec<String> {
            self.inner.program()
        }
        fn env(&self) -> Env {
            self.inner.env()
        }
        fn cwd(&self) -> io::Result<PathBuf> {
            self.inner.cwd()
        }
        fn home(&self) -> PathBuf {
            self.inner.home()
        }
        fn tmpdir(&self) -> PathBuf {
            self.inner.tmpdir()
        }
        fn platform(&self) -> String {
            self.inner.platform()
        }
        fn arch(&self) -> String {
            self.inner.arch()
        }
        fn libc(&self) -> Option<Libc> {
            self.inner.libc()
        }
        fn uid(&self) -> Option<u32> {
            self.inner.uid()
        }
        fn time_zone(&self) -> String {
            self.inner.time_zone()
        }
        fn release(&self) -> ReleaseFacts {
            self.inner.release()
        }
        fn stdin(&self) -> Arc<dyn InputStream> {
            self.inner.stdin()
        }
        fn stdout(&self) -> Arc<dyn OutputStream> {
            self.stdout.clone().unwrap_or_else(|| self.inner.stdout())
        }
        fn stderr(&self) -> Arc<dyn OutputStream> {
            Arc::clone(&self.stderr) as Arc<dyn OutputStream>
        }
        fn terminal(&self) -> Arc<dyn ProcessTerminal> {
            self.inner.terminal()
        }
        fn signals(&self) -> Arc<dyn SignalSource> {
            self.inner.signals()
        }
        fn spawn(&self, request: SpawnRequest) -> Child {
            self.inner.spawn(request)
        }
        fn set_exit_code(&self, code: ExitCode) {
            self.inner.set_exit_code(code);
        }
    }

    /// How one lifecycle run goes.
    struct Lifecycle {
        argv: Vec<&'static str>,
        bound: &'static str,
        cancel_on_bound: bool,
        cancel_on_warning: bool,
        fail_first: Option<i32>,
    }

    /// What a lifecycle run wrote and logged, and how many accepts the listener saw.
    struct Ran {
        stdout: String,
        stderr: String,
        #[cfg_attr(not(all(feature = "verbose", unix)), allow(dead_code))]
        errors: Vec<LogEvent>,
        #[cfg_attr(not(all(feature = "verbose", unix)), allow(dead_code))]
        accepts: usize,
    }

    /// Runs an application whose action serves on the fake listener until the run is cancelled.
    async fn lifecycle(run: Lifecycle) -> Ran {
        let signal = CancellationToken::new();
        let accepts = Arc::new(AtomicUsize::new(0));
        let listener = Mutex::new(Some(FakeListener {
            bound: at(&format!("{}:1", run.bound)),
            cancel_on_bound: run.cancel_on_bound.then(|| signal.clone()),
            fail_first: run.fail_first,
            accepts: Arc::clone(&accepts),
        }));
        let errors = Arc::new(Mutex::new(Vec::new()));
        let observer = Plugin::new("fixture/observer").on_log({
            let errors = Arc::clone(&errors);
            move |event, _| {
                if event.level == LogLevel::Error {
                    errors.lock().unwrap().push(event.clone());
                }
            }
        });
        let app = Application::new("fixture");
        #[cfg(feature = "verbose")]
        let app = app.plugins((observer, crate::verbose::verbose()));
        #[cfg(not(feature = "verbose"))]
        let app = app.plugins([observer]);
        let app = app.version("1.0.0").action(move |context: Context| {
            let listener = listener.lock().unwrap().take().unwrap();
            async move {
                let server = McpServer::new(ServerInfo::new("fixture", "1.0.0"), NoTools);
                let http = HttpContext {
                    name: "fixture".to_owned(),
                    log: context.log.clone(),
                    out: context.out.clone(),
                    signal: context.signal.clone(),
                };
                let address = named("0");
                let settings = McpSettings::default();
                let view = exact_text();
                let serving = Serving {
                    address: &address,
                    settings: &settings,
                    view: &view,
                    server: &|options| server.http(options),
                };
                serve_on(&http, serving, listener).await
            }
        });
        let inner = mock_process(MockFields::new().argv(run.argv));
        let process = Process {
            inner: Arc::clone(&inner),
            stderr: Arc::new(CancellingStderr {
                inner: inner.stderr(),
                cancel: run.cancel_on_warning.then(|| signal.clone()),
            }),
            stdout: None,
        };
        let running = tokio::spawn(
            app.run(
                RunOptions::new()
                    .process(Arc::new(process) as Arc<dyn ProcessHandle>)
                    .signal(signal.clone()),
            ),
        );
        if !run.cancel_on_bound && !run.cancel_on_warning {
            let started = std::time::Instant::now();
            while accepts.load(Ordering::SeqCst) < usize::from(run.fail_first.is_some()) + 1 {
                assert!(
                    started.elapsed() < Duration::from_secs(10),
                    "the listener never accepted"
                );
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
            signal.cancel();
        }
        tokio::time::timeout(Duration::from_secs(10), running)
            .await
            .expect("the run did not end")
            .unwrap();
        Ran {
            stdout: inner.stdout_text(),
            stderr: inner.stderr_text(),
            errors: std::mem::take(&mut *errors.lock().unwrap()),
            accepts: accepts.load(Ordering::SeqCst),
        }
    }

    // The run installs the verbose plugin for -v, so the test compiles with its feature.
    #[cfg(all(feature = "verbose", unix))]
    #[tokio::test]
    async fn logs_an_accept_error_and_continues_serving() {
        for (raw, code, message) in [
            (nix::libc::EMFILE, "EMFILE", "accept EMFILE"),
            (
                nix::libc::EAFNOSUPPORT,
                "EAFNOSUPPORT",
                "accept EAFNOSUPPORT",
            ),
        ] {
            for verbosity in ["-v", "-vv"] {
                let ran = lifecycle(Lifecycle {
                    argv: vec![verbosity],
                    bound: "127.0.0.1",
                    cancel_on_bound: false,
                    cancel_on_warning: false,
                    fail_first: Some(raw),
                })
                .await;
                assert_eq!(ran.accepts, 2);
                assert_eq!(
                    ran.stderr,
                    format!(
                        "› The HTTP server could not accept a connection ({code}). It will keep serving; free system resources if this continues. error=Error: {message}\n"
                    )
                );
                let [event] = ran.errors.as_slice() else {
                    panic!("expected one error event, got {:?}", ran.errors);
                };
                assert_eq!(
                    serde_json::Value::Object(event.fields.clone()),
                    serde_json::json!({"code": code, "error": {"name": "Error", "message": message}})
                );
            }
        }
    }

    // A client that reset before its accept writes no line at -v, as libuv skips ECONNABORTED.
    #[cfg(all(feature = "verbose", unix))]
    #[tokio::test]
    async fn skips_a_connection_aborted_before_its_accept() {
        let ran = lifecycle(Lifecycle {
            argv: vec!["-v"],
            bound: "127.0.0.1",
            cancel_on_bound: false,
            cancel_on_warning: false,
            fail_first: Some(nix::libc::ECONNABORTED),
        })
        .await;
        assert_eq!(ran.accepts, 2);
        assert_eq!(ran.stderr, "");
    }

    #[tokio::test]
    async fn announces_nothing_when_aborted_during_listen() {
        let ran = lifecycle(Lifecycle {
            argv: vec![],
            bound: "127.0.0.1",
            cancel_on_bound: true,
            cancel_on_warning: false,
            fail_first: None,
        })
        .await;
        assert_eq!((ran.stdout.as_str(), ran.stderr.as_str()), ("", ""));
    }

    #[tokio::test]
    async fn does_not_announce_a_url_when_aborted_while_writing_the_network_warning() {
        let ran = lifecycle(Lifecycle {
            argv: vec![],
            bound: "192.0.2.1",
            cancel_on_bound: false,
            cancel_on_warning: true,
            fail_first: None,
        })
        .await;
        assert!(ran.stderr.contains("can call"), "{}", ran.stderr);
        assert_eq!(ran.stdout, "");
    }

    /// What the failed-announcement run saw when `serve_on` returned: its error, and whether the
    /// run's signal was cancelled.
    type Returned = Arc<Mutex<Option<(Option<String>, bool)>>>;

    // A closed reader cancels the run, and the server stops on that; any other write error leaves
    // the signal alone, and the server stops on its own, as the reference's awaited `announce`
    // rejects the run at once.
    #[tokio::test]
    async fn stops_serving_and_fails_at_once_when_the_url_line_fails_to_write() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let listener = Mutex::new(Some(listener));
        let returned = Returned::default();
        let seen = Arc::clone(&returned);
        let app = Application::new("fixture")
            .version("1.0.0")
            .action(move |context: Context| {
                let listener = listener.lock().unwrap().take().unwrap();
                let seen = Arc::clone(&seen);
                async move {
                    let server = McpServer::new(ServerInfo::new("fixture", "1.0.0"), NoTools);
                    let http = HttpContext {
                        name: "fixture".to_owned(),
                        log: context.log.clone(),
                        out: context.out.clone(),
                        signal: context.signal.clone(),
                    };
                    let (address, settings, view) =
                        (named("0"), McpSettings::default(), exact_text());
                    let serving = Serving {
                        address: &address,
                        settings: &settings,
                        view: &view,
                        server: &|options| server.http(options),
                    };
                    let served = serve_on(&http, serving, listener).await;
                    *seen.lock().unwrap() = Some((
                        served
                            .as_ref()
                            .err()
                            .and_then(Error::foreign)
                            .map(ToString::to_string),
                        context.signal.is_cancelled(),
                    ));
                    served
                }
            });
        let inner = mock_process(MockFields::new());
        let process = Process {
            inner: Arc::clone(&inner),
            stderr: Arc::new(CancellingStderr {
                inner: inner.stderr(),
                cancel: None,
            }),
            stdout: Some(Arc::new(FullStdout)),
        };
        let signal = CancellationToken::new();
        tokio::time::timeout(
            Duration::from_secs(10),
            app.run(
                RunOptions::new()
                    .process(Arc::new(process) as Arc<dyn ProcessHandle>)
                    .signal(signal.clone()),
            ),
        )
        .await
        .expect("the server kept serving after its URL line failed");
        let (error, cancelled) = returned.lock().unwrap().take().unwrap();
        let error = error.expect("serve_on returned no error");
        assert!(error.contains("os error 28"), "{error}");
        assert!(
            !cancelled && !signal.is_cancelled(),
            "the run's signal was cancelled"
        );
        assert!(
            TcpStream::connect(("127.0.0.1", port)).await.is_err(),
            "the listener is still open"
        );
    }
}
