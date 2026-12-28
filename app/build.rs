fn main() {
    // Listed commands need a permission in capabilities/, all others are refused.
    let commands = tauri_build::AppManifest::new().commands(&[
        "open_folder",
        "list_folder",
        "read_file",
        "read_image",
        "image_version",
        "write_file",
        "delete_file",
        "watch_folders",
        "open_url",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("failed to run the Tauri build script");
}
