//! `self-update --refresh-notice`: the lookup the update notices' middleware starts in a detached
//! child, which resolves the newest release on the running binary's channel and writes the cache.

use loomcli_core::{
    ApplicationDirectory, DirectoryFacts, DirectoryLookup, FatalError, Host, application_directory,
};

use super::cache::{CacheEntry, Lookup, now, write_cache};
use super::messages;
use super::request::{Client, Stop};
use super::resolve::{Source, latest_release};
use crate::change_events::file_written;

/// Resolves the newest release on `host.release.channel`, fetching only what resolving the channel
/// needs, and writes the cache with the time it finished. It reads no installation and hashes
/// nothing. A channel with no release writes `null`; a request that fails stops before writing; a
/// write that fails is the cache failure, the runtime's error kept as its cause.
pub(crate) async fn refresh_notice(name: &str, host: &Host, client: &Client) -> Result<(), Stop> {
    let release = host
        .release
        .release
        .as_ref()
        .ok_or_else(|| FatalError::new(messages::no_release_facts(name)))?;
    let directory = match application_directory(
        ApplicationDirectory::Cache,
        name,
        &DirectoryFacts::from(host),
    ) {
        DirectoryLookup::Path(path) => path,
        DirectoryLookup::Variable(variable) => {
            return Err(FatalError::new(messages::cache_unresolved(name, &variable)).into());
        }
        // A lookup core adds later names no directory the cache can be written in.
        _ => return Err(FatalError::new(messages::cache_unresolved(name, "HOME")).into()),
    };
    let tag_prefix = release.tag_prefix.as_deref().unwrap_or("");
    let source = Source {
        repository: &release.repository,
        tag_prefix,
    };
    let found = latest_release(client, source, &release.channel).await?;
    let entry = CacheEntry {
        lookup: Lookup {
            repository: &release.repository,
            channel: &release.channel,
            tag_prefix,
        },
        checked: now(),
        latest: found.map(|release| release.version.text),
    };
    let path = write_cache(&directory, &entry).map_err(|error| {
        Stop::from(FatalError::with_cause(
            messages::cache_write(name, directory.to_string_lossy()),
            error,
        ))
    })?;
    file_written(&client.log, &path);
    Ok(())
}
