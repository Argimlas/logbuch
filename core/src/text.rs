use std::hash::{DefaultHasher, Hash, Hasher};

use serde::{Deserialize, Serialize};

use crate::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineEnding {
    Lf,
    Crlf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    /// Lines end with `\n`. A `\r` is only left in files that mix line endings;
    /// it has to stay in the text, so that saving doesn't change other lines.
    pub text: String,
    pub line_ending: LineEnding,
    /// Identifies the content on disk. Only valid while the program runs.
    pub version: String,
}

pub(crate) fn decode(bytes: Vec<u8>) -> Result<TextFile> {
    let version = version(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| Error::NotUtf8)?;
    let crlf = text.matches("\r\n").count();
    let only_crlf =
        crlf > 0 && crlf == text.matches('\n').count() && crlf == text.matches('\r').count();
    Ok(if only_crlf {
        TextFile {
            text: text.replace("\r\n", "\n"),
            line_ending: LineEnding::Crlf,
            version,
        }
    } else {
        TextFile {
            text,
            line_ending: LineEnding::Lf,
            version,
        }
    })
}

pub(crate) fn encode(text: &str, line_ending: LineEnding) -> Vec<u8> {
    match line_ending {
        LineEnding::Lf => text.into(),
        LineEnding::Crlf => text.replace('\n', "\r\n").into(),
    }
}

pub(crate) fn version(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}
