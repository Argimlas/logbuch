use std::{
    hash::{DefaultHasher, Hash, Hasher},
    io::{ErrorKind, Read, Write},
    path::{Component, Path, PathBuf},
};

use cap_std::{
    ambient_authority,
    fs::{Dir, DirEntry, Metadata, OpenOptions},
};
use cap_tempfile::TempFile;
use serde::Serialize;

use crate::{
    Error, LineEnding, Result, TextFile,
    text::{decode, encode, version},
};

const IMAGE_EXTENSIONS: [&str; 6] = ["gif", "jpeg", "jpg", "png", "svg", "webp"];
const MAX_IMAGE_BYTES: u64 = 20_000_000;

/// An opened folder. Paths are relative to it and separated by `/`, the folder
/// itself is `""`. `cap-std` resolves them and refuses every path that leads
/// outside, be it absolute, through `..` or through a link.
pub struct Folder {
    dir: Dir,
    /// Only for watching, which needs real paths. Files are reached through `dir`.
    root: PathBuf,
    name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub name: String,
    pub kind: EntryKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    Folder,
    File,
    /// Can't be opened: broken links, links out of the folder, devices, names
    /// that aren't UTF-8.
    Other,
}

impl Folder {
    pub fn open(path: &Path) -> Result<Self> {
        let dir = Dir::open_ambient_dir(path, ambient_authority())?;
        let name = path.file_name().unwrap_or(path.as_os_str());
        Ok(Self {
            dir,
            root: path.canonicalize()?,
            name: name.to_string_lossy().into_owned(),
        })
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// Lists one level: folders first, then by name.
    pub fn list(&self, path: &str) -> Result<Vec<Entry>> {
        let path = if path.is_empty() { "." } else { path };
        let dir = self.dir.open_dir(path)?;
        let mut entries = dir
            .entries()?
            .map(|entry| Ok(describe(&dir, &entry?)))
            .collect::<Result<Vec<_>>>()?;
        entries.sort_by_cached_key(|entry| {
            (
                entry.kind != EntryKind::Folder,
                entry.name.to_lowercase(),
                entry.name.clone(),
            )
        });
        Ok(entries)
    }

    pub fn read(&self, path: &str) -> Result<TextFile> {
        decode(self.read_bytes(path, OpenOptions::new().read(true))?)
    }

    /// Where a folder is on disk. Fails if it is outside or not a folder.
    pub(crate) fn locate(&self, path: &str) -> Result<PathBuf> {
        let path = if path.is_empty() { "." } else { path };
        if !self.dir.metadata(path)?.is_dir() {
            return Err(Error::NotFound);
        }
        Ok(self.root.join(self.dir.canonicalize(path)?))
    }

    /// Reads an image as it is on disk. Which kind it is only shows in the
    /// extension, the content is not checked.
    pub fn read_image(&self, path: &str) -> Result<Vec<u8>> {
        if self.image_metadata(path)?.len() > MAX_IMAGE_BYTES {
            return Err(Error::TooLarge);
        }
        self.read_bytes(path, OpenOptions::new().read(true))
    }

    /// Another one whenever the image was changed or replaced. Made from its
    /// size and the time of its last change, so asking often costs little.
    pub fn image_version(&self, path: &str) -> Result<String> {
        let metadata = self.image_metadata(path)?;
        let mut hasher = DefaultHasher::new();
        metadata.len().hash(&mut hasher);
        metadata.modified()?.into_std().hash(&mut hasher);
        Ok(format!("{:016x}", hasher.finish()))
    }

    fn image_metadata(&self, path: &str) -> Result<Metadata> {
        let is_image = Path::new(path)
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                IMAGE_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str())
            });
        if !is_image {
            return Err(Error::UnsupportedImage);
        }
        let metadata = self.dir.metadata(path)?;
        if !metadata.is_file() {
            return Err(Error::NotAFile);
        }
        Ok(metadata)
    }

    /// Replaces the content of a file and returns its new version. Fails with
    /// [`Error::ChangedOnDisk`] unless the file still has the version it had
    /// when it was read, or still doesn't exist if `expected_version` is `None`.
    pub fn write(
        &self,
        path: &str,
        text: &str,
        line_ending: LineEnding,
        expected_version: Option<&str>,
    ) -> Result<String> {
        let Some(expected_version) = expected_version else {
            return self.create(path, &encode(text, line_ending, b""));
        };
        // Asking for write access keeps read-only files safe: replacing a file
        // only needs access to its folder.
        let on_disk = self.read_bytes(path, OpenOptions::new().read(true).write(true))?;
        if version(&on_disk) != expected_version {
            return Err(Error::ChangedOnDisk);
        }

        // Replace the target of a link, not the link.
        let target = self.dir.canonicalize(path)?;
        let name = target.file_name().ok_or(Error::NotAFile)?;
        let parent = match target.parent() {
            Some(parent) if parent.components().any(|c| c != Component::CurDir) => {
                self.dir.open_dir(parent)?
            }
            _ => self.dir.try_clone()?,
        };

        // Written next to the file and then renamed, so a crash can't leave
        // half a file behind.
        let bytes = encode(text, line_ending, &on_disk);
        let mut file = TempFile::new(&parent)?;
        file.as_file()
            .set_permissions(parent.metadata(name)?.permissions())?;
        file.write_all(&bytes)?;
        file.as_file().sync_all()?;
        file.replace(name)?;
        Ok(version(&bytes))
    }

    /// Deletes a file for good. Fails with [`Error::ChangedOnDisk`] unless it
    /// still has the version it had when it was read. Of a link only the link
    /// is deleted.
    pub fn delete(&self, path: &str, expected_version: &str) -> Result<()> {
        // Write access for the same reason as in `write`.
        let on_disk = self.read_bytes(path, OpenOptions::new().read(true).write(true))?;
        if version(&on_disk) != expected_version {
            return Err(Error::ChangedOnDisk);
        }
        Ok(self.dir.remove_file(path)?)
    }

    /// Creates a file, and its folder if that is gone too.
    fn create(&self, path: &str, bytes: &[u8]) -> Result<String> {
        if let Some(parent) = Path::new(path).parent()
            && !parent.as_os_str().is_empty()
        {
            self.dir.create_dir_all(parent)?;
        }
        // Not written next to it and renamed: that would replace a file that
        // turned up in the meantime.
        let mut file = self
            .dir
            .open_with(path, OpenOptions::new().write(true).create_new(true))
            .map_err(|error| match error.kind() {
                ErrorKind::AlreadyExists => Error::ChangedOnDisk,
                _ => error.into(),
            })?;
        if let Err(error) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            // Half a file would look like one of another program.
            let _ = self.dir.remove_file(path);
            return Err(error.into());
        }
        Ok(version(bytes))
    }

    fn read_bytes(&self, path: &str, options: &OpenOptions) -> Result<Vec<u8>> {
        // Checked before opening, because opening a named pipe blocks.
        if !self.dir.metadata(path)?.is_file() {
            return Err(Error::NotAFile);
        }
        let mut bytes = Vec::new();
        self.dir.open_with(path, options)?.read_to_end(&mut bytes)?;
        Ok(bytes)
    }
}

fn describe(dir: &Dir, entry: &DirEntry) -> Entry {
    let file_name = entry.file_name();
    let kind = match dir.metadata(&file_name) {
        _ if file_name.to_str().is_none() => EntryKind::Other,
        Ok(metadata) if metadata.is_dir() => EntryKind::Folder,
        Ok(metadata) if metadata.is_file() => EntryKind::File,
        _ => EntryKind::Other,
    };
    Entry {
        name: file_name.to_string_lossy().into_owned(),
        kind,
    }
}
