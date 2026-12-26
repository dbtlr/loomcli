- Change a run as root to create nothing when the log's path is a link to a file that does not exist. The record is lost and the failure is reported to `on_error`. Create the file first, as its user, to log through such a link.

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is an application with the logging plugin that runs as root and whose log file is itself a link to a file that does not exist. A link to a file that exists, a link to a folder on the way, and a run as any other user work as before.

**Why.** Root would own the new file, or give it away wherever the link points.

**Before and after.**

Before, the first run as root created the file the link names:

```sh
ln -s /data/notes.jsonl /var/log/notes/notes.jsonl
sudo notes sync
```

After, the file exists before that run. Here `svc` is the account that should own it:

```sh
ln -s /data/notes.jsonl /var/log/notes/notes.jsonl
sudo -u svc touch /data/notes.jsonl
sudo notes sync
```

**Steps.**

1. Find each log file that is a link and that a run as root writes to.
2. Create the file the link names, as the user who should own it, before the first run and again after anything removes it.

**Validation.** As root, run a Command that logs at `info` or above, and check that the file the link names gains a record.
