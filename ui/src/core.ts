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
  /** Returns the new version. Fails with `changed_on_disk` if `file.version` is outdated. */
  writeFile(path: string, file: TextFile): Promise<string>;
}

export interface Entry {
  name: string;
  /** "other" can't be opened, e.g. a link that leads out of the folder. */
  kind: "folder" | "file" | "other";
}

export interface TextFile {
  /** Lines end with "\n". In files with mixed line endings some keep their "\r". */
  text: string;
  lineEnding: "lf" | "crlf";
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
    | "other";
  detail?: string;
}
