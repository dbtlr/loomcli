//! Sigstore's trust root, brought current through TUF in the application's cache directory at
//! every call, from the root this binary ships.
//!
//! `sigstore-tuf`'s `Updater` walks the metadata and checks every signature, version, and expiry.
//! Loom supplies everything it reads from outside: the transport, a [`Repository`] over the run's
//! client, so each request is the plugin's own with its bound, its `-vv` line, and the run's
//! signal; the store, a [`MetadataStore`] over `FileStore` that keeps the first fault, which
//! `FileStore` alone only logs; and the clock, the run host's. The shipped seed root starts the
//! walk at every call, and the shipped `trusted_root.json` is written over the cached one first,
//! which is the reference's `forceInit`: whoever can write the cache can stop an update, never
//! choose the keys it trusts.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use loomcli_core::inputs::display_word;
use loomcli_core::{Error, FatalError, Host, LogFields};
use sigstore_trust_root::TrustedRoot;
use sigstore_tuf::transport::FetchFuture;
use sigstore_tuf::{FileStore, MetadataStore, Repository, Updater};
use url::Url;

use super::messages;
use crate::self_update::request::{Client, Followed, NOT_FOUND, OK, Sending, Stop};

/// Sigstore's public-good TUF repository, the one host the trust root comes from.
const TUF_REPOSITORY: &str = "https://tuf-repo-cdn.sigstore.dev";

/// The folder under the cache directory that holds the trust root, as the reference's `cachePath`.
pub(crate) const TRUST_ROOT_FOLDER: &str = "sigstore";

/// The repository's own folder under it, named for its host as `@sigstore/tuf` names it.
const REPOSITORY_FOLDER: &str = "tuf-repo-cdn.sigstore.dev";

/// The target that holds Sigstore's trusted root.
const TRUSTED_ROOT_TARGET: &str = "trusted_root.json";

/// The seed root: Sigstore production's TUF root, version 16, as `sigstore-trust-root` 0.18.0 ships
/// it in `repository/tuf_root.json`, SHA-256 `27aea7e3…167f`. The recorded TUF files verify
/// against it.
const SEED_ROOT: &[u8] = include_bytes!("seed/root.json");

/// The seed target: Sigstore's `trusted_root.json` as `sigstore-trust-root` 0.18.0 ships it, the
/// same bytes as `@sigstore/tuf` 5.0.1's seed, SHA-256 `6494e21e…0b66`, which the recorded
/// `14.targets.json` lists.
const SEED_TRUSTED_ROOT: &[u8] = include_bytes!("seed/trusted_root.json");

/// The texts the TUF client carries for a request the plugin's transport refused. They reach no
/// sentence: the faults this module records decide the sentence, and the client's own error text
/// becomes its cause.
const NOT_ANSWERED: &str = "the TUF repository did not answer";
const TOO_LONG: &str = "a TUF file is longer than its role allows";
const OTHER_STATUS: &str = "the TUF repository answered another status";

/// A request to the TUF repository that did not answer what was asked: the file it asked for and
/// the status it got, `None` for no response.
#[derive(Debug, Clone)]
struct Unanswered {
    name: String,
    status: Option<u16>,
}

/// What went wrong beside `sigstore-tuf`'s own verdict: the first unanswered request, the first
/// fault of the trust root's folder, and a stop the run's signal or a runtime fault made.
#[derive(Default)]
struct Faults {
    unanswered: Option<Unanswered>,
    folder: Option<io::Error>,
    stopped: Option<Error>,
}

/// The faults one call records, shared by its repository and its store.
#[derive(Clone, Default)]
struct Recorder(Arc<Mutex<Faults>>);

impl Recorder {
    fn with<T>(&self, change: impl FnOnce(&mut Faults) -> T) -> T {
        let mut faults = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        change(&mut faults)
    }

    fn unanswered(&self, name: &str, status: Option<u16>) {
        self.with(|faults| {
            faults.unanswered.get_or_insert(Unanswered {
                name: name.to_owned(),
                status,
            });
        });
    }

    fn folder(&self, fault: io::Error) {
        self.with(|faults| {
            faults.folder.get_or_insert(fault);
        });
    }

    fn stopped(&self, stop: Error) {
        self.with(|faults| {
            faults.stopped.get_or_insert(stop);
        });
    }
}

/// The TUF repository over the run's client: each request follows redirects only to HTTPS, logs
/// its address at `-vv`, stops with the run, and reads no more than `max_length` bytes.
struct LoomRepository {
    client: Client,
    recorder: Recorder,
}

impl LoomRepository {
    /// The bytes of `path` under the repository, `None` for a `404`.
    async fn fetch(&self, path: String, max_length: u64) -> sigstore_tuf::Result<Option<Vec<u8>>> {
        let url = Url::parse(&format!("{TUF_REPOSITORY}/{path}"))
            .map_err(|error| sigstore_tuf::Error::transport(error.to_string()))?;
        let sending = Sending {
            headers: Vec::new(),
            max_length: Some(max_length),
        };
        let followed = self.client.follow_sending(&url, &sending, |_| false).await;
        let response = match followed {
            Ok(Followed::Response { response, .. }) => response,
            Ok(Followed::Stopped { .. }) => {
                self.recorder.unanswered(&path, None);
                return Err(sigstore_tuf::Error::transport(NOT_ANSWERED));
            }
            Err(stop) => return Err(self.stop(&path, stop)),
        };
        match response.status {
            OK => match self.client.read_bounded(&url, response, max_length).await {
                Ok(Some(bytes)) => Ok(Some(bytes)),
                Ok(None) => Err(sigstore_tuf::Error::transport(TOO_LONG)),
                Err(stop) => Err(self.stop(&path, stop)),
            },
            NOT_FOUND => {
                // The end of the root chain is a 404; any other file missing is a fault the
                // client names, and the reference names the timestamp's and a target's as the
                // host's answer.
                if !is_versioned_root(&path) {
                    self.recorder.unanswered(&path, Some(NOT_FOUND));
                }
                Ok(None)
            }
            status => {
                self.recorder.unanswered(&path, Some(status));
                Err(sigstore_tuf::Error::transport(OTHER_STATUS))
            }
        }
    }

    /// Records why a request stopped, and the error `sigstore-tuf` carries for it.
    fn stop(&self, path: &str, stop: Stop) -> sigstore_tuf::Error {
        match stop {
            Stop::Request(_) => self.recorder.unanswered(path, None),
            Stop::Failed(error) => self.recorder.stopped(error),
        }
        sigstore_tuf::Error::transport(NOT_ANSWERED)
    }
}

/// Whether `path` names a version of the root, `<n>.root.json`, whose `404` ends the chain.
fn is_versioned_root(path: &str) -> bool {
    path.strip_suffix(".root.json")
        .is_some_and(|version| !version.is_empty() && version.bytes().all(|b| b.is_ascii_digit()))
}

impl Repository for LoomRepository {
    fn fetch_metadata<'a>(&'a self, name: &'a str, max_length: u64) -> FetchFuture<'a> {
        Box::pin(self.fetch(name.to_owned(), max_length))
    }

    fn fetch_target<'a>(&'a self, path: &'a str, max_length: u64) -> FetchFuture<'a> {
        Box::pin(self.fetch(format!("targets/{path}"), max_length))
    }
}

/// The trust root's store: `FileStore` in the repository's folder, keeping the first fault of a
/// read or a write, which `FileStore` reports and the `Updater` only logs.
struct RecordingStore {
    store: FileStore,
    recorder: Recorder,
}

/// The `io::Error` beneath a store fault, or one that carries its text.
fn io_fault(error: sigstore_tuf::Error) -> io::Error {
    match error {
        sigstore_tuf::Error::Io { source, .. } => source,
        other => io::Error::other(other.to_string()),
    }
}

impl MetadataStore for RecordingStore {
    fn load(&self, name: &str) -> sigstore_tuf::Result<Option<Vec<u8>>> {
        self.store.load(name).inspect_err(|error| {
            self.recorder.folder(io::Error::other(error.to_string()));
        })
    }

    fn store(&self, name: &str, bytes: &[u8]) -> sigstore_tuf::Result<()> {
        match self.store.store(name, bytes) {
            Ok(()) => Ok(()),
            Err(error) => {
                let fault = io_fault(error);
                let text = fault.to_string();
                self.recorder.folder(fault);
                Err(sigstore_tuf::Error::transport(text))
            }
        }
    }
}

/// What naming a trust-root fault needs: the application, the trust root's folder, and the
/// temporary folder.
pub(crate) struct Places<'a> {
    pub(crate) name: &'a str,
    pub(crate) folder: &'a Path,
    pub(crate) temporary: &'a Path,
}

/// The failure a trust-root fault fails the run with, in the reference's row order: a host that
/// did not answer the root, the timestamp, or a target; the trust root's folder; and any other
/// fault, the cause kept.
fn trust_root_failure(faults: Faults, places: &Places<'_>, cause: Option<String>) -> FatalError {
    let Places {
        name,
        folder,
        temporary,
    } = places;
    let folder_text = display_word(folder.as_os_str());
    if let Some(unanswered) = faults
        .unanswered
        .filter(|unanswered| names_host(&unanswered.name))
    {
        return FatalError::new(messages::trust_root_unreachable(name, unanswered.status));
    }
    if let Some(fault) = faults.folder {
        return FatalError::with_cause(
            messages::trust_root_folder_unusable(name, &folder_text),
            fault,
        );
    }
    let sentence =
        messages::trust_root_not_current(name, &folder_text, display_word(temporary.as_os_str()));
    match cause {
        Some(cause) => FatalError::with_cause(sentence, io::Error::other(cause)),
        None => FatalError::new(sentence),
    }
}

/// Whether a request's fault is the host's answer, as the reference names it: the root's, the
/// timestamp's, or a target's. The snapshot's and the targets metadata's are the client's.
fn names_host(path: &str) -> bool {
    is_versioned_root(path) || path == "timestamp.json" || path.starts_with("targets/")
}

/// Writes the shipped trust root over the cached one, as `forceInit` does, through the store so a
/// folder that cannot be written is the folder's fault, before any request.
fn seed(store: &RecordingStore) -> Result<(), String> {
    store
        .store(&format!("targets/{TRUSTED_ROOT_TARGET}"), SEED_TRUSTED_ROOT)
        .map_err(|error| error.to_string())
}

/// What bringing the trust root current reads: the run's client, host, and the cache directory.
pub(crate) struct TrustRootCall<'a> {
    pub(crate) client: &'a Client,
    pub(crate) host: &'a Host,
    pub(crate) name: &'a str,
    pub(crate) cache: &'a Path,
}

/// The trust root's folder under the cache directory.
pub(crate) fn trust_root_folder(cache: &Path) -> PathBuf {
    cache.join(TRUST_ROOT_FOLDER)
}

/// Sigstore's trusted root, brought current through TUF at the run host's time, and named at `-v`
/// once it is; or the failure of the fault that kept it from being so. A cancelled run propagates
/// its cancellation as it is.
pub(crate) async fn current_trusted_root(call: &TrustRootCall<'_>) -> Result<TrustedRoot, Stop> {
    let folder = trust_root_folder(call.cache);
    let places = Places {
        name: call.name,
        folder: &folder,
        temporary: &call.host.tmpdir,
    };
    let recorder = Recorder::default();
    let outcome = walk(call, &folder, &recorder).await;
    let faults = std::mem::take(&mut *recorder.0.lock().unwrap_or_else(PoisonError::into_inner));
    if let Some(stopped) = faults.stopped {
        return Err(Stop::Failed(stopped));
    }
    if call.client.signal.is_cancelled() {
        return Err(super::cancelled(&call.client.signal));
    }
    let root = match outcome {
        Ok(root) if faults.folder.is_none() => root,
        Ok(_) => return Err(Stop::from(trust_root_failure(faults, &places, None))),
        Err(cause) => {
            return Err(Stop::from(trust_root_failure(faults, &places, Some(cause))));
        }
    };
    call.client.log.debug(
        messages::CHECKED_TRUST_ROOT_IN,
        LogFields::new().field("path", folder.to_string_lossy()),
    );
    Ok(root)
}

/// The TUF walk itself: seed, refresh at the host's time, and read the trusted root target, or the
/// text of the fault that stopped it.
async fn walk(
    call: &TrustRootCall<'_>,
    folder: &Path,
    recorder: &Recorder,
) -> Result<TrustedRoot, String> {
    let now = jiff::Timestamp::try_from(call.host.now()).map_err(|error| error.to_string())?;
    let repository_folder = folder.join(REPOSITORY_FOLDER);
    if let Err(fault) = std::fs::create_dir_all(&repository_folder) {
        let text = fault.to_string();
        recorder.folder(fault);
        return Err(text);
    }
    let store = RecordingStore {
        store: FileStore::new(&repository_folder),
        recorder: recorder.clone(),
    };
    seed(&store)?;
    let repository = LoomRepository {
        client: call.client.clone(),
        recorder: recorder.clone(),
    };
    let mut updater = Updater::new(repository, SEED_ROOT)
        .map_err(|error| error.to_string())?
        .with_store(store);
    updater
        .refresh(now)
        .await
        .map_err(|error| error.to_string())?;
    let bytes = updater
        .get_target(TRUSTED_ROOT_TARGET, now)
        .await
        .map_err(|error| error.to_string())?;
    let text = std::str::from_utf8(&bytes).map_err(|error| error.to_string())?;
    TrustedRoot::from_json(text).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    //! Ports the trust-root fault cases of `self-update-attestation-parts.test.ts`: each sentence
    //! follows from the faults a call recorded alone.
    #![allow(clippy::unwrap_used)]

    use loomcli_core::{FailureFacts, nowrap};

    use super::*;

    fn sentence(faults: Faults) -> String {
        let places = Places {
            name: "notes",
            folder: Path::new("/home/me/.cache/notes/sigstore"),
            temporary: Path::new("/tmp"),
        };
        FailureFacts::message(&trust_root_failure(faults, &places, None)).to_owned()
    }

    fn unanswered(name: &str, status: Option<u16>) -> Faults {
        Faults {
            unanswered: Some(Unanswered {
                name: name.to_owned(),
                status,
            }),
            ..Faults::default()
        }
    }

    #[test]
    fn each_trust_root_fault_names_its_sentence_from_its_facts_alone() {
        let unreachable = |shown: &str| {
            format!(
                "notes could not reach tuf-repo-cdn.sigstore.dev to bring Sigstore's trust root current ({shown}). Run self-update again later."
            )
        };
        let folder = nowrap("/home/me/.cache/notes/sigstore");
        let temporary = nowrap("/tmp");
        let folder_sentence = format!(
            "notes could not use {folder}, where it keeps Sigstore's trust root. Free space there, check its permissions, or remove it, then run self-update again."
        );
        let other = format!(
            "notes could not bring Sigstore's trust root current from tuf-repo-cdn.sigstore.dev. Check that this computer's clock is right and that {folder} and the temporary folder {temporary} have free space and can be written, then run self-update again later."
        );
        let cases = [
            (
                "no response for the root",
                unanswered("17.root.json", None),
                unreachable("no response"),
            ),
            (
                "a status for the root",
                unanswered("17.root.json", Some(503)),
                unreachable("503"),
            ),
            (
                "a status for the timestamp",
                unanswered("timestamp.json", Some(404)),
                unreachable("404"),
            ),
            (
                "no response for a target",
                unanswered("targets/x.trusted_root.json", None),
                unreachable("no response"),
            ),
            (
                "a folder that cannot be written",
                Faults {
                    folder: Some(io::Error::from(io::ErrorKind::PermissionDenied)),
                    ..Faults::default()
                },
                folder_sentence.clone(),
            ),
            (
                "a host fault comes before a folder fault",
                Faults {
                    folder: Some(io::Error::from(io::ErrorKind::PermissionDenied)),
                    ..unanswered("timestamp.json", None)
                },
                unreachable("no response"),
            ),
            (
                "a missing snapshot is the client's",
                unanswered("166.snapshot.json", Some(404)),
                other.clone(),
            ),
            (
                "a status for the targets metadata is the client's",
                unanswered("14.targets.json", Some(503)),
                other.clone(),
            ),
            ("any other fault", Faults::default(), other.clone()),
        ];
        for (case, faults, expected) in cases {
            assert_eq!(sentence(faults), expected, "{case}");
        }
    }

    #[test]
    fn only_a_versioned_root_is_the_end_of_the_chain() {
        assert!(is_versioned_root("17.root.json"));
        assert!(!is_versioned_root("root.json"));
        assert!(!is_versioned_root(".root.json"));
        assert!(!is_versioned_root("1x.root.json"));
    }
}
