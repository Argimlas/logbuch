use std::{
    hash::{DefaultHasher, Hash, Hasher},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use similar::{Algorithm, capture_diff_slices_deadline};

use crate::{Error, Result};

/// Only a huge file that was changed almost everywhere takes longer to compare.
/// The comparison then gets coarser, not wrong.
const MAX_DIFF_TIME: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineEnding {
    Lf,
    Crlf,
    /// Some lines end with `\n`, others with `\r\n`.
    Mixed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    /// Lines end with `\n`, whatever they end with on disk.
    pub text: String,
    pub line_ending: LineEnding,
    /// Identifies the content on disk. Only valid while the program runs.
    pub version: String,
}

pub(crate) fn decode(bytes: Vec<u8>) -> Result<TextFile> {
    let version = version(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| Error::NotUtf8)?;
    let crlf = text.matches("\r\n").count();
    let line_ending = if crlf == 0 {
        LineEnding::Lf
    } else if crlf == text.matches('\n').count() {
        LineEnding::Crlf
    } else {
        LineEnding::Mixed
    };
    Ok(TextFile {
        text: text.replace("\r\n", "\n"),
        line_ending,
        version,
    })
}

/// `on_disk` is the file that `text` replaces.
pub(crate) fn encode(text: &str, line_ending: LineEnding, on_disk: &[u8]) -> Vec<u8> {
    match line_ending {
        LineEnding::Lf => text.into(),
        LineEnding::Crlf => text.replace('\n', "\r\n").into(),
        LineEnding::Mixed => encode_mixed(text, on_disk),
    }
}

/// Lines that are also on disk keep their line ending, changed ones take over
/// that of the line they replace, new ones that of the line above.
fn encode_mixed(text: &str, on_disk: &[u8]) -> Vec<u8> {
    let (old, endings): (Vec<_>, Vec<_>) = on_disk
        .split_inclusive(|&b| b == b'\n')
        .map(split_ending)
        .unzip();
    let (new, new_endings): (Vec<_>, Vec<_>) = text
        .as_bytes()
        .split_inclusive(|&b| b == b'\n')
        // Not split_ending: a "\r" in the text is not part of the line ending.
        .map(|line| line.split_at(line.len() - usize::from(line.ends_with(b"\n"))))
        .unzip();

    // Myers without the heuristics, which may count common lines like blank
    // ones as changed.
    let deadline = Some(Instant::now() + MAX_DIFF_TIME);
    let mut replaced = vec![None; new.len()];
    for op in capture_diff_slices_deadline(Algorithm::RawMyers, &old, &new, deadline) {
        for (new_line, old_line) in op.new_range().zip(op.old_range()) {
            replaced[new_line] = Some(endings[old_line]);
        }
    }

    let mut bytes = Vec::with_capacity(on_disk.len().max(text.len()));
    let mut ending = endings.first().copied().unwrap_or(b"\n");
    for ((line, new_ending), replaced) in new.iter().zip(new_endings).zip(replaced) {
        // The last line on disk may have no line ending to take over.
        ending = replaced.filter(|old| !old.is_empty()).unwrap_or(ending);
        bytes.extend_from_slice(line);
        if !new_ending.is_empty() {
            bytes.extend_from_slice(ending);
        }
    }
    bytes
}

/// Splits a line into its content and `\r\n`, `\n` or nothing.
fn split_ending(line: &[u8]) -> (&[u8], &[u8]) {
    let ending = if line.ends_with(b"\r\n") {
        2
    } else {
        usize::from(line.ends_with(b"\n"))
    };
    line.split_at(line.len() - ending)
}

pub(crate) fn version(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}
