---
type: adr
title: ADR-0236 - install.sh --unmanaged refuses when it cannot read the installation record
description: Under --unmanaged, an install.json that exists but cannot be read, or a directory on the record's path the script cannot search, fails before any download with exit 2 and a sentence that names the record when <dir>/<name> exists as a file or a link, even a dangling one, because the script cannot tell whether --dir holds the recorded binary; with no <dir>/<name>, the side copy installs. It supersedes in part ADR-0219's clause that an unreadable record installs as before, silently.
status: proposed
binds: all
created: 2026-12-16
modified: 2026-12-16
---

# ADR-0236 - install.sh --unmanaged refuses when it cannot read the installation record

## Context

[ADR-0219](0219-install-sh-unmanaged-refuses-a-dir-that-holds-the-recorded-installation.md) has `install.sh --unmanaged` read the existing `install.json` and refuse a `--dir` that holds the binary it records, so a side copy never replaces the recorded binary and leaves the record's digest naming other bytes. It installs as before, silently, when it cannot read the record.

A record the script cannot read is still a record, and the binary it names may be in `--dir`. Installing there replaces the recorded binary, the fault ADR-0219 exists to prevent, with nothing on stderr. A root-run install that keeps the operator's `HOME` leaves the record root-owned, and under a restrictive umask the script's own `mkdir -p` leaves the record directories unsearchable too. A directory without search permission makes `test -f` fail the same way a missing file does, so the script cannot tell an unsearchable record from none.

## Decision

- **The refusal.** Under `--unmanaged`, after the install path's character check and before any download, the script refuses when `install.json` exists but cannot be read, or when a directory on the record's path, from the root down to `<state>/<name>/installation`, exists but it cannot search it, and `<dir>/<name>` exists as a file or a link, even a dangling one, because only then can the install replace the recorded binary. It prints `<name>: Cannot read the installation record <path>, so --unmanaged cannot check whether <dir> holds the recorded installation. Make the file readable, then run the installer again.` when the file cannot be read, or `<name>: Cannot read the installation record <path>, because <walked> cannot be searched, so --unmanaged cannot check whether <dir> holds the recorded installation. Allow searching <walked>, then run the installer again.` when a directory on the path cannot be searched, where `<walked>` is the first such directory from the root down. It exits 2, as an argument error does. The binary and `install.json` stay as they were.
- **What it leaves alone.** With no `<dir>/<name>`, `--unmanaged` installs the side copy while the record is unreadable, because it cannot replace the recorded binary. With no `install.json`, and no record directory it cannot search, `--unmanaged` installs as ADR-0219 states. A read that fails after the script found the record readable, which only a race produces, leaves no recorded path and installs.

## Considered options

- **Installing silently, as ADR-0219 states.** Rejected. The side copy may replace the recorded binary, which the record's digest then no longer names.
- **Refusing every side copy while the record is unreadable.** Rejected. A side copy into a directory without `<name>` cannot replace the recorded binary, so refusing it blocks the operator for nothing.
- **Warning and installing anyway.** Rejected, for the reason ADR-0219 rejects it: the install would still leave the record's digest naming other bytes.

## Consequences

An operator whose record the script cannot read learns it before anything is downloaded, and can make the record readable or run the installer as the user who owns it. The rendered script gains the check, so `loom init` reports a managed `install.sh` as out of date once. [The installer script reference](../toolchain/install.md#a-side-copy) documents the refusal.

This record supersedes in part ADR-0219's **What it leaves alone.** clause, its words that an `install.json` the script cannot read installs as ADR-0210 states, and the Consequences sentence that an unreadable record installs as before, silently. The rest of ADR-0219 stands. ADR-0219 carries a dated entry.

## Status

Proposed. It moves to accepted in the release PR of the release that ships it.

## Changelog

- 2026-12-16: Proposed for the refusal of an `install.json` the script cannot read (LM-801). It supersedes in part ADR-0219's clause that an unreadable record installs as before, silently. ADR-0219 carries a dated entry.
