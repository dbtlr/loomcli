- Fix `service install` under `sudo` on macOS, which left a root-owned unit the user could not uninstall. An install as root in another user's home now fails in every application with `<name> cannot install a user service as root in <home>. Run the command again without sudo.` An application that allows a system service also names the `--system` command. Set `allowRootInstall: true` to allow it.

### Migration

**Affected surface.** No compile error: `service install` exits 1 at run time. The surface is every application with the service plugin that someone, or an installer or a script, installs as root while `HOME` is another user's folder. `sudo` on macOS does that by default, and `sudo` on Linux does when it is set to keep `HOME`.

**Why.** The unit then belonged to root in that user's home, and the user could not manage the service.

**Before and after.**

Before:

```sh
sudo notes service install
```

After, the user installs it:

```sh
notes service install
```

To keep the install as root, allow it in the application:

```ts
service({ label: 'com.acme.notes', run: ['serve'], allowRootInstall: true });
```

**Steps.**

1. Remove `sudo` from each `service install` for a user service in scripts, installers, and instructions.
2. Where an earlier install ran with `sudo`, run `sudo <application> service uninstall` once, then install as the user. If that fails on a folder root still owns, give the folder back with `sudo chown "$(id -u):$(id -g)" <folder>`.
3. Set `allowRootInstall: true` only when the application needs the install as root.

**Validation.** Run `<application> service install` as the user, in a login session. Then run `<application> service status --check`, and check that it exits 0.
