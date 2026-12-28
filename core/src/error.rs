use std::{fmt, io};

use serde::Serialize;

pub type Result<T> = std::result::Result<T, Error>;

/// Reaches the UI as `{ code, detail? }`. The UI has the texts for the codes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", content = "detail", rename_all = "snake_case")]
pub enum Error {
    NotFound,
    /// No permission, or the path leads out of the opened folder.
    NoAccess,
    NotAFile,
    NotUtf8,
    UnsupportedImage,
    TooLarge,
    ChangedOnDisk,
    /// Changes by other programs go unnoticed.
    NotWatched(String),
    Other(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Error::NotFound => f.write_str("not found"),
            Error::NoAccess => f.write_str("no access"),
            Error::NotAFile => f.write_str("not a file"),
            Error::NotUtf8 => f.write_str("not UTF-8 text"),
            Error::UnsupportedImage => f.write_str("unsupported image format"),
            Error::TooLarge => f.write_str("too large"),
            Error::ChangedOnDisk => f.write_str("changed on disk"),
            Error::NotWatched(detail) => write!(f, "not watched: {detail}"),
            Error::Other(detail) => f.write_str(detail),
        }
    }
}

impl std::error::Error for Error {}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => Error::NotFound,
            io::ErrorKind::PermissionDenied => Error::NoAccess,
            _ => Error::Other(error.to_string()),
        }
    }
}
