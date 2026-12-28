//! The part of Logbuch that touches files. It knows nothing about the app
//! around it, so it can later run as a server too.

mod error;
mod folder;
mod text;
mod watch;

pub use error::{Error, Result};
pub use folder::{Entry, EntryKind, Folder};
pub use text::{LineEnding, TextFile};
pub use watch::Watcher;
