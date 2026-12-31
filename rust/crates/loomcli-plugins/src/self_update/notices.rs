//! The update notices' middleware: after the action of a run at a terminal, it prints one line when
//! the cache names a newer release on the running binary's channel, and refreshes a stale cache
//! through a detached copy of the application, which the run never waits for.

use std::cmp::Ordering;
use std::path::PathBuf;
use std::pin::pin;
use std::sync::Arc;
use std::task::{Context, Poll, Waker};

use loomcli_core::{
    ApplicationDirectory, ChainOutcome, ChildExit, DetachedSpawnOptions, DirectoryFacts,
    DirectoryLookup, Env, Host, LogFields, MiddlewareContext, Next, NoOptions, Outcome, Phrase,
    application_directory,
};

use super::cache::{
    CACHE_FILE, CacheEntry, CacheFound, CacheReading, STALE, now, read_cache, write_cache,
};
use super::lookup::{Lookup, lookup_of};
use super::messages;
use super::upgrade::{UpgradeCommand, effective_installation};
use super::version::{Version, compare_versions, parse_version};
use super::wording::upgrade_command_line;
use crate::change_events::file_written;

/// The variable any operator sets to turn update notices off.
const OPERATOR_OPT_OUT: &str = "NO_UPDATE_NOTIFIER";

enum UpdateCheckSkip<'a> {
    OptedOut(&'a str),
    Stdout,
    Stderr,
    Ci,
    SelfUpdate,
    NotRelease(&'a str),
    NotInstalled(&'a str),
    NoCommand { name: &'a str, method: String },
    NotAbsolute(String),
}

fn skipped(reason: UpdateCheckSkip<'_>) -> (Phrase, LogFields) {
    let fields = LogFields::new();
    match reason {
        UpdateCheckSkip::OptedOut(variable) => (
            messages::SKIPPED_OPTED_OUT,
            fields.field("variable", variable),
        ),
        UpdateCheckSkip::Stdout => (messages::SKIPPED_STDOUT, fields),
        UpdateCheckSkip::Stderr => (messages::SKIPPED_STDERR, fields),
        UpdateCheckSkip::Ci => (messages::SKIPPED_CI, fields),
        UpdateCheckSkip::SelfUpdate => (messages::SKIPPED_SELF_UPDATE, fields),
        UpdateCheckSkip::NotRelease(name) => {
            (messages::SKIPPED_NOT_RELEASE, fields.field("name", name))
        }
        UpdateCheckSkip::NotInstalled(name) => {
            (messages::SKIPPED_NOT_INSTALLED, fields.field("name", name))
        }
        UpdateCheckSkip::NoCommand { name, method } => (
            messages::SKIPPED_NO_COMMAND,
            fields.field("name", name).field("method", method),
        ),
        UpdateCheckSkip::NotAbsolute(variable) => (
            messages::SKIPPED_NOT_ABSOLUTE,
            fields.field("variable", variable),
        ),
    }
}

/// The plugin's Command, whose own runs show no notice.
const COMMAND_NAME: &str = "self-update";

/// The words the refresh child runs after `host.program`, with the option under the spelling the
/// application installed, or `None` when it has none.
fn refresh_words(context: &MiddlewareContext<NoOptions>) -> Option<[String; 2]> {
    let command = context.graph.command(&[COMMAND_NAME])?;
    let option = context.own_option_on("refresh-notice", command)?;
    let spelling = option.long().or(option.short())?;
    Some([COMMAND_NAME.to_owned(), spelling.to_owned()])
}

/// Whether a variable is set to something other than the empty string.
fn is_set(env: &Env, name: &str) -> bool {
    env.get(name).is_some_and(|value| !value.is_empty())
}

/// Whether the run is under CI, read as ci-info reads `CI`: set and nonempty, where `CI=false` is
/// an operator saying the run is not CI.
fn under_ci(env: &Env) -> bool {
    env.get("CI")
        .is_some_and(|value| !value.is_empty() && value != "false")
}

/// The first opt-out, terminal, CI, or route condition that skips the update check.
fn ineligibility<'a>(
    host: &Host,
    opt_out: Option<&'a str>,
    routed: &[String],
) -> Option<UpdateCheckSkip<'a>> {
    let env = &host.env;
    if is_set(env, OPERATOR_OPT_OUT) {
        Some(UpdateCheckSkip::OptedOut(OPERATOR_OPT_OUT))
    } else if let Some(variable) = opt_out.filter(|name| is_set(env, name)) {
        Some(UpdateCheckSkip::OptedOut(variable))
    } else if !host.terminal.stdout().is_tty {
        Some(UpdateCheckSkip::Stdout)
    } else if !host.terminal.stderr().is_tty {
        Some(UpdateCheckSkip::Stderr)
    } else if under_ci(env) {
        Some(UpdateCheckSkip::Ci)
    } else if routed.join(" ") == COMMAND_NAME {
        Some(UpdateCheckSkip::SelfUpdate)
    } else {
        None
    }
}

/// A run that may show a notice, with its lookup, version, upgrade command, and cache directory.
struct Qualified {
    name: String,
    lookup: Lookup,
    running: Version,
    command: UpgradeCommand,
    directory: PathBuf,
}

/// The lookup, upgrade command, and cache directory, or the first reason to skip the check.
fn qualified<'a>(
    host: &Host,
    name: &'a str,
    opt_out: Option<&'a str>,
    routed: &[String],
) -> Result<Qualified, UpdateCheckSkip<'a>> {
    if let Some(reason) = ineligibility(host, opt_out, routed) {
        return Err(reason);
    }
    let installation = effective_installation(host);
    let (lookup, version) =
        lookup_of(host, installation.as_deref()).ok_or(UpdateCheckSkip::NotRelease(name))?;
    let installation = installation
        .as_deref()
        .ok_or(UpdateCheckSkip::NotInstalled(name))?;
    let no_command = || UpdateCheckSkip::NoCommand {
        name,
        method: installation.method.clone(),
    };
    let release = host.release.release.as_ref();
    let has_asset = release.is_some_and(|release| release.asset.is_some());
    let command =
        UpgradeCommand::for_notice(name, installation, has_asset).ok_or_else(no_command)?;
    let running = parse_version(version).ok_or_else(no_command)?;
    let directory = match application_directory(
        ApplicationDirectory::Cache,
        name,
        &DirectoryFacts::from(host),
    ) {
        DirectoryLookup::Path(path) => path,
        DirectoryLookup::Variable(variable) => return Err(UpdateCheckSkip::NotAbsolute(variable)),
        _ => return Err(UpdateCheckSkip::NotAbsolute("HOME".to_owned())),
    };
    Ok(Qualified {
        name: name.to_owned(),
        lookup,
        running,
        command,
        directory,
    })
}

/// The cache's newer version, when it names one above the running version.
fn newer_version(reading: &CacheReading, running: &Version) -> Option<Version> {
    let latest = reading.latest.as_ref()?.as_deref()?;
    parse_version(latest).filter(|latest| compare_versions(latest, running) == Ordering::Greater)
}

/// The notice line for a newer release.
fn notice_line(run: &Qualified, newer: &Version) -> loomcli_core::Phrase {
    messages::notice_line(
        &run.name,
        &newer.text,
        &run.lookup.channel,
        &run.running.text,
        upgrade_command_line(&run.command, Some(&newer.text)),
    )
}

/// Starts the program with `refresh`, its own words, as a detached child in the cache directory,
/// with the run's environment. Checks for an immediate start failure and releases it.
fn start_refresh(host: &Host, run: &Qualified, refresh: &[String]) -> bool {
    // A child starts by text, and a program path outside UTF-8 has none that names it.
    if host.program_os().iter().any(|word| word.to_str().is_none()) {
        return false;
    }
    let Some((command, words)) = host.program.split_first() else {
        return false;
    };
    let args = words.iter().chain(refresh).map(String::as_str);
    let child = host.spawn_detached(
        command,
        args,
        DetachedSpawnOptions::new().cwd(run.directory.clone()),
    );
    // Core returns an immediately ready exit when spawn fails. A pending child outlives the run.
    let mut exit = pin!(child.exited());
    !matches!(
        exit.as_mut().poll(&mut Context::from_waker(Waker::noop())),
        Poll::Ready(ChildExit::Unstarted { .. })
    )
}

/// Prints the notice when the cache names a newer version, then refreshes a stale cache, writing
/// the cached `latest` back when only its `checked` was at fault. Writing `checked` comes first; a
/// `checked` that cannot be written starts no child.
async fn notify(run: &Qualified, context: &MiddlewareContext<NoOptions>) {
    let log = &context.log;
    let now = now(&context.host);
    let path = run.directory.join(CACHE_FILE);
    let reading = match read_cache(&path, &run.lookup, now) {
        CacheFound::Read(reading) => {
            log.debug(
                messages::READ_UPDATE_CHECK,
                LogFields::new().field("path", path.to_string_lossy()),
            );
            reading
        }
        CacheFound::Ignored => {
            log.trace(
                messages::IGNORED_UPDATE_CACHE,
                LogFields::new().field("path", path.to_string_lossy()),
            );
            STALE
        }
        CacheFound::Missing => STALE,
    };
    if let Some(newer) = newer_version(&reading, &run.running) {
        // Core's output contract alone reports a write that fails; the notice lets it go.
        let _ = context.out.info(&notice_line(run, &newer)).await;
    }
    if reading.fresh {
        return;
    }
    // A run that cannot start a refresh must not mark a stale cache as checked.
    let Some(words) = refresh_words(context) else {
        return;
    };
    let entry = CacheEntry {
        lookup: &run.lookup,
        checked: now,
        latest: reading.latest.flatten(),
    };
    if let Ok(path) = write_cache(&run.directory, &entry) {
        file_written(log, &path);
        if start_refresh(&context.host, run, &words) {
            log.debug(messages::STARTED_REFRESH, ());
        }
    }
}

/// The middleware of one `self_update()` whose notices are on, `opt_out` the author's variable. It
/// calls `next` first and acts only once the action was dispatched and the run not cancelled; a
/// failure of `next` propagates unchanged.
pub(crate) fn notice_middleware(
    opt_out: Option<String>,
) -> impl Fn(
    MiddlewareContext<NoOptions>,
    Next,
) -> std::pin::Pin<Box<dyn Future<Output = Outcome> + Send>>
+ Send
+ Sync
+ 'static {
    let opt_out: Arc<Option<String>> = Arc::new(opt_out);
    move |context: MiddlewareContext<NoOptions>, next: Next| {
        let opt_out = Arc::clone(&opt_out);
        Box::pin(async move {
            let outcome = next.run().await?;
            if outcome != ChainOutcome::Dispatched || context.signal.is_cancelled() {
                return Ok(());
            }
            match qualified(
                &context.host,
                &context.graph.name,
                opt_out.as_deref(),
                &context.command.path,
            ) {
                Ok(run) => notify(&run, &context).await,
                Err(reason) => {
                    let (template, fields) = skipped(reason);
                    context.log.trace(template, fields);
                }
            }
            Ok(())
        })
    }
}

#[cfg(all(test, feature = "verbose"))]
#[path = "notices/lines_tests.rs"]
mod lines_tests;
