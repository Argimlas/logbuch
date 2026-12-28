import { Facet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { resolvePath } from "./paths";
import { strings } from "./strings";

/**
 * Turns the target of an image, as it is written in the file, into an address
 * for `<img>`. Rejects with a `code` from `strings.imageErrors`.
 */
export type LoadImage = (href: string) => Promise<string>;

export const imageLoader = Facet.define<LoadImage, LoadImage>({
  combine: (values) => values[0] ?? (() => Promise.reject({ code: "other" })),
});

/** The images of the open file. Each one is read once, until a file is opened again. */
export function createImages(read: (path: string) => Promise<ArrayBuffer>) {
  const urls = new Map<string, Promise<string>>();
  let file = "";

  async function readUrl(path: string) {
    const bytes = await read(path);
    // Browsers recognise all other formats by their content.
    const type = /\.svg$/i.test(path) ? "image/svg+xml" : "";
    return URL.createObjectURL(new Blob([bytes], { type }));
  }

  return {
    /** Forgets all images. From now on, targets are relative to the file `path`. */
    open(path: string) {
      for (const url of urls.values()) url.then(URL.revokeObjectURL, () => {});
      urls.clear();
      file = path;
    },

    async load(href: string): Promise<string> {
      // Remote images would let an untrusted file report that it was opened.
      const path = resolvePath(file, href);
      if (path == null) throw { code: "not_local" };
      let url = urls.get(path);
      if (!url) {
        url = readUrl(path);
        urls.set(path, url);
        // Not kept, so an image that was missing can still turn up.
        url.catch(() => urls.get(path) == url && urls.delete(path));
      }
      return url;
    },
  };
}

/** The image, or a box that says why there is none. */
export function imageDOM(view: EditorView, href: string, alt: string): HTMLElement {
  const box = document.createElement("span");
  const showError = (code: string) => {
    box.className = "cm-lp-image-missing";
    box.textContent = strings.image(alt, href, code);
    view.requestMeasure();
  };
  view.state.facet(imageLoader)(href).then(
    (url) => {
      const img = document.createElement("img");
      img.className = "cm-lp-image";
      img.alt = alt;
      img.draggable = false;
      // The line gets taller once the image is there, CodeMirror has to measure it again.
      img.addEventListener("load", () => view.requestMeasure());
      img.addEventListener("error", () => showError("broken"));
      img.src = url;
      box.append(img);
    },
    (error) => showError(error.code),
  );
  return box;
}
