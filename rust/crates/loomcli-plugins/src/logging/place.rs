//! The author's `place` function, and the number that stands for it in the log file fact, which
//! holds plain data alone.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use loomcli_core::Env;

/// The place an application runs in, as the author's `place` receives it.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct LogPlaceContext {
    /// Whether the run is the application's system service.
    pub system: bool,
    /// The user ID of the run, or of the service's account.
    pub uid: Option<u32>,
    /// The home of the run, or of the service's account.
    pub home: PathBuf,
    /// The environment, which for a system service holds at least the variables its unit sets. A
    /// value outside UTF-8 holds replacement characters here.
    pub env: Env,
    /// The platform, such as `linux` or `darwin`.
    pub platform: String,
    /// The path the other settings give, `None` when it cannot be resolved.
    pub path: Option<PathBuf>,
}

/// What the author's `place` returns: each choice replaces the setting of its name, and one left
/// unset keeps it, so the default keeps every setting.
///
/// ```
/// use loomcli_plugins::logging::{LogPlaceChoices, logging};
///
/// let records = logging().place(|place| {
///     if place.system {
///         LogPlaceChoices::new().file("/srv/notes/log/notes.jsonl").group(4).mode(0o640)
///     } else {
///         LogPlaceChoices::default()
///     }
/// });
/// # let _ = records;
/// ```
#[derive(Clone, Debug, Default, PartialEq, Eq)]
#[must_use]
pub struct LogPlaceChoices {
    pub(super) file: Option<String>,
    pub(super) user: Option<u32>,
    pub(super) group: Option<u32>,
    pub(super) mode: Option<u32>,
}

impl LogPlaceChoices {
    /// Keeps every setting.
    pub fn new() -> Self {
        Self::default()
    }

    /// Sets the log file, resolved as the `file` setting is.
    pub fn file(mut self, file: impl Into<String>) -> Self {
        self.file = Some(file.into());
        self
    }

    /// Sets the user ID that owns each file and folder root creates. A system service ignores it.
    pub fn user(mut self, user: u32) -> Self {
        self.user = Some(user);
        self
    }

    /// Sets the group ID of each new file and folder.
    pub fn group(mut self, group: u32) -> Self {
        self.group = Some(group);
        self
    }

    /// Sets the permission bits of each new log file.
    pub fn mode(mut self, mode: u32) -> Self {
        self.mode = Some(mode);
        self
    }
}

/// The author's function, called each time the plugin resolves the file.
type LogPlace = Arc<dyn Fn(&LogPlaceContext) -> LogPlaceChoices + Send + Sync>;

/// Every `place` this process has installed. The author's plugins bound its length.
static PLACES: Mutex<Vec<LogPlace>> = Mutex::new(Vec::new());

fn places() -> MutexGuard<'static, Vec<LogPlace>> {
    PLACES.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps the function, and answers the number that stands for it in this process, from 1.
#[cfg(feature = "logging")]
pub(super) fn register_place(
    place: impl Fn(&LogPlaceContext) -> LogPlaceChoices + Send + Sync + 'static,
) -> u64 {
    let mut places = places();
    places.push(Arc::new(place));
    u64::try_from(places.len()).unwrap_or(u64::MAX)
}

/// What the function a fact's number stands for returns, or no choice when it stands for none.
pub(super) fn choices_of(
    place: Option<u64>,
    context: impl FnOnce() -> LogPlaceContext,
) -> LogPlaceChoices {
    let function = place
        .and_then(|number| usize::try_from(number).ok()?.checked_sub(1))
        // The lock ends with this expression, because the author's function can resolve a file too.
        .and_then(|index| places().get(index).cloned());
    function.map_or_else(LogPlaceChoices::default, |place| place(&context()))
}
