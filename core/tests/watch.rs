use std::{
    fs,
    path::PathBuf,
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

use logbuch_core::{Folder, LineEnding, Watcher};
use tempfile::TempDir;

/// Longer than changes are collected.
const SILENCE: Duration = Duration::from_millis(700);
const TIMEOUT: Duration = Duration::from_secs(5);

struct Setup {
    _temp: TempDir,
    root: PathBuf,
    outside: PathBuf,
    folder: Folder,
    watcher: Watcher,
    changes: Receiver<Vec<String>>,
}

impl Setup {
    fn watch(&mut self, folders: &[&str]) {
        let folders: Vec<_> = folders.iter().map(|&folder| folder.to_owned()).collect();
        self.watcher.set(&self.folder, &folders).unwrap();
    }

    fn assert_changed(&self, folders: &[&str]) {
        assert_eq!(self.changes.recv_timeout(TIMEOUT).unwrap(), folders);
    }

    fn assert_quiet(&self) {
        let change = self.changes.recv_timeout(SILENCE);
        assert!(change.is_err(), "{change:?}");
    }
}

fn setup() -> Setup {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    let outside = temp.path().join("outside");
    fs::create_dir_all(root.join("sub/deep")).unwrap();
    fs::create_dir(&outside).unwrap();
    fs::write(root.join("note.md"), "one").unwrap();
    fs::write(root.join("sub/inner.md"), "inner").unwrap();
    let (sender, changes) = mpsc::channel();
    Setup {
        _temp: temp,
        folder: Folder::open(&root).unwrap(),
        root,
        outside,
        watcher: Watcher::new(move |folders| sender.send(folders).unwrap_or(())).unwrap(),
        changes,
    }
}

#[test]
fn every_kind_of_change_is_reported() {
    let mut setup = setup();
    setup.watch(&["", "sub"]);
    let note = setup.root.join("note.md");

    fs::write(&note, "two").unwrap();
    setup.assert_changed(&[""]);

    // Twice, because a watch on the file itself would be lost with the first.
    for text in ["three", "four"] {
        let temporary = setup.root.join(".note.tmp");
        fs::write(&temporary, text).unwrap();
        fs::rename(&temporary, &note).unwrap();
        setup.assert_changed(&[""]);
    }

    fs::rename(&note, setup.root.join("sub/note.md")).unwrap();
    setup.assert_changed(&["", "sub"]);

    fs::remove_file(setup.root.join("sub/note.md")).unwrap();
    setup.assert_changed(&["sub"]);
}

#[test]
fn reading_and_listing_are_not_changes() {
    let mut setup = setup();
    setup.watch(&["", "sub"]);
    setup.folder.read("note.md").unwrap();
    setup.folder.list("").unwrap();
    setup.folder.list("sub").unwrap();
    setup.watch(&["", "sub"]);
    setup.assert_quiet();
}

#[test]
fn quick_changes_are_reported_together() {
    let mut setup = setup();
    setup.watch(&[""]);
    for i in 0..10 {
        fs::write(setup.root.join("note.md"), i.to_string()).unwrap();
        thread::sleep(Duration::from_millis(20));
    }
    setup.assert_changed(&[""]);
    setup.assert_quiet();
}

#[test]
fn constant_changes_are_reported_too() {
    let mut setup = setup();
    setup.watch(&[""]);
    let start = Instant::now();
    while setup.changes.try_recv().is_err() {
        assert!(start.elapsed() < TIMEOUT, "nothing reported");
        fs::write(setup.root.join("note.md"), "again").unwrap();
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn only_the_given_folders_are_watched() {
    let mut setup = setup();
    setup.watch(&["", "sub"]);
    fs::write(setup.root.join("sub/deep/new.md"), "").unwrap();
    setup.assert_quiet();

    setup.watch(&["sub/deep"]);
    fs::write(setup.root.join("note.md"), "two").unwrap();
    fs::write(setup.root.join("sub/inner.md"), "two").unwrap();
    setup.assert_quiet();
    fs::write(setup.root.join("sub/deep/new.md"), "two").unwrap();
    setup.assert_changed(&["sub/deep"]);
}

#[test]
fn a_folder_that_was_replaced_is_watched_again() {
    let mut setup = setup();
    setup.watch(&["", "sub"]);
    fs::rename(setup.root.join("sub"), setup.root.join("old")).unwrap();
    fs::create_dir(setup.root.join("sub")).unwrap();
    setup.assert_changed(&["", "sub"]);

    setup.watch(&["", "sub"]);
    fs::write(setup.root.join("sub/new.md"), "").unwrap();
    setup.assert_changed(&["sub"]);
    // No longer the one that has another name now.
    fs::write(setup.root.join("old/inner.md"), "").unwrap();
    setup.assert_quiet();

    fs::remove_dir_all(setup.root.join("sub")).unwrap();
    setup.assert_changed(&["", "sub"]);
    setup.watch(&["", "sub"]);
    fs::create_dir(setup.root.join("sub")).unwrap();
    setup.assert_changed(&[""]);
    setup.watch(&["", "sub"]);
    fs::write(setup.root.join("sub/new.md"), "").unwrap();
    setup.assert_changed(&["sub"]);
}

#[test]
fn saving_and_creating_are_reported_like_any_change() {
    let mut setup = setup();
    setup.watch(&["", "sub"]);
    let file = setup.folder.read("note.md").unwrap();
    setup
        .folder
        .write("note.md", "two", LineEnding::Lf, Some(&file.version))
        .unwrap();
    setup.assert_changed(&[""]);
}

#[test]
fn folders_outside_are_not_watched() {
    let mut setup = setup();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&setup.outside, setup.root.join("linked")).unwrap();
    let absolute = setup.outside.to_str().unwrap().to_owned();
    setup.watch(&["..", "../outside", "sub/../../outside", &absolute, "linked"]);
    fs::write(setup.outside.join("secret.md"), "").unwrap();
    fs::write(setup.root.join("../new.md"), "").unwrap();
    setup.assert_quiet();
}

#[cfg(unix)]
#[test]
fn a_linked_folder_is_reported_with_all_its_paths() {
    let mut setup = setup();
    std::os::unix::fs::symlink("sub", setup.root.join("linked")).unwrap();
    setup.watch(&["linked", "sub"]);
    fs::write(setup.root.join("sub/inner.md"), "two").unwrap();
    setup.assert_changed(&["linked", "sub"]);
}

#[test]
fn missing_folders_and_files_are_skipped() {
    let mut setup = setup();
    setup.watch(&["missing", "note.md", ""]);
    fs::write(setup.root.join("note.md"), "two").unwrap();
    setup.assert_changed(&[""]);
}
