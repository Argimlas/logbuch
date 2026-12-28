//! Desktop shell: passes calls from the UI on to `logbuch-core`.

use std::sync::{Mutex, MutexGuard};

use logbuch_core::{Entry, Error, Folder, LineEnding, Result, TextFile};
use tauri::{AppHandle, State, Url, WebviewWindow, ipc::Response};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
struct OpenFolder(Mutex<Option<Folder>>);

impl OpenFolder {
    fn lock(&self) -> MutexGuard<'_, Option<Folder>> {
        self.0.lock().expect("a file operation panicked")
    }

    fn with<T>(&self, action: impl FnOnce(&Folder) -> Result<T>) -> Result<T> {
        match self.lock().as_ref() {
            Some(folder) => action(folder),
            None => Err(Error::Other("no folder is open".into())),
        }
    }
}

/// Returns the name of the folder, or nothing if the dialog was cancelled. The
/// dialog runs here and not in the UI, so the UI can't open a folder that
/// wasn't picked by the user.
#[tauri::command(async)]
fn open_folder(window: WebviewWindow, open: State<OpenFolder>) -> Result<Option<String>> {
    let Some(picked) = window
        .dialog()
        .file()
        .set_parent(&window)
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|error| Error::Other(error.to_string()))?;
    let folder = Folder::open(&path)?;
    let name = folder.name().to_owned();
    *open.lock() = Some(folder);
    Ok(Some(name))
}

#[tauri::command(async)]
fn list_folder(open: State<OpenFolder>, path: &str) -> Result<Vec<Entry>> {
    open.with(|folder| folder.list(path))
}

#[tauri::command(async)]
fn read_file(open: State<OpenFolder>, path: &str) -> Result<TextFile> {
    open.with(|folder| folder.read(path))
}

/// The UI gets the bytes as an `ArrayBuffer`.
#[tauri::command(async)]
fn read_image(open: State<OpenFolder>, path: &str) -> Result<Response> {
    open.with(|folder| folder.read_image(path))
        .map(Response::new)
}

#[tauri::command(async)]
fn write_file(
    open: State<OpenFolder>,
    path: &str,
    text: &str,
    line_ending: LineEnding,
    version: &str,
) -> Result<String> {
    open.with(|folder| folder.write(path, text, line_ending, version))
}

/// Opens a link in the browser or mail program. A command of our own instead of
/// the plugin's, so the UI can't open files or start programs.
#[tauri::command(async)]
fn open_url(app: AppHandle, url: &str) -> Result<()> {
    app.opener()
        .open_url(web_url(url)?, None::<&str>)
        .map_err(|error| Error::Other(error.to_string()))
}

fn web_url(url: &str) -> Result<Url> {
    match Url::parse(url) {
        Ok(url) if matches!(url.scheme(), "http" | "https" | "mailto") => Ok(url),
        _ => Err(Error::Other("not a web or mail link".into())),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .manage(OpenFolder::default())
        .invoke_handler(tauri::generate_handler![
            open_folder,
            list_folder,
            read_file,
            read_image,
            write_file,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("failed to start the app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_and_mail_links_are_opened() {
        for url in [
            "https://example.com/a?b=c#d",
            "http://example.com/",
            "HTTPS://example.com",
            "mailto:someone@example.com",
        ] {
            assert!(web_url(url).is_ok(), "{url}");
        }
        for url in [
            "file:///etc/passwd",
            "/etc/passwd",
            "--help",
            "javascript:alert(1)",
            "data:text/html,x",
            "smb://example.com/share",
            "www.example.com",
            "",
        ] {
            assert!(web_url(url).is_err(), "{url}");
        }
    }
}
