// The one interface between the UI and the core. The UI has no other way to
// reach files. The types match the ones in core/src.

/** Paths are relative to the open folder and separated by "/", "" is the folder itself. */
export interface Core {
  /** Lets the user pick a folder and returns its name, or null if they cancelled. */
  openFolder(): Promise<string | null>;
  /** One level, sorted. */
  listFolder(path: string): Promise<Entry[]>;
  readFile(path: string): Promise<TextFile>;
  /** The bytes of an image file: PNG, JPEG, GIF, WebP or SVG, up to 20 MB. */
  readImage(path: string): Promise<ArrayBuffer>;
  /** Another one whenever the image was changed or replaced. Doesn't read the image. */
  imageVersion(path: string): Promise<string>;
  /**
   * Returns the new version. Fails with `changed_on_disk` if `file.version` is
   * outdated. Without a version, creates the file and fails if there is one.
   */
  writeFile(path: string, file: Omit<TextFile, "version"> & { version: string | null }): Promise<string>;
  /** Deletes a file for good. Fails with `changed_on_disk` if `version` is outdated. */
  deleteFile(path: string, version: string): Promise<void>;
  /**
   * Watches these folders and no others, each without its subfolders. To be
   * called again after a change, because a folder that was replaced is a new one.
   */
  watchFolders(paths: string[]): Promise<void>;
  /**
   * Something was created, changed, renamed or deleted in these folders. That
   * includes our own changes, so look at the files to know more.
   */
  onFoldersChanged(changed: (paths: string[]) => void): Promise<unknown>;
}

export interface Entry {
  name: string;
  /** "other" can't be opened, e.g. a link that leads out of the folder. */
  kind: "folder" | "file" | "other";
}

export interface TextFile {
  /** Lines end with "\n", whatever they end with on disk. */
  text: string;
  lineEnding: "lf" | "crlf" | "mixed";
  version: string;
}

/** What a rejected call is rejected with. */
export interface CoreError {
  code:
    | "not_found"
    | "no_access"
    | "not_a_file"
    | "not_utf8"
    | "unsupported_image"
    | "too_large"
    | "changed_on_disk"
    | "not_watched"
    | "other";
  detail?: string;
}
