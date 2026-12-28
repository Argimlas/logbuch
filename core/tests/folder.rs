use std::{
    fs,
    path::{Path, PathBuf},
};

use logbuch_core::{EntryKind, Error, Folder, LineEnding};
use tempfile::TempDir;

/// A folder to open, with a file next to it that must stay out of reach.
struct Setup {
    _temp: TempDir,
    root: PathBuf,
    secret: PathBuf,
    folder: Folder,
}

fn setup() -> Setup {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    let outside = temp.path().join("outside");
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::create_dir(&outside).unwrap();
    let secret = outside.join("secret.md");
    fs::write(&secret, "secret").unwrap();
    fs::write(root.join("note.md"), "# Note\n").unwrap();
    fs::write(root.join("sub/inner.md"), "inner\n").unwrap();
    let folder = Folder::open(&root).unwrap();
    Setup {
        _temp: temp,
        root,
        secret,
        folder,
    }
}

/// Read, append and save, like the editor does.
fn append(folder: &Folder, path: &str, text: &str) -> Result<String, Error> {
    let file = folder.read(path)?;
    folder.write(
        path,
        &(file.text + text),
        file.line_ending,
        Some(&file.version),
    )
}

fn assert_out_of_reach(setup: &Setup, path: &str) {
    assert_eq!(setup.folder.read(path), Err(Error::NoAccess), "read {path}");
    let version = Folder::open(setup.secret.parent().unwrap())
        .unwrap()
        .read("secret.md")
        .unwrap()
        .version;
    assert_eq!(
        setup
            .folder
            .write(path, "changed", LineEnding::Lf, Some(&version)),
        Err(Error::NoAccess),
        "write {path}"
    );
    assert_eq!(
        setup.folder.delete(path, &version),
        Err(Error::NoAccess),
        "delete {path}"
    );
    assert_eq!(fs::read_to_string(&setup.secret).unwrap(), "secret");
}

#[test]
fn lists_folders_first_then_by_name() {
    let setup = setup();
    fs::write(setup.root.join("Alpha.md"), "").unwrap();
    fs::create_dir(setup.root.join(".git")).unwrap();
    let names = |path| -> Vec<_> {
        setup
            .folder
            .list(path)
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect()
    };
    assert_eq!(names(""), [".git", "sub", "Alpha.md", "note.md"]);
    assert_eq!(names("sub"), ["inner.md"]);
    assert_eq!(setup.folder.name(), "project");
}

#[test]
fn parent_paths_cannot_leave_the_folder() {
    let setup = setup();
    assert_out_of_reach(&setup, "../outside/secret.md");
    assert_out_of_reach(&setup, "sub/../../outside/secret.md");
    assert_eq!(setup.folder.list(".."), Err(Error::NoAccess));
    assert_eq!(setup.folder.list("sub/../../outside"), Err(Error::NoAccess));
    assert_eq!(
        setup.folder.read("sub/../note.md").unwrap().text,
        "# Note\n"
    );
}

#[test]
fn absolute_paths_are_refused() {
    let setup = setup();
    assert_out_of_reach(&setup, setup.secret.to_str().unwrap());
    assert_eq!(setup.folder.list("/"), Err(Error::NoAccess));
}

#[test]
fn images_are_read_as_they_are() {
    let setup = setup();
    let bytes = b"\x89PNG\r\n\xff";
    for name in [
        "a.png",
        "sub/a.PNG",
        "a.jpg",
        "a.jpeg",
        "a.gif",
        "a.webp",
        "a.svg",
    ] {
        fs::write(setup.root.join(name), bytes).unwrap();
        assert_eq!(setup.folder.read_image(name).unwrap(), bytes, "{name}");
    }
}

#[test]
fn a_changed_image_has_another_version() {
    let setup = setup();
    let path = setup.root.join("a.png");
    let version = || setup.folder.image_version("a.png").unwrap();
    // The size stays the same, so only the time tells.
    let write = |text, seconds| {
        fs::write(&path, text).unwrap();
        let time = std::time::UNIX_EPOCH + std::time::Duration::from_secs(seconds);
        let file = fs::File::options().write(true).open(&path).unwrap();
        file.set_modified(time).unwrap();
    };
    write("old", 1000);
    let old = version();
    assert_eq!(version(), old);
    write("new", 1001);
    let new = version();
    assert_ne!(new, old);
    write("newer", 1001);
    assert_ne!(version(), new);
}

#[test]
fn only_images_are_read_as_images() {
    let setup = setup();
    fs::write(setup.root.join("a.pdf"), "").unwrap();
    fs::create_dir(setup.root.join("folder.png")).unwrap();
    let error = |path| {
        let error = setup.folder.read_image(path).unwrap_err();
        assert_eq!(setup.folder.image_version(path), Err(error.clone()));
        error
    };
    for path in ["note.md", "a.pdf", "png", ".png", ""] {
        assert_eq!(error(path), Error::UnsupportedImage, "{path}");
    }
    assert_eq!(error("folder.png"), Error::NotAFile);
    assert_eq!(error("missing.png"), Error::NotFound);
}

#[test]
fn big_images_are_refused() {
    let setup = setup();
    let file = fs::File::create(setup.root.join("big.png")).unwrap();
    file.set_len(20_000_000).unwrap();
    assert_eq!(
        setup.folder.read_image("big.png").unwrap().len(),
        20_000_000
    );
    file.set_len(20_000_001).unwrap();
    assert_eq!(setup.folder.read_image("big.png"), Err(Error::TooLarge));
}

#[test]
fn images_outside_the_folder_are_refused() {
    let setup = setup();
    let secret = setup.secret.with_file_name("secret.png");
    fs::write(&secret, "secret").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&secret, setup.root.join("link.png")).unwrap();
    for path in [
        "../outside/secret.png",
        secret.to_str().unwrap(),
        #[cfg(unix)]
        "link.png",
    ] {
        assert_eq!(
            setup.folder.read_image(path),
            Err(Error::NoAccess),
            "{path}"
        );
        assert_eq!(
            setup.folder.image_version(path),
            Err(Error::NoAccess),
            "{path}"
        );
    }
}

#[cfg(unix)]
mod unix {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    fn kind(folder: &Folder, name: &str) -> EntryKind {
        folder
            .list("")
            .unwrap()
            .into_iter()
            .find(|entry| entry.name == name)
            .unwrap()
            .kind
    }

    #[test]
    fn links_out_of_the_folder_are_refused() {
        let setup = setup();
        symlink(&setup.secret, setup.root.join("absolute.md")).unwrap();
        symlink("../outside/secret.md", setup.root.join("relative.md")).unwrap();
        symlink("../outside", setup.root.join("linked")).unwrap();
        symlink("relative.md", setup.root.join("chained.md")).unwrap();

        for path in [
            "absolute.md",
            "relative.md",
            "linked/secret.md",
            "chained.md",
        ] {
            assert_out_of_reach(&setup, path);
        }
        assert_eq!(setup.folder.list("linked"), Err(Error::NoAccess));
        for name in ["absolute.md", "relative.md", "linked", "chained.md"] {
            assert_eq!(kind(&setup.folder, name), EntryKind::Other, "{name}");
        }
    }

    #[test]
    fn links_inside_the_folder_work_and_stay_links() {
        let setup = setup();
        symlink("sub/inner.md", setup.root.join("link.md")).unwrap();
        symlink("sub", setup.root.join("linked")).unwrap();
        assert_eq!(kind(&setup.folder, "link.md"), EntryKind::File);
        assert_eq!(kind(&setup.folder, "linked"), EntryKind::Folder);

        append(&setup.folder, "link.md", "one\n").unwrap();
        append(&setup.folder, "linked/inner.md", "two\n").unwrap();
        assert_eq!(
            fs::read_to_string(setup.root.join("sub/inner.md")).unwrap(),
            "inner\none\ntwo\n"
        );
        assert!(setup.root.join("link.md").is_symlink());
    }

    #[test]
    fn deleting_a_link_keeps_its_target() {
        let setup = setup();
        symlink("sub/inner.md", setup.root.join("link.md")).unwrap();
        let version = setup.folder.read("link.md").unwrap().version;
        setup.folder.delete("link.md", &version).unwrap();
        assert!(!setup.root.join("link.md").is_symlink());
        assert!(setup.root.join("sub/inner.md").exists());
    }

    #[test]
    fn broken_links_do_not_break_the_list() {
        let setup = setup();
        symlink("missing.md", setup.root.join("broken.md")).unwrap();
        assert_eq!(kind(&setup.folder, "broken.md"), EntryKind::Other);
        assert_eq!(kind(&setup.folder, "note.md"), EntryKind::File);
    }

    #[test]
    fn saving_keeps_permissions() {
        let setup = setup();
        let path = setup.root.join("note.md");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        append(&setup.folder, "note.md", "more\n").unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o640
        );
    }

    #[test]
    fn read_only_files_are_not_replaced() {
        let setup = setup();
        let path = setup.root.join("note.md");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        // root may write anyway
        if fs::OpenOptions::new().write(true).open(&path).is_ok() {
            return;
        }
        assert_eq!(
            append(&setup.folder, "note.md", "more\n"),
            Err(Error::NoAccess)
        );
        let version = setup.folder.read("note.md").unwrap().version;
        assert_eq!(
            setup.folder.delete("note.md", &version),
            Err(Error::NoAccess)
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "# Note\n");
    }
}

#[test]
fn saving_leaves_no_other_files_behind() {
    let setup = setup();
    append(&setup.folder, "sub/inner.md", "more\n").unwrap();
    assert_eq!(
        fs::read_to_string(setup.root.join("sub/inner.md")).unwrap(),
        "inner\nmore\n"
    );
    assert_eq!(setup.folder.list("sub").unwrap().len(), 1);
}

#[test]
fn line_endings_survive() {
    let setup = setup();
    let cases = [
        ("lf", "a\nb\n", "a\nb\n", LineEnding::Lf),
        ("crlf", "a\r\nb\r\n", "a\nb\n", LineEnding::Crlf),
        ("mixed", "a\r\nb\nc\r\n", "a\nb\nc\n", LineEnding::Mixed),
        ("mixed, open end", "a\nb\r\nc", "a\nb\nc", LineEnding::Mixed),
        ("lone cr", "a\rb\r\n", "a\rb\n", LineEnding::Crlf),
        ("lone cr, lf", "a\rb\n", "a\rb\n", LineEnding::Lf),
        (
            "lone cr, mixed",
            "a\r\r\nb\nc\r",
            "a\r\nb\nc\r",
            LineEnding::Mixed,
        ),
        ("none", "a", "a", LineEnding::Lf),
        ("empty", "", "", LineEnding::Lf),
        ("bom", "\u{feff}a\r\n", "\u{feff}a\n", LineEnding::Crlf),
    ];
    for (name, on_disk, text, line_ending) in cases {
        let path = setup.root.join("endings.md");
        fs::write(&path, on_disk).unwrap();
        let file = setup.folder.read("endings.md").unwrap();
        assert_eq!(
            (file.text.as_str(), file.line_ending),
            (text, line_ending),
            "{name}"
        );
        setup
            .folder
            .write(
                "endings.md",
                &file.text,
                file.line_ending,
                Some(&file.version),
            )
            .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), on_disk, "{name}");
    }
}

#[test]
fn new_lines_in_a_crlf_file_get_crlf() {
    let setup = setup();
    let path = setup.root.join("windows.md");
    fs::write(&path, "a\r\n").unwrap();
    append(&setup.folder, "windows.md", "b\n").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "a\r\nb\r\n");
}

#[test]
fn edits_keep_the_other_line_endings() {
    let setup = setup();
    let path = setup.root.join("mixed.md");
    let on_disk = "one\r\ntwo\n\r\n\nthree\r\nfour\n";
    let cases = [
        (
            "typing",
            "one\ntwoX\n\n\nthreeX\nfour\n",
            "one\r\ntwoX\n\r\n\nthreeX\r\nfour\n",
        ),
        (
            "enter",
            "one\nX\ntwo\n\n\nthree\nfour\n",
            "one\r\nX\r\ntwo\n\r\n\nthree\r\nfour\n",
        ),
        (
            "enter in a line",
            "one\ntwo\n\n\nth\nree\nfour\n",
            "one\r\ntwo\n\r\n\nth\r\nree\r\nfour\n",
        ),
        (
            "new first line",
            "X\none\ntwo\n\n\nthree\nfour\n",
            "X\r\none\r\ntwo\n\r\n\nthree\r\nfour\n",
        ),
        (
            "joined lines",
            "onetwo\n\n\nthree\nfour\n",
            "onetwo\r\n\r\n\nthree\r\nfour\n",
        ),
        ("deleted lines", "one\nfour\n", "one\r\nfour\n"),
        (
            "no last line ending",
            "one\ntwo\n\n\nthree\nfour",
            "one\r\ntwo\n\r\n\nthree\r\nfour",
        ),
        ("everything deleted", "", ""),
        ("everything replaced", "X", "X"),
    ];
    for (name, text, expected) in cases {
        fs::write(&path, on_disk).unwrap();
        let file = setup.folder.read("mixed.md").unwrap();
        setup
            .folder
            .write("mixed.md", text, file.line_ending, Some(&file.version))
            .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), expected, "{name}");
    }
}

#[test]
fn text_after_an_open_last_line_gets_the_ending_above() {
    let setup = setup();
    let path = setup.root.join("mixed.md");
    fs::write(&path, "a\nb\r\nc").unwrap();
    append(&setup.folder, "mixed.md", "\nd\n").unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), "a\nb\r\nc\r\nd\r\n");
}

#[test]
fn a_file_changed_on_disk_is_not_overwritten() {
    let setup = setup();
    let path = setup.root.join("note.md");
    let file = setup.folder.read("note.md").unwrap();
    // Same length, so only the content gives it away.
    fs::write(&path, "# Nota\n").unwrap();
    let save = |version: &str| {
        setup
            .folder
            .write("note.md", "mine", LineEnding::Lf, Some(version))
    };
    assert_eq!(save(&file.version), Err(Error::ChangedOnDisk));
    assert_eq!(fs::read_to_string(&path).unwrap(), "# Nota\n");

    fs::remove_file(&path).unwrap();
    assert_eq!(save(&file.version), Err(Error::NotFound));
    assert!(!path.exists());
}

#[test]
fn only_the_version_that_was_read_is_deleted() {
    let setup = setup();
    let path = setup.root.join("note.md");
    let old = setup.folder.read("note.md").unwrap().version;
    fs::write(&path, "# Nota\n").unwrap();
    let delete = |version: &str| setup.folder.delete("note.md", version);
    assert_eq!(delete(&old), Err(Error::ChangedOnDisk));
    assert_eq!(fs::read_to_string(&path).unwrap(), "# Nota\n");

    let new = setup.folder.read("note.md").unwrap().version;
    assert_eq!(delete(&new), Ok(()));
    assert!(!path.exists());
    assert_eq!(delete(&new), Err(Error::NotFound));
    assert_eq!(setup.folder.delete("sub", &new), Err(Error::NotAFile));
}

#[test]
fn a_deleted_file_can_be_created_again() {
    let setup = setup();
    let create = |path: &str| setup.folder.write(path, "a\nb\n", LineEnding::Crlf, None);
    fs::remove_dir_all(setup.root.join("sub")).unwrap();
    for path in ["new.md", "sub/inner.md", "sub/deep/new.md"] {
        let version = create(path).unwrap();
        let file = setup.folder.read(path).unwrap();
        assert_eq!(file.text, "a\nb\n", "{path}");
        assert_eq!(file.line_ending, LineEnding::Crlf, "{path}");
        assert_eq!(file.version, version, "{path}");
    }
}

#[test]
fn creating_never_replaces_a_file() {
    let setup = setup();
    let create = |path: &str| setup.folder.write(path, "mine", LineEnding::Lf, None);
    assert_eq!(create("note.md"), Err(Error::ChangedOnDisk));
    assert_eq!(create("sub"), Err(Error::ChangedOnDisk));
    assert_eq!(
        fs::read_to_string(setup.root.join("note.md")).unwrap(),
        "# Note\n"
    );
}

#[test]
fn nothing_is_created_outside_the_folder() {
    let setup = setup();
    let outside = setup.secret.parent().unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(outside, setup.root.join("linked")).unwrap();
    for path in [
        "../outside/new.md",
        "../outside/new/new.md",
        outside.join("new.md").to_str().unwrap(),
        #[cfg(unix)]
        "linked/new.md",
        #[cfg(unix)]
        "linked/new/new.md",
    ] {
        assert!(
            setup.folder.write(path, "", LineEnding::Lf, None).is_err(),
            "{path}"
        );
    }
    assert_eq!(fs::read_dir(outside).unwrap().count(), 1);
}

#[test]
fn saving_twice_works_with_the_returned_version() {
    let setup = setup();
    let file = setup.folder.read("note.md").unwrap();
    let version = setup
        .folder
        .write("note.md", "one", LineEnding::Lf, Some(&file.version))
        .unwrap();
    setup
        .folder
        .write("note.md", "two", LineEnding::Lf, Some(&version))
        .unwrap();
    assert_eq!(setup.folder.read("note.md").unwrap().text, "two");
}

#[test]
fn only_utf8_files_can_be_read() {
    let setup = setup();
    fs::write(setup.root.join("latin1.md"), b"gr\xfc\xdfe").unwrap();
    assert_eq!(setup.folder.read("latin1.md"), Err(Error::NotUtf8));
    assert_eq!(setup.folder.read("sub"), Err(Error::NotAFile));
    assert_eq!(setup.folder.read("missing.md"), Err(Error::NotFound));
    assert_eq!(
        Folder::open(Path::new("/does/not/exist")).err(),
        Some(Error::NotFound)
    );
}
