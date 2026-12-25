//! The real process's handle: the one place core reads `std::env`, the real streams, the real
//! signals, and termios, and starts a real child program.

use std::collections::HashSet;
use std::ffi::{OsStr, OsString};
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError, Weak};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

use super::messages;
use super::{
    Child, ChildExit, ChildOutput, ChildProcess, ChildStream, CwdField, Env, InputStream,
    InputTerminal, KillSignal, Libc, NativeEnv, OutputStream, OutputTerminal, ProcessFields,
    ProcessHandle, ProcessSignal, ProcessTerminal, SignalEvent, SignalListener, SignalSource,
    SpawnOptions, SpawnRequest, exact_value, resolved, same_stream,
};
use crate::failures::ExitCode;
use crate::shipping::{DirectoryFacts, ReleaseFacts, absolute_variable, read_small_file};
use crate::support::BoxFuture;

/// `SIGKILL`'s number, the same on every Unix.
pub(crate) const KILL_NUMBER: i32 = 9;

/// The largest source file the real reader reads, 1 MiB.
const SOURCE_LIMIT: u64 = 1024 * 1024;

/// The folder for temporary files when the environment names none, on Linux and macOS alike.
const DEFAULT_TMPDIR: &str = "/tmp";

/// A lock that a panic elsewhere left poisoned still guards plain data, so it is taken as it is.
fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A process signal's number on this platform.
pub(crate) fn signal_number(signal: ProcessSignal) -> i32 {
    #[cfg(unix)]
    {
        use signal_hook::consts::signal::{SIGCONT, SIGHUP, SIGINT, SIGQUIT, SIGTERM, SIGTSTP};
        match signal {
            ProcessSignal::Hup => SIGHUP,
            ProcessSignal::Int => SIGINT,
            ProcessSignal::Quit => SIGQUIT,
            ProcessSignal::Term => SIGTERM,
            ProcessSignal::Tstp => SIGTSTP,
            ProcessSignal::Cont => SIGCONT,
        }
    }
    #[cfg(not(unix))]
    {
        match signal {
            ProcessSignal::Hup => 1,
            ProcessSignal::Int => 2,
            ProcessSignal::Quit => 3,
            ProcessSignal::Term => 15,
            ProcessSignal::Tstp => 20,
            ProcessSignal::Cont => 18,
        }
    }
}

/// The real process's handle, with the fields that replace its own.
struct RealProcess {
    fields: ProcessFields,
}

/// The real process's handle, each supplied field replacing its own.
pub(super) fn process_handle(fields: ProcessFields) -> Arc<dyn ProcessHandle> {
    Arc::new(RealProcess { fields })
}

impl ProcessHandle for RealProcess {
    fn argv(&self) -> Vec<OsString> {
        self.fields
            .argv
            .clone()
            .unwrap_or_else(|| std::env::args_os().skip(1).collect())
    }

    fn program(&self) -> Vec<String> {
        match &self.fields.program {
            Some(program) => program.clone(),
            None => vec![executable().to_string_lossy().into_owned()],
        }
    }

    fn native_program(&self) -> Vec<OsString> {
        match &self.fields.program {
            Some(program) => program.iter().map(OsString::from).collect(),
            None => vec![executable().into_os_string()],
        }
    }

    fn env(&self) -> Env {
        match &self.fields.env {
            Some(env) => env.clone(),
            None => process_env(),
        }
    }

    fn native_env(&self) -> NativeEnv {
        match &self.fields.env {
            Some(_) => NativeEnv::new(),
            None => process_native_env(),
        }
    }

    fn cwd(&self) -> io::Result<PathBuf> {
        match &self.fields.cwd {
            Some(CwdField::Read(read)) => read(),
            Some(CwdField::Path(path)) if path.is_absolute() => Ok(path.clone()),
            Some(CwdField::Path(path)) => Ok(resolved(&std::env::current_dir()?, path)),
            None => std::env::current_dir(),
        }
    }

    fn ceiling(&self) -> io::Result<Option<PathBuf>> {
        Ok(self.fields.ceiling.clone())
    }

    fn home(&self) -> PathBuf {
        if let Some(home) = &self.fields.home {
            return home.clone();
        }
        match absolute_variable(exact_value(&self.native_env(), &self.env(), "HOME")) {
            Some(home) => home.to_path_buf(),
            None => database_home(),
        }
    }

    fn tmpdir(&self) -> PathBuf {
        if let Some(tmpdir) = &self.fields.tmpdir {
            return tmpdir.clone();
        }
        absolute_variable(exact_value(&self.native_env(), &self.env(), "TMPDIR"))
            .unwrap_or(Path::new(DEFAULT_TMPDIR))
            .to_path_buf()
    }

    fn platform(&self) -> String {
        match &self.fields.platform {
            Some(platform) => platform.clone(),
            None => process_platform().to_owned(),
        }
    }

    fn arch(&self) -> String {
        match &self.fields.arch {
            Some(arch) => arch.clone(),
            None => process_arch().to_owned(),
        }
    }

    fn runtime(&self) -> Option<String> {
        match &self.fields.runtime {
            Some(runtime) => runtime.clone(),
            None => option_env!("LOOM_BUILD_TARGET").map(str::to_owned),
        }
    }

    fn libc(&self) -> Option<Libc> {
        match self.fields.libc {
            Some(libc) => libc,
            None => process_libc(),
        }
    }

    fn uid(&self) -> Option<u32> {
        match self.fields.uid {
            Some(uid) => uid,
            None => process_uid(),
        }
    }

    fn locale(&self) -> Option<&str> {
        self.fields.locale.as_deref()
    }

    fn time_zone(&self) -> String {
        match &self.fields.time_zone {
            Some(zone) => zone.clone(),
            None => process_time_zone(),
        }
    }

    fn release(&self) -> ReleaseFacts {
        match &self.fields.release {
            Some(release) => release.clone(),
            None => ReleaseFacts::baked(),
        }
    }

    fn release_for(&self, application: &str, directories: &DirectoryFacts) -> ReleaseFacts {
        match &self.fields.release {
            Some(release) => release.clone(),
            None => {
                ReleaseFacts::baked().with_installation(application, directories, &executable())
            }
        }
    }

    fn read_source(&self, path: &str, cwd: &str) -> Option<String> {
        match &self.fields.read_source {
            Some(read) => read(path, cwd),
            None => read_source_file(path, cwd),
        }
    }

    fn stdin(&self) -> Arc<dyn InputStream> {
        match &self.fields.stdin {
            Some(stdin) => Arc::clone(stdin),
            None => real_stdin(),
        }
    }

    fn stdout(&self) -> Arc<dyn OutputStream> {
        match &self.fields.stdout {
            Some(stdout) => Arc::clone(stdout),
            None => real_stdout(),
        }
    }

    fn stderr(&self) -> Arc<dyn OutputStream> {
        match &self.fields.stderr {
            Some(stderr) => Arc::clone(stderr),
            None => real_stderr(),
        }
    }

    fn terminal(&self) -> Arc<dyn ProcessTerminal> {
        match &self.fields.terminal {
            Some(terminal) => Arc::clone(terminal),
            None => Arc::new(RealTerminal),
        }
    }

    fn signals(&self) -> Arc<dyn SignalSource> {
        real_signals()
    }

    fn spawn(&self, request: SpawnRequest) -> Child {
        start_child(
            request,
            &self.native_env(),
            &HandleStreams {
                stdin: self.stdin(),
                stdout: self.stdout(),
                stderr: self.stderr(),
            },
        )
    }

    /// Writes nothing: a Rust process has no exit code a library can set, so the process exits with
    /// the code its `main` returns, which is the `ExitCode` `run` resolves.
    fn set_exit_code(&self, _code: ExitCode) {}

    fn publish_env(&self, name: &str, value: &str) {
        if self.fields.env.is_none() && self.fields.cwd.is_none() {
            publish(name, value);
        }
    }
}

/// The running executable's path, or the first word the process started with when the platform
/// cannot name it.
fn executable() -> PathBuf {
    std::env::current_exe().unwrap_or_else(|_| {
        std::env::args_os()
            .next()
            .map(PathBuf::from)
            .unwrap_or_default()
    })
}

/// The variables environment preparation published to the real process. Rust 2024 makes writing
/// the process environment `unsafe`, so the real handle keeps them here and every real handle's
/// `env` reads them beside the process's own.
fn published() -> &'static Mutex<Env> {
    static PUBLISHED: OnceLock<Mutex<Env>> = OnceLock::new();
    PUBLISHED.get_or_init(|| Mutex::new(Env::new()))
}

/// Publishes one environment addition, unless the process already holds the variable, an empty one
/// included, or an earlier addition published it.
fn publish(name: &str, value: &str) {
    if std::env::var_os(name).is_none() {
        locked(published())
            .entry(name.to_owned())
            .or_insert_with(|| value.to_owned());
    }
}

/// The process's environment, each name and value decoded as UTF-8 with replacement characters,
/// with what environment preparation published beside it.
fn process_env() -> Env {
    let mut env: Env = std::env::vars_os()
        .map(|(name, value)| {
            (
                name.to_string_lossy().into_owned(),
                value.to_string_lossy().into_owned(),
            )
        })
        .collect();
    for (name, value) in locked(published()).iter() {
        env.entry(name.clone()).or_insert_with(|| value.clone());
    }
    env
}

/// The process's variables whose values are outside UTF-8, which `process_env` cannot hold as they
/// are. An addition never replaces one, because `publish` keeps every variable the process holds.
fn process_native_env() -> NativeEnv {
    std::env::vars_os()
        .filter(|(_, value)| value.to_str().is_none())
        .filter_map(|(name, value)| Some((name.into_string().ok()?, value)))
        .collect()
}

/// The process's platform in the reference's spelling.
fn process_platform() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        "solaris" | "illumos" => "sunos",
        other => other,
    }
}

/// The process's architecture in the reference's spelling.
fn process_arch() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        "powerpc" => "ppc",
        "powerpc64" => "ppc64",
        "loongarch64" => "loong64",
        other => other,
    }
}

/// The C library this binary links on Linux: glibc for a GNU target, musl for any other, and none
/// off Linux. A Rust binary's C library is fixed when it compiles, so no report is read.
fn process_libc() -> Option<Libc> {
    if cfg!(target_os = "linux") {
        Some(if cfg!(target_env = "gnu") {
            Libc::Glibc
        } else {
            Libc::Musl
        })
    } else {
        None
    }
}

/// The process's user id, on Unix.
fn process_uid() -> Option<u32> {
    #[cfg(unix)]
    {
        Some(rustix::process::getuid().as_raw())
    }
    #[cfg(not(unix))]
    {
        None
    }
}

/// The IANA time zone the process resolves, which honours `TZ`: a `TZ` that names a zone in the
/// time zone database reads that zone, and an empty one or one the database does not hold, such as
/// a POSIX rule like `UTC0`, reads `UTC`. With no `TZ`, the system's zone, else `UTC`.
fn process_time_zone() -> String {
    zone_of(std::env::var_os("TZ").map(|zone| zone.to_string_lossy().into_owned()))
}

/// The IANA time zone a `TZ` value reads, or the system's when it is unset.
fn zone_of(tz: Option<String>) -> String {
    let utc = || "UTC".to_owned();
    match tz {
        Some(zone) => {
            let name = zone.strip_prefix(':').unwrap_or(&zone);
            super::resolve_time_zone(name).unwrap_or_else(utc)
        }
        None => jiff::tz::TimeZone::try_system()
            .ok()
            .and_then(|zone| zone.iana_name().map(str::to_owned))
            .unwrap_or_else(utc),
    }
}

/// The home the system's user database lists for the process's user when it is absolute, else empty.
/// The lookup goes through the C library, so it reaches every database the name service does.
fn database_home() -> PathBuf {
    #[cfg(unix)]
    {
        if let Some(uid) = process_uid()
            && let Ok(Some(user)) = nix::unistd::User::from_uid(nix::unistd::Uid::from_raw(uid))
            && user.dir.is_absolute()
        {
            return user.dir;
        }
    }
    PathBuf::new()
}

/// The reader the real handle supplies: one UTF-8 file whose path lies under the working directory
/// once both resolve through symbolic links, a regular file of at most 1 MiB. Any other path and
/// any failure answer `None`.
fn read_source_file(path: &str, cwd: &str) -> Option<String> {
    let file = std::fs::canonicalize(path).ok()?;
    let root = std::fs::canonicalize(cwd).ok()?;
    let within = file.strip_prefix(&root).ok()?;
    if within.as_os_str().is_empty() {
        return None;
    }
    read_small_file(&file, SOURCE_LIMIT)
}

// The real streams.

/// The real process's stdout or stderr. A write is synchronous, as a Rust program's own writes
/// are, and flushed at once; a closed reader answers `BrokenPipe`, because Rust ignores `SIGPIPE`.
struct RealOutput {
    stderr: bool,
}

// A shutdown drain checks Loom's write guards without waiting for std's locks.
static STDOUT_WRITE: Mutex<()> = Mutex::new(());
static STDERR_WRITE: Mutex<()> = Mutex::new(());

impl RealOutput {
    fn write_blocking(&self, bytes: &[u8]) -> io::Result<()> {
        if self.stderr {
            let _write = locked(&STDERR_WRITE);
            let mut stream = io::stderr().lock();
            stream.write_all(bytes)?;
            stream.flush()
        } else {
            let _write = locked(&STDOUT_WRITE);
            let mut stream = io::stdout().lock();
            stream.write_all(bytes)?;
            stream.flush()
        }
    }

    fn write_at_shutdown(&self, bytes: &[u8]) -> io::Result<()> {
        #[cfg(unix)]
        {
            use rustix::fs::{FileType, fstat};
            use std::os::fd::AsFd;

            let (stdout, stderr) = (io::stdout(), io::stderr());
            let (fd, peer, pipe_path) = if self.stderr {
                (stderr.as_fd(), stdout.as_fd(), "/proc/self/fd/2")
            } else {
                (stdout.as_fd(), stderr.as_fd(), "/proc/self/fd/1")
            };
            let stat = fstat(fd)?;
            let kind = FileType::from_raw_mode(stat.st_mode);
            if !matches!(
                kind,
                FileType::RegularFile | FileType::CharacterDevice | FileType::BlockDevice
            ) {
                // Duplicated descriptors share flags and a destination. Try both guards in
                // the same order so a drain cannot overlap a peer write or restore its flags.
                let shared = fstat(peer)
                    .is_ok_and(|peer| (peer.st_dev, peer.st_ino) == (stat.st_dev, stat.st_ino));
                let _stdout = (!self.stderr || shared)
                    .then(|| try_output_lock(&STDOUT_WRITE))
                    .transpose()?;
                let _stderr = (self.stderr || shared)
                    .then(|| try_output_lock(&STDERR_WRITE))
                    .transpose()?;
                return write_shutdown_nonblocking(
                    fd,
                    bytes,
                    (kind == FileType::Fifo).then_some(pipe_path),
                );
            }
        }
        self.write_blocking(bytes)
    }
}

impl OutputStream for RealOutput {
    fn write<'a>(&'a self, bytes: &'a [u8]) -> BoxFuture<'a, io::Result<()>> {
        Box::pin(async move { self.write_blocking(bytes) })
    }
}

/// Real stream writes during a signal shutdown drain. A stalled write drops the rest of its
/// stream so the reader sees a prefix of that stream's queued bytes.
#[derive(Default)]
pub(crate) struct ShutdownOutput {
    stdout_stalled: bool,
    stderr_stalled: bool,
}

impl ShutdownOutput {
    /// Handles writes to the process's real streams.
    pub(crate) fn write(&mut self, stream: &Arc<dyn OutputStream>, bytes: &[u8]) -> bool {
        let (output, stalled) = if is_process_stdout(stream) {
            (real_stdout_value(), &mut self.stdout_stalled)
        } else if is_process_stderr(stream) {
            (real_stderr_value(), &mut self.stderr_stalled)
        } else {
            return false;
        };
        *stalled = *stalled || output.write_at_shutdown(bytes).is_err();
        true
    }
}

#[cfg(unix)]
fn try_output_lock(guard: &Mutex<()>) -> io::Result<MutexGuard<'_, ()>> {
    use std::sync::TryLockError;

    match guard.try_lock() {
        Ok(guard) => Ok(guard),
        Err(TryLockError::Poisoned(error)) => Ok(error.into_inner()),
        Err(TryLockError::WouldBlock) => Err(io::ErrorKind::WouldBlock.into()),
    }
}

#[cfg(unix)]
fn write_shutdown_nonblocking(
    fd: std::os::fd::BorrowedFd<'_>,
    bytes: &[u8],
    pipe_path: Option<&str>,
) -> io::Result<()> {
    use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};

    #[cfg(not(target_os = "linux"))]
    let _ = pipe_path;
    let flags = fcntl_getfl(fd)?;
    let write = || write_until_blocked(bytes, |bytes| rustix::io::write(fd, bytes));
    if flags.contains(OFlags::NONBLOCK) {
        return write();
    }
    #[cfg(target_os = "linux")]
    // Reopening a pipe leaves its inherited file description's flags alone. Only a pipe is
    // reopened: it has no offset, where a reopened seekable file would start writing at 0.
    if let Some(pipe_path) = pipe_path
        && let Ok(pipe) = rustix::fs::open(
            pipe_path,
            OFlags::WRONLY | OFlags::NONBLOCK | OFlags::CLOEXEC,
            rustix::fs::Mode::empty(),
        )
    {
        return write_until_blocked(bytes, |bytes| rustix::io::write(&pipe, bytes));
    }

    fcntl_setfl(fd, flags | OFlags::NONBLOCK)?;
    let written = write();
    let restored = fcntl_setfl(fd, flags).map_err(io::Error::from);
    written.and(restored)
}

#[cfg(unix)]
fn write_until_blocked(
    mut bytes: &[u8],
    mut write: impl FnMut(&[u8]) -> rustix::io::Result<usize>,
) -> io::Result<()> {
    while !bytes.is_empty() {
        match write(bytes) {
            Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
            Ok(written) => bytes = &bytes[written..],
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

/// The real stdout, one value for the process, so a handle can tell it is the process's own.
fn real_stdout_value() -> &'static Arc<RealOutput> {
    static STDOUT: OnceLock<Arc<RealOutput>> = OnceLock::new();
    STDOUT.get_or_init(|| Arc::new(RealOutput { stderr: false }))
}

/// The real stderr, one value for the process.
fn real_stderr_value() -> &'static Arc<RealOutput> {
    static STDERR: OnceLock<Arc<RealOutput>> = OnceLock::new();
    STDERR.get_or_init(|| Arc::new(RealOutput { stderr: true }))
}

/// The real stdin, one value for the process, which the signal source's terminal also answers.
fn real_stdin_value() -> &'static Arc<RealStdin> {
    static STDIN: OnceLock<Arc<RealStdin>> = OnceLock::new();
    STDIN.get_or_init(|| Arc::new(RealStdin::default()))
}

fn real_stdout() -> Arc<dyn OutputStream> {
    Arc::clone(real_stdout_value()) as Arc<dyn OutputStream>
}

fn real_stderr() -> Arc<dyn OutputStream> {
    Arc::clone(real_stderr_value()) as Arc<dyn OutputStream>
}

fn real_stdin() -> Arc<dyn InputStream> {
    Arc::clone(real_stdin_value()) as Arc<dyn InputStream>
}

/// Whether `stream` is the real process's stdout.
fn is_process_stdout(stream: &Arc<dyn OutputStream>) -> bool {
    same_stream(stream, &real_stdout())
}

/// Whether `stream` is the real process's stderr.
fn is_process_stderr(stream: &Arc<dyn OutputStream>) -> bool {
    same_stream(stream, &real_stderr())
}

/// Whether `stream` is the real process's stdin.
fn is_process_stdin(stream: &Arc<dyn InputStream>) -> bool {
    same_stream(stream, &real_stdin())
}

/// The real process's stdin.
///
/// A read is served by one reader thread, started at the first read, that reads descriptor 0 only
/// when a read asks, so stdin is never read ahead of a reader and a child that inherits it sees
/// every key no reader asked for. A read a caller abandons leaves its bytes for the next read.
#[derive(Default)]
struct RealStdin {
    /// Bytes pushed back onto the front of the stream, which the next reads answer first.
    pushed: Mutex<Vec<u8>>,
    reader: tokio::sync::Mutex<StdinReader>,
    /// The terminal's settings before raw mode, held while a reader holds it in raw mode.
    #[cfg(unix)]
    raw: Mutex<Option<rustix::termios::Termios>>,
    #[cfg(not(unix))]
    raw: Mutex<Option<()>>,
}

/// The reader thread's two channels and what it read that no read has taken yet.
#[derive(Default)]
struct StdinReader {
    demand: Option<std::sync::mpsc::Sender<usize>>,
    results: Option<tokio::sync::mpsc::UnboundedReceiver<io::Result<Vec<u8>>>>,
    outstanding: bool,
    leftover: Vec<u8>,
    ended: bool,
}

impl StdinReader {
    /// Moves what fits of the bytes read into `buffer`, keeping the rest for the next read.
    fn take_into(&mut self, buffer: &mut [u8]) -> usize {
        let count = buffer.len().min(self.leftover.len());
        buffer[..count].copy_from_slice(&self.leftover[..count]);
        self.leftover.drain(..count);
        count
    }

    /// Starts the reader thread.
    fn start(&mut self) -> io::Result<()> {
        let (demand, requests) = std::sync::mpsc::channel::<usize>();
        let (answers, results) = tokio::sync::mpsc::unbounded_channel();
        std::thread::Builder::new()
            .name("loomcli-stdin".to_owned())
            .spawn(move || {
                while let Ok(size) = requests.recv() {
                    let mut bytes = vec![0; size.clamp(1, 64 * 1024)];
                    let read = loop {
                        match read_descriptor(&mut bytes) {
                            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                            other => break other,
                        }
                    };
                    let answer = read.map(|count| {
                        bytes.truncate(count);
                        bytes
                    });
                    if answers.send(answer).is_err() {
                        break;
                    }
                }
            })?;
        self.demand = Some(demand);
        self.results = Some(results);
        Ok(())
    }
}

/// One read of descriptor 0, past any buffer of the standard library's.
fn read_descriptor(bytes: &mut [u8]) -> io::Result<usize> {
    #[cfg(unix)]
    {
        use std::os::fd::AsFd;
        let stdin = io::stdin();
        rustix::io::read(stdin.as_fd(), bytes).map_err(io::Error::from)
    }
    #[cfg(not(unix))]
    {
        use std::io::Read;
        io::stdin().read(bytes)
    }
}

impl InputStream for RealStdin {
    fn read<'a>(&'a self, buffer: &'a mut [u8]) -> BoxFuture<'a, io::Result<usize>> {
        Box::pin(async move {
            if buffer.is_empty() {
                return Ok(0);
            }
            {
                let mut pushed = locked(&self.pushed);
                if !pushed.is_empty() {
                    let count = buffer.len().min(pushed.len());
                    buffer[..count].copy_from_slice(&pushed[..count]);
                    pushed.drain(..count);
                    return Ok(count);
                }
            }
            let mut reader = self.reader.lock().await;
            if !reader.leftover.is_empty() {
                return Ok(reader.take_into(buffer));
            }
            if reader.ended {
                return Ok(0);
            }
            if reader.demand.is_none() {
                reader.start()?;
            }
            if !reader.outstanding {
                let asked = reader
                    .demand
                    .as_ref()
                    .is_some_and(|demand| demand.send(buffer.len()).is_ok());
                if !asked {
                    reader.ended = true;
                    return Ok(0);
                }
                reader.outstanding = true;
            }
            let answer = match reader.results.as_mut() {
                Some(results) => results.recv().await,
                None => None,
            };
            reader.outstanding = false;
            match answer {
                Some(Ok(bytes)) if !bytes.is_empty() => {
                    reader.leftover = bytes;
                    Ok(reader.take_into(buffer))
                }
                Some(Err(error)) => Err(error),
                Some(Ok(_)) | None => {
                    reader.ended = true;
                    Ok(0)
                }
            }
        })
    }

    fn set_raw_mode(&self, on: bool) -> io::Result<()> {
        #[cfg(unix)]
        {
            use rustix::termios::{
                ControlModes, InputModes, LocalModes, OptionalActions, OutputModes,
                SpecialCodeIndex, isatty, tcgetattr, tcsetattr,
            };
            use std::os::fd::AsFd;

            let stdin = io::stdin();
            let descriptor = stdin.as_fd();
            if !isatty(descriptor) {
                return Err(io::Error::from(io::ErrorKind::Unsupported));
            }
            let mut held = locked(&self.raw);
            if on {
                if held.is_none() {
                    let found = tcgetattr(descriptor)?;
                    // The raw mode Node's terminal stream sets, libuv's: no input processing, no
                    // echo, no canonical lines, no signal keys, one byte per read, and the output
                    // translation kept, so a line feed still returns the carriage.
                    let mut raw = found.clone();
                    raw.input_modes.remove(
                        InputModes::BRKINT
                            | InputModes::ICRNL
                            | InputModes::INPCK
                            | InputModes::ISTRIP
                            | InputModes::IXON,
                    );
                    raw.output_modes.insert(OutputModes::ONLCR);
                    raw.control_modes.insert(ControlModes::CS8);
                    raw.local_modes.remove(
                        LocalModes::ECHO
                            | LocalModes::ICANON
                            | LocalModes::IEXTEN
                            | LocalModes::ISIG,
                    );
                    raw.special_codes[SpecialCodeIndex::VMIN] = 1;
                    raw.special_codes[SpecialCodeIndex::VTIME] = 0;
                    tcsetattr(descriptor, OptionalActions::Drain, &raw)?;
                    *held = Some(found);
                }
            } else if let Some(found) = held.take()
                && let Err(error) = tcsetattr(descriptor, OptionalActions::Drain, &found)
            {
                *held = Some(found);
                return Err(error.into());
            }
            Ok(())
        }
        #[cfg(not(unix))]
        {
            let _ = on;
            Err(io::Error::from(io::ErrorKind::Unsupported))
        }
    }

    fn is_raw(&self) -> bool {
        locked(&self.raw).is_some()
    }

    fn unshift(&self, bytes: &[u8]) {
        let mut pushed = locked(&self.pushed);
        pushed.splice(0..0, bytes.iter().copied());
    }

    fn in_background_job(&self) -> bool {
        #[cfg(unix)]
        {
            use std::os::fd::AsFd;
            let stdin = io::stdin();
            let descriptor = stdin.as_fd();
            if !rustix::termios::isatty(descriptor) {
                return false;
            }
            match rustix::termios::tcgetpgrp(descriptor) {
                Ok(foreground) => foreground != rustix::process::getpgrp(),
                Err(_) => true,
            }
        }
        #[cfg(not(unix))]
        {
            false
        }
    }
}

/// The real process's terminal facts, read when they are asked for.
struct RealTerminal;

impl ProcessTerminal for RealTerminal {
    fn stdin(&self) -> InputTerminal {
        InputTerminal::new(io::stdin().is_terminal())
    }

    fn stdout(&self) -> OutputTerminal {
        #[cfg(unix)]
        {
            use std::os::fd::AsFd;
            output_terminal(io::stdout().as_fd())
        }
        #[cfg(not(unix))]
        {
            OutputTerminal::new(io::stdout().is_terminal(), None, None)
        }
    }

    fn stderr(&self) -> OutputTerminal {
        #[cfg(unix)]
        {
            use std::os::fd::AsFd;
            output_terminal(io::stderr().as_fd())
        }
        #[cfg(not(unix))]
        {
            OutputTerminal::new(io::stderr().is_terminal(), None, None)
        }
    }
}

/// One output descriptor's terminal facts: its kind, and the window's size read now.
#[cfg(unix)]
fn output_terminal(descriptor: std::os::fd::BorrowedFd<'_>) -> OutputTerminal {
    if !rustix::termios::isatty(descriptor) {
        return OutputTerminal::new(false, None, None);
    }
    match rustix::termios::tcgetwinsize(descriptor) {
        Ok(size) => OutputTerminal::new(true, Some(size.ws_col), Some(size.ws_row)),
        Err(_) => OutputTerminal::new(true, None, None),
    }
}

// The real signals.

/// The real process's one signal source, which every handle `process_handle` builds shares.
fn real_signals_value() -> &'static Arc<RealSignals> {
    static SIGNALS: OnceLock<Arc<RealSignals>> = OnceLock::new();
    SIGNALS.get_or_init(|| Arc::new(RealSignals::default()))
}

pub(crate) fn real_signals() -> Arc<dyn SignalSource> {
    Arc::clone(real_signals_value()) as Arc<dyn SignalSource>
}

/// Calls the real process's `exit` listeners with its status. The process has no exit event of its
/// own in Rust, so core's `main` calls this as the run returns.
pub(crate) fn process_exiting(code: i32) {
    real_signals_value().dispatch(SignalEvent::Exit, Some(code));
}

/// The real process's signals. A signal's handler is registered through `signal-hook` the first
/// time a listener listens for it, and stays registered: `signal-hook` cannot give a signal back its
/// default disposition. A handler writes to a socket a thread of the signal's own reads, which calls
/// the listeners, so a listener runs outside the handler and may do anything. A signal that arrives
/// while nothing listens for it, from the terminal, another process, or core's own `raise`, takes
/// its default action there, as it would had no handler ever been registered: an ending signal ends
/// the process through `signal-hook`'s emulation, and `SIGTSTP` stops it with `SIGTSTP` itself,
/// through the audited module `sys`.
#[derive(Default)]
struct RealSignals {
    state: Mutex<SignalState>,
}

#[derive(Default)]
struct SignalState {
    next: u64,
    listeners: Vec<(u64, SignalEvent, SignalListener)>,
    /// The signals whose handler is registered.
    registered: HashSet<i32>,
}

impl RealSignals {
    /// Calls each listener for `event`, in the order they were added, outside the lock, so a
    /// listener may add or remove listeners; one added during the call waits for the next event.
    /// It answers whether any listener heard the event.
    fn dispatch(&self, event: SignalEvent, status: Option<i32>) -> bool {
        let listeners: Vec<SignalListener> = locked(&self.state)
            .listeners
            .iter()
            .filter(|(_, listening, _)| *listening == event)
            .map(|(_, _, listener)| Arc::clone(listener))
            .collect();
        for listener in &listeners {
            listener(status);
        }
        !listeners.is_empty()
    }

    /// Delivers one arrival of `signal` that its handler heard: to the listeners, or, when none
    /// listens now, to the signal's default action.
    #[cfg(unix)]
    fn deliver(&self, signal: ProcessSignal) {
        if !self.dispatch(SignalEvent::Signal(signal), None) {
            self.default_action(signal);
        }
    }

    /// Takes `signal`'s default action: `SIGTSTP` stops the process with its own default action and
    /// returns once the process continues, and any other signal takes `signal-hook`'s emulation,
    /// which ends the process for an ending signal. The stop holds the state's lock, so no handler
    /// registers between the save of `SIGTSTP`'s handler and its restore, and no thread listens for
    /// `SIGTSTP` again before the restore.
    #[cfg(unix)]
    fn default_action(&self, signal: ProcessSignal) {
        if signal == ProcessSignal::Tstp {
            let _state = locked(&self.state);
            if super::sys::stop_by_sigtstp().is_ok() {
                return;
            }
        }
        let _ = signal_hook::low_level::emulate_default_handler(signal_number(signal));
    }

    /// Registers the handler of `signal` and starts its thread, the first time only.
    #[cfg(unix)]
    fn register(state: &mut SignalState, signal: ProcessSignal) {
        let number = signal_number(signal);
        if state.registered.contains(&number) {
            return;
        }
        if let Ok(waker) = Self::listen(signal)
            && signal_hook::low_level::pipe::register(number, waker).is_ok()
        {
            state.registered.insert(number);
        }
    }

    /// Starts the thread that hears `signal` and answers the socket its handler writes to.
    #[cfg(unix)]
    fn listen(signal: ProcessSignal) -> io::Result<std::os::unix::net::UnixStream> {
        use std::io::Read;
        let (mut heard, waker) = std::os::unix::net::UnixStream::pair()?;
        std::thread::Builder::new()
            .name("loomcli-signal".to_owned())
            .spawn(move || {
                let mut bytes = [0_u8; 64];
                loop {
                    match heard.read(&mut bytes) {
                        Ok(0) => break,
                        Ok(count) => {
                            for _ in 0..count {
                                real_signals_value().deliver(signal);
                            }
                        }
                        Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                        Err(_) => break,
                    }
                }
            })?;
        Ok(waker)
    }
}

impl SignalSource for RealSignals {
    fn on(&self, event: SignalEvent, listener: SignalListener) -> u64 {
        let mut state = locked(&self.state);
        let id = state.next;
        state.next += 1;
        state.listeners.push((id, event, listener));
        #[cfg(unix)]
        if let SignalEvent::Signal(signal) = event {
            Self::register(&mut state, signal);
        }
        id
    }

    fn off(&self, id: u64) {
        let mut state = locked(&self.state);
        let Some(at) = state.listeners.iter().position(|(held, _, _)| *held == id) else {
            return;
        };
        // The handler stays registered; a signal nothing listens for takes its default action.
        state.listeners.remove(at);
    }

    fn raise(&self, signal: ProcessSignal) {
        #[cfg(unix)]
        {
            let number = signal_number(signal);
            let heard = locked(&self.state)
                .listeners
                .iter()
                .any(|(_, event, _)| *event == SignalEvent::Signal(signal));
            // A signal a listener hears is delivered to the process, so its handler wakes the
            // listeners. One nothing hears takes its default action at once, which ends the process
            // for an ending signal and stops it for `SIGTSTP`, even after a handler was registered.
            if heard {
                let _ = signal_hook::low_level::raise(number);
            } else {
                self.default_action(signal);
            }
        }
        #[cfg(not(unix))]
        let _ = signal;
    }

    fn terminal(&self) -> Option<Arc<dyn InputStream>> {
        io::stdin().is_terminal().then(real_stdin)
    }
}

// Real child programs.

/// The handle's own streams a child inherits.
struct HandleStreams {
    stdin: Arc<dyn InputStream>,
    stdout: Arc<dyn OutputStream>,
    stderr: Arc<dyn OutputStream>,
}

/// A started child's process: its id, whether it leads a process group, whether it has ended,
/// its exit once it has, and its piped stdin, if any.
struct RealChild {
    pid: Option<u32>,
    group: bool,
    ended: Arc<AtomicBool>,
    exit: watch::Receiver<Option<ChildExit>>,
    io: Weak<ChildIo>,
    stdin: Option<Arc<PipedStdin>>,
}

impl ChildProcess for RealChild {
    fn exited(&self) -> BoxFuture<'_, ChildExit> {
        let mut exit = self.exit.clone();
        Box::pin(async move {
            let settled = match exit.wait_for(Option::is_some).await {
                Ok(settled) => settled.clone(),
                Err(_) => None,
            };
            settled.unwrap_or_else(|| ChildExit::Unstarted {
                error: Arc::new(io::Error::other(
                    messages::RUNTIME_SHUT_DOWN.text().to_owned(),
                )),
            })
        })
    }

    fn kill(&self, signal: KillSignal) {
        if !self.ended.load(Ordering::SeqCst)
            && let Some(pid) = self.pid
        {
            send_signal(pid, signal, self.group);
        }
    }

    fn abandon(&self) {
        if let Some(io) = self.io.upgrade() {
            io.settle(true);
        }
    }

    fn has_stdin(&self) -> bool {
        self.stdin.is_some()
    }

    fn write_stdin(&self, chunk: Vec<u8>) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if let Some(stdin) = &self.stdin {
                stdin.write(&chunk).await;
            }
        })
    }

    fn end_stdin(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if let Some(stdin) = &self.stdin {
                stdin.end().await;
            }
        })
    }
}

/// A child's piped stdin, which the caller writes while the child runs. A write resolves once the
/// pipe takes its bytes, and `end` once the pipe is closed. The host closes it when the runtime
/// reports the child's exit and on abandonment, and every call then pending resolves. Nothing
/// fails: a chunk the closed pipe refuses is dropped.
struct PipedStdin {
    pipe: tokio::sync::Mutex<Option<tokio::process::ChildStdin>>,
    /// Cancelled when the host closes the pipe.
    closed: CancellationToken,
    /// Set once the caller ends stdin, after which a write does nothing.
    ending: AtomicBool,
}

impl PipedStdin {
    fn new(pipe: Option<tokio::process::ChildStdin>) -> Self {
        Self {
            pipe: tokio::sync::Mutex::new(pipe),
            closed: CancellationToken::new(),
            ending: AtomicBool::new(false),
        }
    }

    /// Writes `chunk` in call order, since the lock queues callers fairly, until the host closes the
    /// pipe. A pipe that refuses the write, because the child closed its stdin, is dropped.
    async fn write(&self, chunk: &[u8]) {
        if self.closed.is_cancelled() || self.ending.load(Ordering::SeqCst) {
            return;
        }
        self.closed
            .run_until_cancelled(async {
                let mut pipe = self.pipe.lock().await;
                if let Some(writer) = pipe.as_mut()
                    && writer.write_all(chunk).await.is_err()
                {
                    *pipe = None;
                }
            })
            .await;
        self.drop_if_closed();
    }

    /// Ends stdin: once the writes queued before it are done, drops the pipe, which closes it. A
    /// second call resolves once the first has closed it. Stdin is ending only once this call holds
    /// the pipe, so a caller that drops the call while it still waits has ended nothing.
    async fn end(&self) {
        if self.closed.is_cancelled() {
            return;
        }
        self.closed
            .run_until_cancelled(async {
                let mut pipe = self.pipe.lock().await;
                self.ending.store(true, Ordering::SeqCst);
                if let Some(mut writer) = pipe.take() {
                    let _ = writer.shutdown().await;
                }
            })
            .await;
        self.drop_if_closed();
    }

    /// Closes the host's end of the pipe and resolves every pending call. A call that holds the
    /// lock drops the pipe itself once its cancellation lets the lock go.
    fn close(&self) {
        self.closed.cancel();
        self.drop_if_closed();
    }

    fn drop_if_closed(&self) {
        if self.closed.is_cancelled()
            && let Ok(mut pipe) = self.pipe.try_lock()
        {
            pipe.take();
        }
    }
}

/// How the runtime reported a child's exit: the code a shell reports, and the signal's name, if one
/// ended it.
type ReportedExit = (i32, Option<String>);

/// Status and captured bytes under one lock so an abandoned answer has one snapshot.
#[derive(Default)]
struct ChildSnapshot {
    status: Option<Result<ReportedExit, Arc<io::Error>>>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

/// A child's wait and pipe tasks own its I/O, so a handle alone never keeps the exit pending
/// after its runtime shuts down.
struct ChildIo {
    snapshot: Mutex<ChildSnapshot>,
    abandoned: CancellationToken,
    feeding: Option<tokio::task::JoinHandle<()>>,
    piped: Option<Arc<PipedStdin>>,
    exit: watch::Sender<Option<ChildExit>>,
}

impl ChildIo {
    fn close_input(&self) {
        if let Some(feeding) = &self.feeding {
            feeding.abort();
        }
        if let Some(piped) = &self.piped {
            piped.close();
        }
    }

    fn settle(&self, abandon: bool) {
        let mut snapshot = locked(&self.snapshot);
        if self.exit.borrow().is_some() {
            return;
        }
        if abandon {
            self.abandoned.cancel();
            self.close_input();
        }
        let stdout = ChildOutput::new(std::mem::take(&mut snapshot.stdout));
        let stderr = ChildOutput::new(std::mem::take(&mut snapshot.stderr));
        let exit = match snapshot.status.take() {
            Some(Ok((code, signal))) => ChildExit::Exited {
                code,
                signal,
                stdout,
                stderr,
            },
            Some(Err(error)) => ChildExit::Unstarted { error },
            None => ChildExit::Abandoned { stdout, stderr },
        };
        self.exit.send_replace(Some(exit));
    }
}

/// Delivers `signal` to the process `pid`, or to the whole process group it leads when `group` is
/// set, as `kill(-pid, signal)` does; a process or group that is already gone takes none.
fn send_signal(pid: u32, signal: KillSignal, group: bool) {
    #[cfg(unix)]
    {
        use rustix::process::{Pid, Signal, kill_process, kill_process_group};
        let Some(pid) = i32::try_from(pid).ok().and_then(Pid::from_raw) else {
            return;
        };
        let signal = match signal {
            KillSignal::Kill => Signal::KILL,
            KillSignal::Signal(ProcessSignal::Hup) => Signal::HUP,
            KillSignal::Signal(ProcessSignal::Int) => Signal::INT,
            KillSignal::Signal(ProcessSignal::Quit) => Signal::QUIT,
            KillSignal::Signal(ProcessSignal::Term) => Signal::TERM,
            KillSignal::Signal(ProcessSignal::Tstp) => Signal::TSTP,
            KillSignal::Signal(ProcessSignal::Cont) => Signal::CONT,
        };
        let _ = if group {
            kill_process_group(pid, signal)
        } else {
            kill_process(pid, signal)
        };
    }
    #[cfg(not(unix))]
    let _ = (pid, signal, group);
}

/// The code a child reports, its exit code or 128 plus the number of the signal that ended it,
/// and that signal's name, such as `SIGTERM`, read from its number.
fn exit_of(status: std::process::ExitStatus) -> ReportedExit {
    if let Some(code) = status.code() {
        return (code, None);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        let number = status.signal().unwrap_or(0);
        (128 + number, Some(signal_name(number)))
    }
    #[cfg(not(unix))]
    {
        (128, None)
    }
}

/// A signal's name from its number, such as `SIGTERM` for 15, or `SIG` and the number for a signal
/// the platform does not name, such as a real-time one.
#[cfg(unix)]
fn signal_name(number: i32) -> String {
    nix::sys::signal::Signal::try_from(number).map_or_else(
        |_| format!("SIG{number}"),
        |signal| signal.as_str().to_owned(),
    )
}

/// The descriptor one output stream starts with: none for an ignored stream, the process's own for
/// an inherited stream that is the process's, and a pipe for any other.
fn output_stdio(choice: &ChildStream, process_own: bool) -> std::process::Stdio {
    match choice {
        ChildStream::Ignore => std::process::Stdio::null(),
        ChildStream::Inherit if process_own => std::process::Stdio::inherit(),
        _ => std::process::Stdio::piped(),
    }
}

/// The value a child receives for one variable. A request holds text, where a byte outside UTF-8
/// is U+FFFD, so a variable the caller passed on unchanged is given its exact bytes again: a child
/// would otherwise name another file than its parent. Any other value is the caller's own.
fn child_value<'a>(native: &'a NativeEnv, name: &str, value: &'a str) -> &'a OsStr {
    match native.get(name) {
        Some(exact) if exact.to_string_lossy() == value => exact,
        _ => OsStr::new(value),
    }
}

/// Starts one real child program with no shell. A child the platform refuses arrives through
/// `exited` as unstarted, so it never fails at the call.
fn start_child(request: SpawnRequest, native: &NativeEnv, own: &HandleStreams) -> Child {
    let Ok(runtime) = tokio::runtime::Handle::try_current() else {
        let piped = request
            .attached
            .as_ref()
            .is_some_and(SpawnOptions::pipes_stdin);
        return Child::unstarted_with(
            io::Error::other(messages::NO_RUNTIME.text().to_owned()),
            piped,
        );
    };
    let mut command = tokio::process::Command::new(&request.command);
    command
        .args(&request.args)
        .current_dir(&request.cwd)
        .env_clear()
        .envs(
            request
                .env
                .iter()
                .map(|(name, value)| (name, child_value(native, name, value))),
        )
        .kill_on_drop(false);
    let options = request.attached;
    match &options {
        None => {
            command
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            // `setsid` also makes the child lead a process group of its own.
            #[cfg(unix)]
            super::sys::lead_new_session(&mut command);
        }
        Some(options) => {
            let stdin = if options.inherit_stdin {
                if is_process_stdin(&own.stdin) {
                    std::process::Stdio::inherit()
                } else {
                    std::process::Stdio::piped()
                }
            } else if options.input.is_some() || options.pipe_stdin {
                std::process::Stdio::piped()
            } else {
                std::process::Stdio::null()
            };
            // A child that leads a process group starts in a session of its own, as a detached
            // one does, with its streams still connected.
            #[cfg(unix)]
            if options.process_group && !options.inherit_stdin {
                super::sys::lead_new_session(&mut command);
            }
            command
                .stdin(stdin)
                .stdout(output_stdio(
                    &options.stdout,
                    is_process_stdout(&own.stdout),
                ))
                .stderr(output_stdio(
                    &options.stderr,
                    is_process_stderr(&own.stderr),
                ));
        }
    }
    let piped = options.as_ref().is_some_and(|options| options.pipe_stdin);
    let group = options
        .as_ref()
        .is_some_and(|options| options.process_group && !options.inherit_stdin);
    let _entered = runtime.enter();
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return Child::unstarted_with(error, piped),
    };
    let pid = child.id();
    let ended = Arc::new(AtomicBool::new(false));
    let (settle, exit) = watch::channel(None);
    let options = options.unwrap_or_default();
    let stdin = piped.then(|| Arc::new(PipedStdin::new(child.stdin.take())));
    let io = Arc::new(ChildIo {
        snapshot: Mutex::default(),
        abandoned: CancellationToken::new(),
        feeding: feed_input(&runtime, child.stdin.take(), &options, &own.stdin),
        piped: stdin.clone(),
        exit: settle,
    });
    let stdout = collect_output(
        &runtime,
        child.stdout.take(),
        &options.stdout,
        &own.stdout,
        Arc::clone(&io),
        |snapshot| &mut snapshot.stdout,
    );
    let stderr = collect_output(
        &runtime,
        child.stderr.take(),
        &options.stderr,
        &own.stderr,
        Arc::clone(&io),
        |snapshot| &mut snapshot.stderr,
    );
    let watching = options.signal.clone().map(|signal| {
        let ended = Arc::clone(&ended);
        runtime.spawn(async move {
            signal.cancelled().await;
            if !ended.load(Ordering::SeqCst)
                && let Some(pid) = pid
            {
                send_signal(pid, KillSignal::Signal(ProcessSignal::Term), group);
            }
        })
    });
    let ending = Arc::clone(&ended);
    let live_io = Arc::downgrade(&io);
    runtime.spawn(async move {
        let status = child.wait().await;
        {
            let mut snapshot = locked(&io.snapshot);
            ending.store(true, Ordering::SeqCst);
            snapshot.status = Some(status.map(exit_of).map_err(Arc::new));
        }
        if let Some(watching) = watching {
            watching.abort();
        }
        io.close_input();
        let _ = stdout.await;
        let _ = stderr.await;
        io.settle(false);
    });
    Child::new(RealChild {
        pid,
        group,
        ended,
        exit,
        io: live_io,
        stdin,
    })
}

/// Feeds the child's piped stdin: the input and then its end, or the handle's own stdin until it
/// ends. A child that exits before it reads everything closes the pipe, which is no failure.
fn feed_input(
    runtime: &tokio::runtime::Handle,
    pipe: Option<tokio::process::ChildStdin>,
    options: &SpawnOptions,
    own: &Arc<dyn InputStream>,
) -> Option<tokio::task::JoinHandle<()>> {
    let mut pipe = pipe?;
    if let Some(input) = options.input.clone() {
        return Some(runtime.spawn(async move {
            let _ = pipe.write_all(&input).await;
        }));
    }
    let own = Arc::clone(own);
    Some(runtime.spawn(async move {
        let mut bytes = vec![0_u8; 8192];
        loop {
            match own.read(&mut bytes).await {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    if pipe.write_all(&bytes[..count]).await.is_err() {
                        break;
                    }
                }
            }
        }
    }))
}

/// Copies one piped output stream until EOF or abandonment. An abandoned pipe drains to keep
/// its writer from blocking while the runtime can still service it.
fn collect_output<R>(
    runtime: &tokio::runtime::Handle,
    pipe: Option<R>,
    choice: &ChildStream,
    own: &Arc<dyn OutputStream>,
    io: Arc<ChildIo>,
    capture: fn(&mut ChildSnapshot) -> &mut Vec<u8>,
) -> tokio::task::JoinHandle<()>
where
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
{
    let target = match choice {
        ChildStream::Capture | ChildStream::Ignore => None,
        ChildStream::Inherit => Some(Arc::clone(own)),
        ChildStream::Stream(stream) => Some(Arc::clone(stream)),
    };
    runtime.spawn(async move {
        let Some(mut pipe) = pipe else {
            return;
        };
        let _ = io
            .abandoned
            .run_until_cancelled(async {
                let mut bytes = vec![0_u8; 8192];
                while let Ok(count) = pipe.read(&mut bytes).await {
                    if count == 0 || io.abandoned.is_cancelled() {
                        break;
                    }
                    if let Some(stream) = &target {
                        let _ = stream.write(&bytes[..count]).await;
                    } else {
                        let mut snapshot = locked(&io.snapshot);
                        if !io.abandoned.is_cancelled() {
                            capture(&mut snapshot).extend_from_slice(&bytes[..count]);
                        }
                    }
                }
            })
            .await;
        drop(target);
        if io.abandoned.is_cancelled() {
            let _ = tokio::io::copy(&mut pipe, &mut tokio::io::sink()).await;
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bytes_pushed_back_onto_the_real_stdin_are_read_first_in_order() {
        // A stdin of its own, so the process's descriptor 0 is never read: the pushed bytes answer
        // every read here.
        let stdin = RealStdin::default();
        stdin.unshift(b"cd");
        stdin.unshift(b"ab");
        let mut buffer = [0_u8; 3];
        let first = stdin.read(&mut buffer).await.unwrap_or_default();
        assert_eq!(&buffer[..first], b"abc");
        let second = stdin.read(&mut buffer).await.unwrap_or_default();
        assert_eq!(&buffer[..second], b"d");
    }

    #[test]
    fn a_tz_naming_a_zone_reads_that_zone() {
        assert_eq!(zone_of(Some("Asia/Tokyo".to_owned())), "Asia/Tokyo");
        assert_eq!(
            zone_of(Some("America/New_York".to_owned())),
            "America/New_York"
        );
    }

    #[test]
    fn a_tz_that_is_empty_a_posix_rule_or_unknown_falls_back_to_utc() {
        for zone in ["", "UTC0", "Bogus/Zone"] {
            assert_eq!(zone_of(Some(zone.to_owned())), "UTC", "TZ={zone:?}");
        }
    }

    #[test]
    fn platform_and_arch_use_the_reference_spelling() {
        assert!(!process_platform().is_empty());
        assert_ne!(process_platform(), "macos");
        assert_ne!(process_arch(), "x86_64");
        assert_ne!(process_arch(), "aarch64");
    }
}
