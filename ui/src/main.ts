import { Text } from "@codemirror/state";
import { createCompare } from "./compare";
import type { CoreError, TextFile } from "./core";
import { canShow, createImages } from "./images";
import { conflictOriginal, parentFolders, resolveLink, webUrl } from "./paths";
import { ask } from "./question";
import { waitForRewrite } from "./rewrite";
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
  /** Null if the open file neither is nor has a conflict copy. */
  conflict: Conflict | null;
}

/** A file and the copies of it that a file sync put aside. */
interface Conflict {
  original: string;
  isOriginalMissing: boolean;
  /** The oldest first. Only the open one if that is a copy itself. */
  copies: string[];
}

/** The two versions the comparison on the screen started with. */
interface Comparison {
  mine: Text;
  theirs: Text;
  /** The conflict copy that "theirs" is from, or null if it is the open file on disk. */
  copy: { path: string; version: string } | null;
}

const HINT_TIME = 4000;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = element("app");
const openFolderButton = element<HTMLButtonElement>("open-folder");
const header = document.querySelector("header")!;
const fileName = element("file-name");
const unsaved = element("unsaved");
const message = element("message");
const disk = element("disk");
const diskText = element("disk-text");
const compareButton = element("start-compare");
const compareBar = element("compare-bar");
const compareText = element("compare-text");
const allMineButton = element<HTMLButtonElement>("all-mine");
const allTheirsButton = element<HTMLButtonElement>("all-theirs");
const cancelCompareButton = element("cancel-compare");
const saveCompareButton = element<HTMLButtonElement>("save-compare");
const comparePane = element("compare");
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
let comparison: Comparison | null = null;

const images = createImages({
  imageVersion: core.imageVersion,
  readImage: core.readImage,
  canShow,
  // They may have changed before they were watched.
  onNewFolders: (folders) => watch().then(() => images.check(folders)).catch(showError),
});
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
const compare = createCompare(comparePane, () => showPlacesLeft());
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
    focus();
  }
}

function focus() {
  if (comparison) compare.focus();
  else if (file) views.focus();
}

const openFolder = () =>
  withoutInput(async () => {
    if (!(await settleChanges())) return;
    const name = await core.openFolder();
    if (name == null) return;
    folder = name;
    file = null;
    comparison = null;
    watchFailed = false;
    showState();
    await tree.load();
  });

const openFile = (path: string) =>
  withoutInput(async () => {
    if (!(await settleChanges())) return;
    const { text, ...rest } = await core.readFile(path);
    comparison = null;
    images.open(path);
    views.load(text);
    file = { path, ...rest, saved: views.text(), other: null, conflict: null };
    showState();
    // The file may have changed before it was watched.
    await watch();
    await checkFile();
  });

let watchFailed = false;
let watching: Promise<void> = Promise.resolve();
/** Watches what is on the screen: the unfolded folders and those the open file and its images are in. */
function watch(): Promise<void> {
  // One after the other, else an older list could win.
  watching = watching.then(async () => {
    try {
      await core.watchFolders(shownFolders());
    } catch (error) {
      if (!watchFailed) showError(error);
      watchFailed = true;
    }
  });
  return watching;
}

const openFileFolders = () => (file ? parentFolders(file.path) : []);
const shownFolders = () => [
  ...new Set([...tree.unfolded(), ...openFileFolders(), ...(file ? images.folders() : [])]),
];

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
    // Not awaited: reading a big image must not hold up saving.
    if (file) images.check(paths).catch(showError);
    await tree.refresh(paths);
    if (openFileFolders().some((path) => paths.includes(path))) await checkFile();
  });
}

/** Reads a file that was there before, or returns null if it is gone. */
async function readAgain(path: string, hadText: boolean): Promise<TextFile | null> {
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
  if (first?.text || !hadText) return first ?? read();
  await waitForRewrite();
  return read();
}

async function findConflict(path: string): Promise<Conflict | null> {
  const folder = parentFolders(path).at(-1)!;
  let files: string[];
  try {
    const entries = await core.listFolder(folder);
    files = entries.filter(({ kind }) => kind == "file").map(({ name }) => (folder ? `${folder}/${name}` : name));
  } catch (error) {
    // Only the notice is missing then. What is wrong with the folder shows elsewhere.
    console.error(error);
    return null;
  }
  const original = conflictOriginal(path);
  if (original) return { original, isOriginalMissing: !files.includes(original), copies: [path] };
  const copies = files.filter((file) => conflictOriginal(file) == path);
  return copies.length ? { original: path, isOriginalMissing: false, copies } : null;
}

let checkFailed = false;
/** Compares the open file with the disk and loads what another program wrote. */
async function checkFile() {
  if (!file) return;
  let onDisk: TextFile | null;
  try {
    onDisk = await readAgain(file.path, file.version != null && file.saved.length > 0);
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
  file.conflict = await findConflict(file.path);
  await checkComparison();
  showDisk();
  showUnsaved();
}

/** Replaces the text. Undo brings the old one back, as an unsaved change. */
function load(open: OpenFile, onDisk: TextFile) {
  accept(open, onDisk);
  views.update(onDisk.text);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(endHint, HINT_TIME);
}

/** From now on, saving replaces this version. */
function accept(open: OpenFile, { text, lineEnding, version }: TextFile) {
  open.version = version;
  open.lineEnding = lineEnding;
  open.saved = Text.of(text.split("\n"));
  open.other = null;
}

/** Shows the differences to the other version. Nothing changes until they are saved. */
async function startComparison() {
  if (!file || comparison) return;
  const { other, conflict, path } = file;
  if (other) openComparison(file, other, null);
  else if (conflict) {
    const { original, copies } = conflict;
    // The result goes into the original.
    if (path != original) await openFile(original);
    if (file.path != original || file.other) return;
    openComparison(file, await core.readFile(copies[0]), copies[0]);
  }
  showState();
  focus();
}

function openComparison({ saved }: OpenFile, { text, version }: TextFile, copy: string | null) {
  const names = copy == null ? strings.compare.versions : strings.compare.copyVersions;
  comparison = {
    mine: views.text(),
    theirs: Text.of(text.split("\n")),
    copy: copy == null ? null : { path: copy, version },
  };
  compare.open({ ...comparison, before: copy == null ? saved : null, names });
  allMineButton.textContent = names.allMine;
  allTheirsButton.textContent = names.allTheirs;
  showPlacesLeft();
}

/** Starts over or ends the comparison if its versions are no longer the current ones. */
async function checkComparison() {
  if (!file || !comparison) return;
  const { mine, theirs, copy } = comparison;
  // If the open file is gone or has another version too, that comes first and
  // has a notice of its own.
  const canCompareCopy = file.version != null && !file.other;
  const other = !copy ? file.other : canCompareCopy ? await readAgain(copy.path, theirs.length > 0) : null;
  if (!other) {
    endComparison();
    if (canCompareCopy) showMessage(copy ? strings.compare.copyGone : strings.compare.ended);
    return;
  }
  if (mine.eq(views.text()) && theirs.eq(Text.of(other.text.split("\n")))) {
    if (copy) copy.version = other.version;
    return;
  }
  openComparison(file, other, copy && copy.path);
  compareText.textContent = `${strings.compare.again} ${compareText.textContent}`;
}

function endComparison() {
  if (!comparison) return;
  comparison = null;
  compare.close();
  showState();
  focus();
}

/** Puts the result into the editor, as one undo step, and saves it. */
async function saveComparison() {
  const started = comparison;
  if (!started || compare.placesLeft()) return;
  await checkFile();
  // Another version turned up, or a decision was taken back meanwhile.
  if (!file || comparison != started || compare.placesLeft()) return;
  const result = compare.result().toString();
  if (file.other) accept(file, file.other);
  views.update(result);
  endComparison();
  if ((await save()) && started.copy) await offerDelete(started.copy);
}

/** Only deletes the version that was compared. */
async function offerDelete({ path, version }: { path: string; version: string }) {
  if ((await ask(strings.question.deleteCopy(path), strings.question.deleteAnswers)) != "delete") return;
  try {
    await core.deleteFile(path, version);
  } catch (error) {
    const { code } = error as CoreError;
    if (code == "changed_on_disk") showMessage(strings.compare.notDeleted);
    else if (code != "not_found") throw error;
  }
  lookAt(parentFolders(path));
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
  const answer = await ask(strings.question.unsaved(file.path), strings.question.unsavedAnswers);
  return answer == "save" ? save() : answer == "discard";
}

function showState() {
  message.hidden = true;
  app.classList.toggle("comparing", comparison != null);
  // Only "Cancel" and "Save" lead out of the comparison, so no decision gets lost.
  for (const part of [header, sidebar, panes]) part.inert = comparison != null;
  comparePane.hidden = comparison == null;
  compareBar.hidden = comparison == null;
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

function showDisk() {
  const notice = diskNotice();
  disk.hidden = comparison != null || !notice;
  diskText.textContent = notice?.text ?? "";
  compareButton.hidden = !notice?.canCompare;
}

/** What there is to say about the open file on disk, the most important first. */
function diskNotice(): { text: string; canCompare: boolean } | null {
  if (!file) return null;
  if (file.other) return { text: strings.disk.changed, canCompare: true };
  if (file.version == null) return { text: strings.disk.missing, canCompare: false };
  if (!file.conflict) return null;
  const { original, isOriginalMissing, copies } = file.conflict;
  if (file.path == original) return { text: strings.disk.copies(copies.length), canCompare: true };
  if (isOriginalMissing) return { text: strings.disk.copyOfMissing(original), canCompare: false };
  return { text: strings.disk.copyOf(original), canCompare: true };
}

function showPlacesLeft() {
  const places = compare.placesLeft();
  compareText.textContent = strings.compare.left(file?.path ?? "", places);
  saveCompareButton.disabled = places > 0;
  for (const button of [allMineButton, allTheirsButton]) button.disabled = places == 0;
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
  showMessage(detail ? `${text} (${detail})` : text);
}

function showMessage(text: string) {
  message.textContent = text;
  message.hidden = false;
}

openFolderButton.textContent = strings.openFolder;
openFolderButton.addEventListener("click", () => enqueue(openFolder));
compareButton.textContent = strings.disk.compare;
compareButton.addEventListener("click", () => enqueue(startComparison));
allMineButton.addEventListener("click", () => compare.decideAll("mine"));
allTheirsButton.addEventListener("click", () => compare.decideAll("theirs"));
cancelCompareButton.textContent = strings.compare.cancel;
cancelCompareButton.addEventListener("click", () => enqueue(async () => endComparison()));
saveCompareButton.textContent = strings.compare.save;
saveCompareButton.addEventListener("click", () => enqueue(saveComparison));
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
  if (event.key == "Escape" && !document.querySelector("dialog")) enqueue(async () => endComparison());
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key == "s") {
    event.preventDefault();
    enqueue<unknown>(comparison ? saveComparison : save);
  } else if (key == "e") {
    event.preventDefault();
    if (file && !comparison && !app.inert) setMode(views.otherMode());
  }
});

// The webview's own menu offers "Reload", which would throw away changes. The
// editor keeps it for copy and paste.
window.addEventListener("contextmenu", (event) => {
  if (!panes.contains(event.target as Node) && !comparePane.contains(event.target as Node)) event.preventDefault();
});

core.onFoldersChanged(lookAt).catch(showError);
// Not every change is reported, e.g. on network drives.
window.addEventListener("focus", () => lookAt(shownFolders()));

onClose(async () => {
  // Already asking, e.g. on a second click on the close button.
  if (document.querySelector("dialog")) return false;
  return (await enqueue(() => withoutInput(settleChanges))) == true;
}).catch(showError);

setMode("preview");
showState();
