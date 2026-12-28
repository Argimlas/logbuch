import { Facet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Core, CoreError } from "./core";
import { parentFolders, resolvePath } from "./paths";
import { waitForRewrite } from "./rewrite";
import { strings } from "./strings";

/** An address for `<img>`, or a `code` from `strings.imageErrors` if there is none. */
export type Picture = { url: string } | { code: string };

/** One place in the preview where an image belongs. */
export interface Place {
  /** False once the place is no longer in the document. */
  isConnected: () => boolean;
  /** Resolves when the picture before this one is no longer on the screen. */
  show: (picture: Picture) => Promise<void>;
}

/** Shows an image in `place`, and again whenever it changes. `href` is its target as written in the file. */
export type LoadImage = (href: string, place: Place) => void;

export const imageLoader = Facet.define<LoadImage, LoadImage>({
  combine: (values) => values[0] ?? ((_, place) => place.show({ code: "other" })),
});

interface Options extends Pick<Core, "imageVersion" | "readImage"> {
  canShow: (url: string) => Promise<boolean>;
  /** The first image from one of these folders is shown. */
  onNewFolders: (folders: string[]) => void;
}

interface Image {
  /** Null while the image can't be read. */
  version: string | null;
  /** Null while it is read for the first time. */
  picture: Picture | null;
  places: Set<Place>;
  /** Reading and checking run one after the other. */
  queue: Promise<void>;
}

/** The images of the open file. Each one is only read again after it changed. */
export function createImages({ imageVersion, readImage, canShow, onNewFolders }: Options) {
  const images = new Map<string, Image>();
  const folders = new Set<string>();
  let file = "";

  const free = (picture: Picture | null) => {
    if (picture && "url" in picture) URL.revokeObjectURL(picture.url);
  };

  async function read(path: string): Promise<{ version: string | null; picture: Picture }> {
    try {
      // Before reading: if the image changes meanwhile, the next check notices.
      const version = await imageVersion(path);
      const bytes = await readImage(path);
      // Browsers recognise all other formats by their content.
      const type = /\.svg$/i.test(path) ? "image/svg+xml" : "";
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      if (await canShow(url)) return { version, picture: { url } };
      URL.revokeObjectURL(url);
      return { version, picture: { code: "broken" } };
    } catch (error) {
      return { version: null, picture: { code: (error as CoreError).code } };
    }
  }

  async function replace(path: string, image: Image, { version, picture }: Awaited<ReturnType<typeof read>>) {
    // Another file was opened meanwhile.
    if (images.get(path) != image) return free(picture);
    const old = image.picture;
    image.version = version;
    image.picture = picture;
    await Promise.all([...image.places].map((place) => place.show(picture)));
    free(old);
  }

  const hasError = ({ picture }: Image, code: string) => picture != null && "code" in picture && picture.code == code;

  async function isUnchanged(path: string, image: Image) {
    try {
      return (await imageVersion(path)) == image.version;
    } catch (error) {
      return hasError(image, (error as CoreError).code);
    }
  }

  async function checkImage(path: string, image: Image) {
    for (const place of image.places) if (!place.isConnected()) image.places.delete(place);
    if ((await isUnchanged(path, image)) || images.get(path) != image) return;
    if (!image.places.size) {
      // Read when it is shown again.
      images.delete(path);
      free(image.picture);
      return;
    }
    let now = await read(path);
    if ("code" in now.picture && !hasError(image, now.picture.code)) {
      await waitForRewrite();
      now = await read(path);
    }
    await replace(path, image, now);
  }

  return {
    /** Forgets all images. From now on, targets are relative to the file `path`. */
    open(path: string) {
      for (const { picture } of images.values()) free(picture);
      images.clear();
      folders.clear();
      file = path;
    },

    load(href: string, place: Place) {
      // Remote images would let an untrusted file report that it was opened.
      const path = resolvePath(file, href);
      if (path == null) return void place.show({ code: "not_local" });
      let image = images.get(path);
      if (!image) {
        const added: Image = { version: null, picture: null, places: new Set(), queue: Promise.resolve() };
        images.set(path, added);
        added.queue = read(path).then((result) => replace(path, added, result));
        image = added;
        const newFolders = parentFolders(path).filter((folder) => !folders.has(folder));
        for (const folder of newFolders) folders.add(folder);
        if (newFolders.length) onNewFolders(newFolders);
      }
      image.places.add(place);
      if (image.picture) place.show(image.picture);
    },

    /** The folders of all images shown since the file was opened, and those above them. */
    folders: () => [...folders],

    /** Reads the images again that changed in these folders or below. */
    async check(changed: string[]) {
      const affected = [...images].filter(([path]) => parentFolders(path).some((folder) => changed.includes(folder)));
      await Promise.all(
        affected.map(([path, image]) => (image.queue = image.queue.then(() => checkImage(path, image)))),
      );
    },
  };
}

/** Null if the browser can't display it. */
const loadedImage = (url: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = document.createElement("img");
    // Else a big image may be blank for a moment when it replaces another one.
    img.decoding = "sync";
    img.addEventListener("load", () => resolve(img));
    img.addEventListener("error", () => resolve(null));
    img.src = url;
  });

export const canShow = async (url: string) => (await loadedImage(url)) != null;

/** The image, or a box that says why there is none. */
export function imageDOM(view: EditorView, href: string, alt: string): HTMLElement {
  const box = document.createElement("span");
  let latest: Picture;
  const showError = (code: string) => {
    box.className = "cm-lp-image-missing";
    box.textContent = strings.image(alt, href, code);
  };
  view.state.facet(imageLoader)(href, {
    isConnected: () => box.isConnected,
    async show(picture) {
      latest = picture;
      if ("code" in picture) showError(picture.code);
      else {
        const img = await loadedImage(picture.url);
        if (latest != picture) return;
        if (img) {
          img.className = "cm-lp-image";
          img.alt = alt;
          img.draggable = false;
          box.className = "";
          box.replaceChildren(img);
        } else showError("broken");
      }
      // The line may have another height now.
      view.requestMeasure();
    },
  });
  return box;
}
