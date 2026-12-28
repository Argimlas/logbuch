import type { Entry } from "./core";
import { conflictOriginal, isMarkdown } from "./paths";
import { strings } from "./strings";

interface Options {
  list: (path: string) => Promise<Entry[]>;
  open: (path: string) => void;
  /** A folder was unfolded or folded. Runs before an unfolded one is read. */
  onFold: () => Promise<void>;
  onError: (error: unknown) => void;
}

/** Folders are read when they are unfolded, so big ones cost nothing until then. */
export function createTree(parent: HTMLElement, { list, open, onFold, onError }: Options) {
  let current: string | null = null;
  /** The element of each unfolded folder that holds its entries. */
  const unfolded = new Map<string, HTMLElement>();

  async function fill(path: string) {
    const container = unfolded.get(path);
    if (!container) return;
    try {
      const entries = await list(path);
      // Folded or read again in the meantime.
      if (unfolded.get(path) == container) show(container, path, entries);
    } catch (error) {
      // A folder that is gone disappears when the one above it is read.
      if (container.hasChildNodes() && (error as { code?: string }).code == "not_found") return;
      onError(error);
    }
  }

  /** Entries that are still there keep their elements, so they stay unfolded and focused. */
  function show(container: HTMLElement, path: string, entries: Entry[]) {
    const items = container.querySelector<HTMLElement>(":scope > ul") ?? document.createElement("ul");
    const old = new Map([...items.children].map((li) => [(li as HTMLElement).dataset.key, li]));
    const now = entries.map((entry) => {
      const key = `${entry.kind}/${entry.name}`;
      const li = old.get(key) ?? item(entry, path ? `${path}/${entry.name}` : entry.name, key);
      old.delete(key);
      return li;
    });
    for (const li of old.values()) {
      li.remove();
      li.querySelectorAll<HTMLElement>("[data-folder]").forEach((folder) => unfolded.delete(folder.dataset.folder!));
    }
    if (!entries.length) now.push(note(strings.emptyFolder));
    // Only what is new or moved: an element that is inserted again loses the focus.
    now.forEach((li, i) => {
      if (items.children[i] != li) items.insertBefore(li, items.children[i] ?? null);
    });
    if (!items.parentElement) container.replaceChildren(items);
  }

  function item(entry: Entry, path: string, key: string) {
    const li = document.createElement("li");
    li.dataset.key = key;
    li.append(entry.kind == "folder" ? folder(entry, path) : file(entry, path));
    return li;
  }

  function folder(entry: Entry, path: string) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const children = document.createElement("div");
    summary.textContent = entry.name;
    summary.title = entry.name;
    children.dataset.folder = path;
    details.append(summary, children);
    details.addEventListener("toggle", async () => {
      if (details.open) unfolded.set(path, children);
      else {
        for (const inner of unfolded.keys()) if (inner == path || inner.startsWith(`${path}/`)) unfolded.delete(inner);
        children.replaceChildren();
      }
      await onFold();
      await fill(path);
    });
    return details;
  }

  function file(entry: Entry, path: string) {
    const button = document.createElement("button");
    const name = document.createElement("span");
    button.type = "button";
    name.textContent = entry.name;
    button.append(name);
    button.disabled = entry.kind != "file" || !isMarkdown(entry.name);
    button.title = button.disabled ? strings.notOpenable : entry.name;
    if (conflictOriginal(entry.name)) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = strings.conflictTag;
      button.append(tag);
      button.title = strings.conflictCopy(entry.name);
    }
    button.dataset.path = path;
    mark(button);
    button.addEventListener("click", () => open(path));
    return button;
  }

  function note(text: string) {
    const li = document.createElement("li");
    li.className = "note";
    li.textContent = text;
    return li;
  }

  function mark(button: HTMLButtonElement) {
    if (button.dataset.path == current) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }

  return {
    /** Shows a newly opened folder. */
    async load() {
      unfolded.clear();
      parent.replaceChildren();
      unfolded.set("", parent);
      await onFold();
      await fill("");
    },
    /** Reads these folders again, as far as they are unfolded. */
    refresh: (paths: string[]) => Promise.all(paths.map(fill)),
    unfolded: () => [...unfolded.keys()],
    setCurrent(path: string | null) {
      current = path;
      parent.querySelectorAll<HTMLButtonElement>("button[data-path]").forEach(mark);
    },
  };
}
