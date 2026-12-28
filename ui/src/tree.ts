import type { Entry } from "./core";
import { strings } from "./strings";

interface Options {
  list: (path: string) => Promise<Entry[]>;
  open: (path: string) => void;
  onError: (error: unknown) => void;
}

const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);

/** Folders are read when they are unfolded, so big ones cost nothing until then. */
export function createTree(parent: HTMLElement, { list, open, onError }: Options) {
  let current: string | null = null;

  async function fill(container: HTMLElement, path: string) {
    try {
      const entries = await list(path);
      const items = document.createElement("ul");
      items.append(...entries.map((entry) => item(entry, path ? `${path}/${entry.name}` : entry.name)));
      if (!entries.length) items.append(note(strings.emptyFolder));
      container.replaceChildren(items);
    } catch (error) {
      container.replaceChildren();
      onError(error);
    }
  }

  function item(entry: Entry, path: string) {
    const li = document.createElement("li");
    li.append(entry.kind == "folder" ? folder(entry, path) : file(entry, path));
    return li;
  }

  function folder(entry: Entry, path: string) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const children = document.createElement("div");
    summary.textContent = entry.name;
    summary.title = entry.name;
    details.append(summary, children);
    details.addEventListener("toggle", () => {
      if (details.open) fill(children, path);
      else children.replaceChildren();
    });
    return details;
  }

  function file(entry: Entry, path: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = entry.name;
    button.disabled = entry.kind != "file" || !isMarkdown(entry.name);
    button.title = button.disabled ? strings.notOpenable : entry.name;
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
    load: () => fill(parent, ""),
    setCurrent(path: string | null) {
      current = path;
      parent.querySelectorAll<HTMLButtonElement>("button[data-path]").forEach(mark);
    },
  };
}
