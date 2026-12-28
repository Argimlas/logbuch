//! Desktop shell: passes calls from the UI on to `logbuch-core`.

use std::sync::{Mutex, MutexGuard};

use logbuch_core::{Entry, Error, Folder, LineEnding, Result, TextFile};
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(OpenFolder::default())
        .invoke_handler(tauri::generate_handler![
            open_folder,
            list_folder,
            read_file,
            write_file
        ])
        .run(tauri::generate_context!())
        .expect("failed to start the app");
}
