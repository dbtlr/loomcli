- Add `tagPrefix` to the release group of the release facts. `loom build --release` bakes the `tagPrefix` key of `loom.config.json` into it, through the define in a TypeScript package and through `LOOM_RELEASE` in a Rust package, and `--facts` and `--define` print it, so a release build of `sync` with `"tagPrefix": "sync/"` reads `host.release.release.tagPrefix` as `sync/`. A baked value other than one or more portable names, each followed by `/`, is malformed release facts. See [release facts](../docs/core/release-facts.md#release-facts).
- Change the self-update plugin to read and name an application's releases under its tag prefix, `<tagPrefix>v<version>`, so an application in a repository that releases several packages can update itself. It downloads from `releases/download/sync/v1.5.1/`, takes `releases/latest` only when it names one of the application's own releases and otherwise reads the release feed for `stable`, passes over every tag of another package or of another prefix, installs a named version from its prefixed tag, and verifies an attestation only for a run on `refs/tags/sync/v1.5.1`. Every application now reads the feed page by page, `releases.atom?after=<tag>`, for up to ten pages, until a page gives a release. The update notices' `update.json` records the prefix as its last member, `"tagPrefix":"sync/"`, and a cache written for another prefix is stale. An application with no prefix reads `v<version>` and writes the cache as before. See [the release's tag](../docs/plugins/self-update.md#self-update-plugin) and [ADR-0229](../docs/decisions/0229-release-facts-carry-the-tag-prefix-and-self-update-reads-its-releases-under-it.md).
- Change the self-update sentences that name a release to name it by its tag, such as `Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.` and `Resolved sync/v1.5.1 on the stable channel.` The `Resolved` line's log event carries the tag in its `tag` field, where it carried the version in `version`.

### Migration

**Affected surface.** Two breaks for a phrasebook of `@loomcli/plugins` that holds `self-update` entries, and one for a reader of the plugin's log events.

- The type checker reports every affected site. The surface is the `AttestedRelease` parameter of `attestationsRateLimited`, `attestationsNotListed`, `attestationsUnreadable`, `noAttestation`, `attestationUnreadable`, `attestationNotVerified`, `attestationOtherSigner`, `attestationOtherRef`, and `attestationOtherSubject`, whose `version` member is now `tag`.
- No compile error: the text changes at run time. The surface is `downloading`, whose second parameter is now the release's tag rather than its version; `requestFailed`, whose third parameter, the release a `404` names, is now its tag; and the log template `resolvedVersion`, whose `{version}` placeholder is now `{tag}`. A phrasebook that writes `v` before any of them prints `vv1.5.1` or `vsync/v1.5.1`, and one that keeps `{version}` in `resolvedVersion` names a field the event no longer carries.
- No compile error: a log record changes at run time, with or without a phrasebook. The surface is the `Resolved` event's `fields`, which hold `tag` where they held `version`, for any `onLog` consumer and for the logging plugin's records. The value is the release's tag, such as `v1.5.1`, where it was the version, `1.5.1`.

**Why.** The tag of a release is `<tagPrefix>v<version>`, so a sentence that wrote `v` before the version named the wrong tag for an application with a prefix. Each sentence now receives the whole tag.

**Before and after.**

Before:

```ts
downloading: (asset, version, repository) => `Lade ${asset} aus v${version} von ${repository}.`,
noAttestation: ({ asset, repository, version }) => `Release v${version} von ${repository} …`,
resolvedVersion: 'v{version} auf dem Kanal {channel} gefunden.',
```

After:

```ts
downloading: (asset, tag, repository) => `Lade ${asset} aus ${tag} von ${repository}.`,
noAttestation: ({ asset, repository, tag }) => `Release ${tag} von ${repository} …`,
resolvedVersion: '{tag} auf dem Kanal {channel} gefunden.',
```

**Steps.**

1. In each attestation entry that reads `release.version` or destructures `version`, read `tag` instead, and remove the `v` written before it.
2. In `downloading`, `requestFailed`'s correction, and `resolvedVersion`, remove the `v` written before the value, and rename `{version}` to `{tag}` in `resolvedVersion`.
3. Where code or a log pipeline reads the `Resolved` event's `fields.version`, read `fields.tag`, and remove the `v` and the tag prefix where a version is wanted.

**Validation.** Run the application's type checker. Then, under the phrasebook's locale, run `self-update -v` on a build that has a newer release, and `self-update -v` with a version that has no release, such as `self-update -v 0.0.1`. Check that the `Downloading` sentence, the `Resolved` line, and the `404` correction each name the tag once, such as `v1.5.1`, with no doubled `v`. `self-update --check` prints none of the changed sentences. For a log reader, check that the `Resolved` record holds `tag`.
