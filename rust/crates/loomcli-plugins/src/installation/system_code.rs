//! The reference's spelling of an I/O error's system code, shared by the MCP bind and accept
//! messages and the refresh's log event.

use std::io;

/// The reference spelling of an I/O error's system code, such as `ENOENT`, or `None` when the
/// error carries none.
#[cfg(unix)]
pub(crate) fn system_code(error: &io::Error) -> Option<String> {
    use nix::errno::Errno;

    let raw = error.raw_os_error()?;
    // libuv spells the shared ENOTSUP / EOPNOTSUPP code ENOTSUP on Linux.
    if raw == Errno::ENOTSUP as i32 {
        return Some("ENOTSUP".to_owned());
    }
    Some(match Errno::from_raw(raw) {
        // Node's getSystemErrorName spelling for a number it cannot name: a code, not a sentence.
        Errno::UnknownErrno => format!("Unknown system error {}", -i64::from(raw)),
        errno => format!("{errno:?}"),
    })
}

// The non-Unix build falls back to the I/O kinds for the codes it can name.
#[cfg(not(unix))]
pub(crate) fn system_code(error: &io::Error) -> Option<String> {
    match error.kind() {
        io::ErrorKind::AddrInUse => Some("EADDRINUSE"),
        io::ErrorKind::PermissionDenied => Some("EACCES"),
        io::ErrorKind::AddrNotAvailable => Some("EADDRNOTAVAIL"),
        io::ErrorKind::OutOfMemory => Some("ENOMEM"),
        io::ErrorKind::InvalidInput => Some("EINVAL"),
        io::ErrorKind::NotFound => Some("ENOENT"),
        _ => None,
    }
    .map(str::to_owned)
}
