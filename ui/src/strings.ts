// All texts of the UI.

import type { CoreError } from "./core";

export const strings = {
  openFolder: "Open folder",
  noFolder: "Open a folder to start.",
  noFile: "Pick a Markdown file from the list.",
  emptyFolder: "Empty",
  notOpenable: "Only Markdown files can be opened",
  unsaved: "Unsaved",
  files: "Files",
  views: "View",
  source: "Source",
  split: "Split",
  preview: "Preview",
  lockScroll: "Lock scroll",
  sourceEditor: "Markdown source",
  previewEditor: "Preview",
  tableCell: "Table cell",
  taskDone: "Done",
  image: (alt: string, path: string) => `${alt || "Image"} (${path})`,
  question: {
    text: (path: string) => `Save the changes in ${path}?`,
    save: "Save",
    discard: "Discard",
    cancel: "Cancel",
  },
  errors: {
    not_found: "The file or folder was not found.",
    no_access: "No access to this file or folder.",
    not_a_file: "This is not a file.",
    not_utf8: "This file is not UTF-8 text, so it can't be opened.",
    changed_on_disk:
      "Not saved: another program changed this file. To load its version, copy your text and click the file in the list again.",
    other: "Something went wrong.",
  } satisfies Record<CoreError["code"], string>,
};
