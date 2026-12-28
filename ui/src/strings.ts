// All texts of the UI.

import type { CoreError } from "./core";

const imageErrors: Record<string, string> = {
  not_local: "only local images are shown",
  not_found: "not found",
  no_access: "no access, or outside the open folder",
  not_a_file: "not a file",
  unsupported_image: "not a supported image format",
  too_large: "larger than 20 MB",
  broken: "can't be displayed",
  other: "can't be loaded",
};

const shorten = (text: string) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

export const strings = {
  openFolder: "Open folder",
  noFolder: "Open a folder to start.",
  noFile: "Pick a Markdown file from the list.",
  emptyFolder: "Empty",
  notOpenable: "Only Markdown files can be opened",
  unsaved: "Unsaved",
  reloaded: "Reloaded",
  conflictTag: "Conflict",
  conflictCopy: (name: string) =>
    `${name}\nThe file was changed in two places at once. This is the version that lost.`,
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
  image: (alt: string, href: string, error: string) =>
    `${alt || "Image"} (${href && `${shorten(href)}: `}${imageErrors[error] ?? imageErrors.other})`,
  question: {
    unsaved: (path: string) => `Save the changes in ${path}?`,
    unsavedAnswers: { save: "Save", discard: "Discard", cancel: "Cancel" },
    deleteCopy: (path: string) => `The result is saved. Delete the conflict copy ${path}? This can't be undone.`,
    deleteAnswers: { keep: "Keep", delete: "Delete" },
  },
  disk: {
    changed: "Another program changed this file too, so your text is not saved.",
    compare: "Compare",
    copies: (count: number) =>
      count == 1
        ? "This file was changed in two places at once, so there is a conflict copy of it."
        : `This file was changed in several places at once, so there are ${count} conflict copies of it. The oldest comes first.`,
    copyOf: (path: string) => `This is a conflict copy of ${path}.`,
    copyOfMissing: (path: string) => `This is a conflict copy of ${path}, which is no longer there.`,
    missing: "This file was deleted or renamed. Your text is still here, Ctrl+S creates the file again.",
  },
  compare: {
    label: "Comparison",
    versions: { mine: "Mine", theirs: "Theirs", allMine: "All mine", allTheirs: "All theirs" },
    copyVersions: {
      mine: "This file",
      theirs: "Conflict copy",
      allMine: "All from this file",
      allTheirs: "All from the copy",
    },
    both: "Both",
    cancel: "Cancel",
    save: "Save",
    left: (path: string, places: number) =>
      `${path}: ${places == 0 ? "nothing left to decide" : places == 1 ? "1 place left" : `${places} places left`}`,
    again: "Something changed on disk, so the comparison starts over.",
    ended: "The file changed again, so there is nothing left to compare. Your text is still here.",
    copyGone: "The conflict copy is gone, so the comparison was closed. Your text is unchanged.",
    notDeleted: "Not deleted: the conflict copy changed after you compared it.",
    author: {
      mine: "Only changed by you.",
      theirs: "Only changed by the other program.",
      both: "Changed on both sides.",
    },
    empty: (side: string) => `${side}: no text here.`,
    unchanged: "$ unchanged lines",
  },
  errors: {
    not_found: "The file or folder was not found.",
    no_access: "No access to this file or folder.",
    not_a_file: "This is not a file.",
    not_utf8: "This file is not UTF-8 text, so it can't be opened.",
    unsupported_image: "This image format is not supported.",
    too_large: "This file is too large.",
    changed_on_disk: "Not saved: another program just changed this file.",
    not_watched: "Changes by other programs are only noticed when you come back to this window.",
    other: "Something went wrong.",
  } satisfies Record<CoreError["code"], string>,
};
