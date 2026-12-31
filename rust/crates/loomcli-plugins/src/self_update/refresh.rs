//! `self-update --refresh-notice`: the lookup the update notices' middleware starts in a detached
//! child, which resolves the newest version on the running binary's channel and writes the cache.

use loomcli_core::inputs::display_word;
use loomcli_core::{
    ApplicationDirectory, DirectoryFacts, DirectoryLookup, FatalError, Host, application_directory,
};

use super::cache::{CacheEntry, now, write_cache};
use super::index::latest_version;
use super::lookup::{Origin, lookup_of};
use super::messages;
use super::request::{Client, Stop};
use super::resolve::{Source, latest_release};
use super::upgrade::effective_installation;
use crate::change_events::file_written;

/// Resolves the newest version on the running copy's channel, where its notice looks, fetching only
/// what resolving the channel needs, and writes the cache with the time it finished. It hashes
/// nothing. A channel with no version writes `null`; a request that fails stops before writing; a
/// write that fails is the cache failure, the runtime's error kept as its cause.
pub(crate) async fn refresh_notice(
    name: &str,
    host: &Host,
    client: &Client,
    spelling: Option<&str>,
) -> Result<(), Stop> {
    let installation = effective_installation(host);
    let (lookup, _) = lookup_of(host, installation.as_deref())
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
    let found = match &lookup.origin {
        Origin::GitHub {
            repository,
            tag_prefix,
        } => {
            let source = Source {
                repository,
                tag_prefix,
            };
            latest_release(client, source, &lookup.channel)
                .await?
                .map(|release| release.version)
        }
        Origin::CratesIo { name } => latest_version(client, name, &lookup.channel).await?,
    };
    let entry = CacheEntry {
        lookup: &lookup,
        checked: now(host),
        latest: found.map(|version| version.text),
    };
    let path = write_cache(&directory, &entry).map_err(|error| {
        let path = display_word(directory.as_os_str());
        let sentence = match spelling {
            Some(option) => messages::cache_write(name, path, option),
            None => messages::cache_write_without_retry(name, path),
        };
        Stop::from(FatalError::with_cause(sentence, error))
    })?;
    file_written(&client.log, &path);
    Ok(())
}
