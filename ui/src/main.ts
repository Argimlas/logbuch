import { Text } from "@codemirror/state";
import type { CoreError, TextFile } from "./core";
import { createImages } from "./images";
import { parentFolders, resolveLink, webUrl } from "./paths";
import { askUnsaved } from "./question";
import { strings } from "./strings";
import { core, onClose, openUrl } from "./tauri";
import { createTree } from "./tree";
import { createViews, type Mode } from "./views";
import "./style.css";

interface OpenFile extends Omit<TextFile, "text" | "version"> {
  path: string;
  /** Null if the file is gone. */
  version: string | null;
  /** The text as it was last on disk. */
  saved: Text;
  /** What another program wrote while there were unsaved changes. */
  other: TextFile | null;
}

/** Some programs empty or delete a file before they write it again. */
const REWRITE_TIME = 500;
const HINT_TIME = 4000;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = element("app");
const openFolderButton = element<HTMLButtonElement>("open-folder");
const fileName = element("file-name");
const unsaved = element("unsaved");
const message = element("message");
const disk = element("disk");
const diskText = element("disk-text");
const loadOtherButton = element("load-other");
const sidebar = element("sidebar");
const folderName = element("folder-name");
const hint = element("hint");
const viewControls = element("view-controls");
const modes = element("modes");
const modeButtons = [...modes.querySelectorAll<HTMLButtonElement>("button")];
const lockScroll = element("lock-scroll");
const lockScrollBox = lockScroll.querySelector("input")!;
const panes = element("panes");

let folder: string | null = null;
let file: OpenFile | null = null;

const images = createImages(core.readImage);
const views = createViews({
  source: element("source"),
  preview: element("preview"),
  onChange() {
    if (hasChanges()) return endHint();
    showUnsaved();
    // Undoing everything leaves nothing that speaks against the other version.
    if (file?.other) enqueue(checkFile);
  },
  openLink: (href) => enqueue(() => openLink(href)),
  loadImage: images.load,
  scrollLocked: () => lockScrollBox.checked,
});
const tree = createTree(element("tree"), {
  list: core.listFolder,
  open: (path) => enqueue(() => openFile(path)),
  onFold: watch,
  onError: showError,
});

const hasChanges = () => file != null && (file.version == null || !views.text().eq(file.saved));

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
    if (file) views.focus();
  }
}

const openFolder = () =>
  withoutInput(async () => {
    if (!(await settleChanges())) return;
    const name = await core.openFolder();
    if (name == null) return;
    folder = name;
    file = null;
    watchFailed = false;
    showState();
    await tree.load();
  });

const openFile = (path: string) =>
  withoutInput(async () => {
    if (!(await settleChanges())) return;
    const { text, ...rest } = await core.readFile(path);
    images.open(path);
    views.load(text);
    file = { path, ...rest, saved: views.text(), other: null };
    showState();
    // The file may have changed before it was watched.
    await watch();
    await checkFile();
  });

let watchFailed = false;
let watching: Promise<void> = Promise.resolve();
/** Watches what is on the screen: the unfolded folders and those the open file is in. */
function watch(): Promise<void> {
  // One after the other, else an older list could win.
  watching = watching.then(async () => {
    try {
      await core.watchFolders([...new Set([...tree.unfolded(), ...openFileFolders()])]);
    } catch (error) {
      if (!watchFailed) showError(error);
      watchFailed = true;
    }
  });
  return watching;
}

const openFileFolders = () => (file ? parentFolders(file.path) : []);

const changedFolders = new Set<string>();
/** Shows what changed in these folders. */
function lookAt(folders: string[]) {
  const isWaiting = changedFolders.size > 0;
  for (const path of folders) changedFolders.add(path);
  if (isWaiting || !changedFolders.size) return;
  enqueue(async () => {
    const paths = [...changedFolders];
    changedFolders.clear();
    await watch();
    await tree.refresh(paths);
    if (openFileFolders().some((path) => paths.includes(path))) await checkFile();
  });
}

/** Reads the open file, or returns null if it is gone. */
async function readOpenFile({ path, version, saved }: OpenFile): Promise<TextFile | null> {
  const read = async () => {
    try {
      return await core.readFile(path);
    } catch (error) {
      const { code } = error as CoreError;
      if (code == "not_found" || code == "not_a_file") return null;
      throw error;
    }
  };
  const first = await read().catch(() => null);
  if (first?.text || version == null || !saved.length) return first ?? read();
  await new Promise((resolve) => setTimeout(resolve, REWRITE_TIME));
  return read();
}

let checkFailed = false;
/** Compares the open file with the disk and loads what another program wrote. */
async function checkFile() {
  if (!file) return;
  let onDisk: TextFile | null;
  try {
    onDisk = await readOpenFile(file);
  } catch (error) {
    checkFailed = true;
    throw error;
  }
  if (checkFailed) message.hidden = true;
  checkFailed = false;

  file.other = null;
  if (!onDisk) file.version = null;
  else if (onDisk.version != file.version) {
    const theirs = Text.of(onDisk.text.split("\n"));
    const mine = views.text();
    // Nothing to load if both made the same change, or if only the line
    // endings changed or a deleted file came back.
    if (theirs.eq(mine) || theirs.eq(file.saved)) {
      file.version = onDisk.version;
      file.lineEnding = onDisk.lineEnding;
      file.saved = theirs;
    } else if (mine.eq(file.saved)) load(file, onDisk);
    else file.other = onDisk;
  }
  showDisk();
  showUnsaved();
}

/** Replaces the text. Undo brings the old one back, as an unsaved change. */
function load(open: OpenFile, { text, lineEnding, version }: TextFile) {
  open.version = version;
  open.lineEnding = lineEnding;
  open.saved = Text.of(text.split("\n"));
  open.other = null;
  views.update(text);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(endHint, HINT_TIME);
}

async function loadOther() {
  if (!file?.other) return;
  load(file, file.other);
  showDisk();
  showUnsaved();
  views.focus();
}

async function openLink(href: string) {
  const url = webUrl(href);
  if (url) return openUrl(url);
  const path = file && resolveLink(file.path, href);
  if (path && path != file?.path) await openFile(path);
}

/** Returns false if the changes could not be saved. */
async function save(): Promise<boolean> {
  if (!file || !hasChanges()) return true;
  let doc: Text;
  try {
    await checkFile();
    if (!hasChanges()) return true;
    if (file.other) return false;
    doc = views.text();
    const { path, lineEnding, version } = file;
    file.version = await core.writeFile(path, { text: doc.toString(), lineEnding, version });
  } catch (error) {
    showError(error);
    return false;
  }
  file.saved = doc;
  message.hidden = true;
  showDisk();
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
  panes.hidden = file == null;
  viewControls.hidden = file == null;
  tree.setCurrent(file?.path ?? null);
  showDisk();
  endHint();
}

/** Says so when the file on disk is not the one in the editor. */
function showDisk() {
  const isMissing = file != null && file.version == null;
  disk.hidden = !isMissing && !file?.other;
  diskText.textContent = isMissing ? strings.disk.missing : file?.other ? strings.disk.changed : "";
  loadOtherButton.hidden = !file?.other;
}

function setMode(mode: Mode) {
  panes.dataset.mode = mode;
  lockScroll.hidden = mode != "split";
  for (const button of modeButtons) button.ariaPressed = String(button.dataset.mode == mode);
  views.setMode(mode);
}

/** Set while the hint is shown that the file was loaded again. */
let hintTimer: ReturnType<typeof setTimeout> | undefined;

function endHint() {
  clearTimeout(hintTimer);
  hintTimer = undefined;
  showUnsaved();
}

function showUnsaved() {
  unsaved.textContent = hasChanges() ? strings.unsaved : hintTimer ? strings.reloaded : "";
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
loadOtherButton.textContent = strings.disk.loadOther;
loadOtherButton.addEventListener("click", () => enqueue(loadOther));
sidebar.ariaLabel = strings.files;
modes.ariaLabel = strings.views;
lockScroll.querySelector("span")!.textContent = strings.lockScroll;
lockScrollBox.addEventListener("change", views.syncScroll);
for (const button of modeButtons) {
  const mode = button.dataset.mode as Mode;
  button.textContent = strings[mode];
  button.addEventListener("click", () => setMode(mode));
}

window.addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key == "s") {
    event.preventDefault();
    enqueue(save);
  } else if (key == "e") {
    event.preventDefault();
    if (file && !app.inert) setMode(views.otherMode());
  }
});

// The webview's own menu offers "Reload", which would throw away changes. The
// editor keeps it for copy and paste.
window.addEventListener("contextmenu", (event) => {
  if (!panes.contains(event.target as Node)) event.preventDefault();
});

core.onFoldersChanged(lookAt).catch(showError);
// Not every change is reported, e.g. on network drives.
window.addEventListener("focus", () => lookAt([...tree.unfolded(), ...openFileFolders()]));

onClose(async () => {
  // Already asking, e.g. on a second click on the close button.
  if (document.querySelector("dialog")) return false;
  return (await enqueue(() => withoutInput(settleChanges))) == true;
}).catch(showError);

setMode("preview");
showState();
