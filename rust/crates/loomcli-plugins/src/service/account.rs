//! The account a system service runs as: what the platform's user database holds for a name, and
//! whether that account can use a path, which a program run as the account answers.

use std::ffi::OsString;
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;

use loomcli_core::{
    Error, FatalError, InputSchema, Issue, ValidationContext, Validator, with_schema_dialect,
};
use serde_json::Map;

use super::ServiceAccount;
use super::backend::Backend;
use super::manager::{Call, Manager, SUCCEEDED};
use super::messages;

/// An account of the user database, with the ids its files belong to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Account {
    /// What the author's callbacks read of it.
    pub(super) facts: ServiceAccount,
    pub(super) uid: u32,
    pub(super) gid: u32,
}

/// An entry as a user database holds it, each value absent when the database gives none.
struct Entry<'a> {
    name: Option<&'a [u8]>,
    uid: Option<&'a [u8]>,
    gid: Option<&'a [u8]>,
    home: Option<&'a [u8]>,
}

/// What `test` asks of a path.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Access {
    /// To execute a file, or to open a folder.
    Execute,
    Read,
    /// To write to a file, or to create one in a folder.
    Write,
}

/// The code `test` exits with for no.
const REFUSED: i32 = 1;

/// `getent`'s code for a name the database does not hold.
const NO_SUCH_KEY: i32 = 2;

/// `dscl`'s code for a name the database does not hold.
const NO_SUCH_RECORD: i32 = 56;

/// An id, read as the 32 bits it is stored in: a database that counts down from zero, as macOS does
/// for nobody, wraps.
fn id_of(text: &[u8]) -> Option<u32> {
    let id: i64 = std::str::from_utf8(text).ok()?.parse().ok()?;
    u32::try_from(id)
        .ok()
        .or_else(|| i32::try_from(id).ok().map(i32::cast_unsigned))
}

impl Entry<'_> {
    /// The account the entry describes, or none when it lacks a name, an id, or an absolute home.
    fn account(self) -> Option<Account> {
        let home = PathBuf::from(OsString::from_vec(self.home?.to_vec()));
        home.is_absolute().then_some(())?;
        Some(Account {
            facts: ServiceAccount {
                name: std::str::from_utf8(self.name?).ok()?.to_owned(),
                home,
            },
            uid: id_of(self.uid?)?,
            gid: id_of(self.gid?)?,
        })
    }
}

/// The account in a line of `getent passwd`: `name:password:uid:gid:comment:home:shell`.
pub(super) fn account_in_passwd(stdout: &[u8]) -> Option<Account> {
    let line = stdout.split(|&byte| byte == b'\n').next()?;
    let fields: Vec<&[u8]> = line.split(|&byte| byte == b':').collect();
    Entry {
        name: fields.first().copied(),
        uid: fields.get(2).copied(),
        gid: fields.get(3).copied(),
        home: fields.get(5).copied(),
    }
    .account()
}

/// The first value of an attribute `dscl . -read` prints: the word after `Name:`, or the whole of
/// the first indented line below it, where `dscl` puts a value that holds a space.
fn attribute<'a>(lines: &[&'a [u8]], name: &str) -> Option<&'a [u8]> {
    lines.iter().enumerate().find_map(|(index, line)| {
        let value = line.strip_prefix(name.as_bytes())?.strip_prefix(b":")?;
        if value.is_empty() {
            return lines.get(index + 1)?.strip_prefix(b" ");
        }
        value
            .strip_prefix(b" ")?
            .split(u8::is_ascii_whitespace)
            .next()
            .filter(|word| !word.is_empty())
    })
}

/// The account in what `dscl . -read` prints.
pub(super) fn account_in_directory(stdout: &[u8]) -> Option<Account> {
    let lines: Vec<&[u8]> = stdout.split(|&byte| byte == b'\n').collect();
    Entry {
        name: attribute(&lines, "RecordName"),
        uid: attribute(&lines, "UniqueID"),
        gid: attribute(&lines, "PrimaryGroupID"),
        home: attribute(&lines, "NFSHomeDirectory"),
    }
    .account()
}

/// A call of a program that is no service manager, so it has no report of its own.
fn call(program: &'static str, words: &[&str]) -> Call {
    Call {
        program,
        args: words.iter().map(|word| (*word).to_owned()).collect(),
        report: None,
    }
}

/// The account the user database holds under `name`, or the refusal of one that can run nothing.
pub(super) async fn look_up_account(
    manager: &Manager<'_>,
    backend: Backend,
    name: &str,
    account_option: Option<&str>,
) -> Result<Account, Error> {
    let (lookup, unknown) = match backend {
        Backend::Systemd => (call("getent", &["passwd", name]), NO_SUCH_KEY),
        Backend::Launchd => (
            call(
                "dscl",
                &[
                    ".",
                    "-read",
                    &format!("/Users/{name}"),
                    "RecordName",
                    "UniqueID",
                    "PrimaryGroupID",
                    "NFSHomeDirectory",
                ],
            ),
            NO_SUCH_RECORD,
        ),
    };
    let (code, stdout) = manager.expect_read(&lookup, &[SUCCEEDED, unknown]).await?;
    let account = if code != SUCCEEDED {
        None
    } else if backend == Backend::Systemd {
        account_in_passwd(&stdout.bytes)
    } else {
        account_in_directory(&stdout.bytes)
    };
    account.ok_or_else(|| {
        FatalError::new(match account_option {
            Some(spelling) => messages::account_missing(name, spelling),
            None => messages::account_missing_through_host(name),
        })
        .into()
    })
}

/// Whether the account can use a path, as `test` answers when the account runs it. The account can
/// read the environment of its own processes, so this one receives none of root's but `PATH`.
pub(super) async fn can_use(
    manager: &Manager<'_>,
    backend: Backend,
    account: &str,
    access: Access,
    path: &str,
) -> Result<bool, Error> {
    let flag = match access {
        Access::Execute => "-x",
        Access::Read => "-r",
        Access::Write => "-w",
    };
    let ask = match backend {
        Backend::Systemd => call(
            "runuser",
            &["-u", account, "--", "/usr/bin/test", flag, path],
        ),
        Backend::Launchd => call(
            "sudo",
            &["-n", "-u", account, "--", "/bin/test", flag, path],
        ),
    };
    let path = manager.env.get("PATH");
    let manager = Manager {
        env: path
            .map(|path| ("PATH".to_owned(), path.clone()))
            .into_iter()
            .collect(),
        ..*manager
    };
    let (code, _) = manager.expect_read(&ask, &[SUCCEEDED, REFUSED]).await?;
    Ok(code == SUCCEEDED)
}

/// The `--account` value: a name the user database could hold, and that no lookup reads as an
/// option or as a path.
pub(super) struct AccountName;

impl Validator for AccountName {
    type Output = String;

    fn validate(&self, input: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        let outside = |character: char| {
            // The reference's white space also holds U+FEFF.
            character == '/'
                || character == '\u{feff}'
                || character.is_whitespace()
                || character.is_control()
        };
        if input.is_empty() || input.starts_with('-') || input.contains(outside) {
            return Err(vec![Issue::new(messages::ACCOUNT_NAME_ISSUE)]);
        }
        Ok(input.to_owned())
    }

    fn input_schema(&self) -> InputSchema {
        let schema = Map::from_iter([("type".to_owned(), "string".into())]);
        Some(with_schema_dialect(schema))
    }
}
