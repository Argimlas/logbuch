import type { Text } from "@codemirror/state";
import type { CoreError, TextFile } from "./core";
import { createEditor } from "./editor";
import { askUnsaved } from "./question";
import { strings } from "./strings";
import { core, onClose } from "./tauri";
import { createTree } from "./tree";
import "./style.css";

interface OpenFile extends Omit<TextFile, "text"> {
  path: string;
  /** The text as it is on disk. */
  saved: Text;
}

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = element("app");
const openFolderButton = element<HTMLButtonElement>("open-folder");
const fileName = element("file-name");
const unsaved = element("unsaved");
const message = element("message");
const sidebar = element("sidebar");
const folderName = element("folder-name");
const hint = element("hint");
const editorPane = element("editor");

let folder: string | null = null;
let file: OpenFile | null = null;

const { view, load } = createEditor(editorPane, showUnsaved);
const tree = createTree(element("tree"), {
  list: core.listFolder,
  open: (path) => enqueue(() => openFile(path)),
  onError: showError,
});

const hasChanges = () => file != null && !view.state.doc.eq(file.saved);

// Everything that touches the open file runs one after the other. Otherwise a
// save could land in the middle of switching files.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T | void> {
  const result = queue.then(task).catch(showError);
  queue = result;
  return result;
}

/** Blocks typing meanwhile, because the text in the editor may be replaced. */
async function withoutInput<T>(task: () => Promise<T>): Promise<T> {
  app.inert = true;
  try {
    return await task();
  } finally {
    app.inert = false;
    if (file) view.focus();
  }
}

const openFolder = () =>
  withoutInput(async () => {
    if (!(await settleChanges())) return;
    const name = await core.openFolder();
    if (name == null) return;
    folder = name;
    file = null;
    showState();
    await tree.load();
  });

const openFile = (path: string) =>
  withoutInput(async () => {
    if (!(await settleChanges())) return;
    const { text, ...rest } = await core.readFile(path);
    load(text);
    file = { path, ...rest, saved: view.state.doc };
    showState();
  });

/** Returns false if the changes could not be saved. */
async function save(): Promise<boolean> {
  if (!file || !hasChanges()) return true;
  const doc = view.state.doc;
  const { path, lineEnding, version } = file;
  try {
    file.version = await core.writeFile(path, { text: doc.toString(), lineEnding, version });
  } catch (error) {
    showError(error);
    return false;
  }
  file.saved = doc;
  message.hidden = true;
  showUnsaved();
  return true;
}

/** Asks about unsaved changes. Returns true if the open file can be left. */
async function settleChanges(): Promise<boolean> {
  if (!file || !hasChanges()) return true;
  const answer = await askUnsaved(file.path);
  return answer == "save" ? save() : answer == "discard";
}

function showState() {
  message.hidden = true;
  sidebar.hidden = folder == null;
  folderName.textContent = folder;
  fileName.textContent = file?.path ?? "";
  hint.hidden = file != null;
  hint.textContent = folder == null ? strings.noFolder : strings.noFile;
  editorPane.hidden = file == null;
  tree.setCurrent(file?.path ?? null);
  showUnsaved();
}

function showUnsaved() {
  unsaved.textContent = hasChanges() ? strings.unsaved : "";
}

function showError(error: unknown) {
  console.error(error);
  const { code, detail } = error as Partial<CoreError>;
  const text = strings.errors[code ?? "other"];
  message.textContent = detail ? `${text} (${detail})` : text;
  message.hidden = false;
}

openFolderButton.textContent = strings.openFolder;
openFolderButton.addEventListener("click", () => enqueue(openFolder));
sidebar.ariaLabel = strings.files;

window.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() == "s") {
    event.preventDefault();
    enqueue(save);
  }
});

// The webview's own menu offers "Reload", which would throw away changes. The
// editor keeps it for copy and paste.
window.addEventListener("contextmenu", (event) => {
  if (!editorPane.contains(event.target as Node)) event.preventDefault();
});

onClose(async () => {
  // Already asking, e.g. on a second click on the close button.
  if (document.querySelector("dialog")) return false;
  return (await enqueue(() => withoutInput(settleChanges))) == true;
}).catch(showError);

showState();
