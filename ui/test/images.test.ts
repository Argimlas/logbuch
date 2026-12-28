import { beforeEach, expect, mock, spyOn, test } from "bun:test";
import { createImages, type Picture } from "../src/images";

const revoke = spyOn(URL, "revokeObjectURL");
beforeEach(() => void revoke.mockClear());
const freed = () => revoke.mock.calls.map(([url]) => url);

/** Images on a disk that only exists here. An empty one can't be displayed. */
function setup() {
  const disk = new Map<string, { version: string; content: string }>();
  const reads: string[] = [];
  const onNewFolders = mock((_: string[]) => {});
  const contents = new Map<string, string>();
  const create = spyOn(URL, "createObjectURL");
  let versions = 0;

  const find = (path: string) => {
    const image = disk.get(path);
    if (!image) throw { code: "not_found" };
    return image;
  };
  const images = createImages({
    imageVersion: async (path) => find(path).version,
    async readImage(path) {
      reads.push(path);
      return new TextEncoder().encode(find(path).content).buffer as ArrayBuffer;
    },
    async canShow(url) {
      const blob = create.mock.calls[create.mock.results.findIndex(({ value }) => value == url)][0] as Blob;
      contents.set(url, await blob.text());
      return blob.size > 0;
    },
    onNewFolders,
  });
  images.open("notes/note.md");

  return {
    images,
    reads,
    onNewFolders,
    write: (path: string, content: string) => disk.set(path, { version: String(versions++), content }),
    remove: (path: string) => disk.delete(path),
    /** A place, and everything it showed so far: contents or error codes. */
    place(href: string) {
      const shown: string[] = [];
      const place = {
        shown,
        url: "",
        isConnected: true,
      };
      images.load(href, {
        isConnected: () => place.isConnected,
        async show(picture: Picture) {
          // What is on the screen must not be freed before the next one is there.
          expect(freed()).not.toContain(place.url);
          place.url = "url" in picture ? picture.url : "";
          shown.push("url" in picture ? contents.get(picture.url)! : picture.code);
        },
      });
      return place;
    },
  };
}

/** Lets everything run that doesn't wait for a timer. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("images are relative to the file and read once", async () => {
  const { place, write, reads } = setup();
  write("img/a b.png", "a");
  const first = place("../img/a%20b.png");
  const second = place("../img/a b.png");
  await settle();
  expect(place("../img/a b.png").shown).toEqual(["a"]);
  expect(first.shown).toEqual(["a"]);
  expect(second.url).toBe(first.url);
  expect(reads).toEqual(["img/a b.png"]);
});

test("remote images are never read", async () => {
  const { place, reads, onNewFolders } = setup();
  for (const href of ["https://example.com/a.png", "//example.com/a.png", "data:image/png;base64,", "file:///a.png", ""]) {
    expect(place(href).shown).toEqual(["not_local"]);
  }
  expect(reads).toEqual([]);
  expect(onNewFolders).not.toHaveBeenCalled();
});

test("a changed image is replaced everywhere, then the old one is freed", async () => {
  const { images, place, write, reads } = setup();
  write("notes/a.png", "old");
  write("notes/b.png", "b");
  const places = [place("a.png"), place("./a.png")];
  const other = place("b.png");
  await settle();
  const { url } = places[0];

  write("notes/a.png", "new");
  await images.check(["notes"]);
  for (const { shown } of places) expect(shown).toEqual(["old", "new"]);
  expect(other.shown).toEqual(["b"]);
  expect(reads).toEqual(["notes/a.png", "notes/b.png", "notes/a.png"]);
  expect(freed()).toEqual([url]);
});

test("nothing is read if nothing changed, or only in another folder", async () => {
  const { images, place, write, reads } = setup();
  write("notes/img/a.png", "old");
  const { shown } = place("img/a.png");
  await settle();
  await images.check(["", "notes", "notes/img"]);
  write("notes/img/a.png", "new");
  await images.check(["other", "notes/img/deeper"]);
  expect(reads).toHaveLength(1);
  // A folder above it, e.g. because "img" was replaced.
  await images.check(["notes"]);
  expect(shown).toEqual(["old", "new"]);
});

test("a missing image turns up, a deleted one goes", async () => {
  const { images, place, write, remove } = setup();
  const { shown } = place("img/a.png");
  await settle();
  await images.check(["notes"]);
  expect(shown).toEqual(["not_found"]);
  write("notes/img/a.png", "a");
  await images.check(["notes/img"]);
  remove("notes/img/a.png");
  await images.check(["notes/img"]);
  expect(shown).toEqual(["not_found", "a", "not_found"]);
});

test("an image that is only gone or empty for a moment stays", async () => {
  const { images, place, write, remove } = setup();
  write("notes/a.png", "old");
  const { shown } = place("a.png");
  await settle();
  for (const interrupt of [() => remove("notes/a.png"), () => write("notes/a.png", "")]) {
    interrupt();
    const checked = images.check(["notes"]);
    await settle();
    write("notes/a.png", "new");
    await checked;
  }
  expect(shown).toEqual(["old", "new", "new"]);
});

test("a changed image that isn't shown is only read when it is shown again", async () => {
  const { images, place, write, reads } = setup();
  write("notes/a.png", "old");
  const gone = place("a.png");
  await settle();
  gone.isConnected = false;
  write("notes/a.png", "new");
  await images.check(["notes"]);
  expect(reads).toHaveLength(1);
  expect(freed()).toEqual([gone.url]);
  const { shown } = place("a.png");
  await settle();
  expect(shown).toEqual(["new"]);
  expect(gone.shown).toEqual(["old"]);
});

test("reports the folders of images once, with those above them", () => {
  const { images, place, onNewFolders } = setup();
  for (const href of ["img/a.png", "img/b.png", "c.png"]) place(href);
  expect(onNewFolders.mock.calls).toEqual([[["", "notes", "notes/img"]]]);
  expect(images.folders()).toEqual(["", "notes", "notes/img"]);
  images.open("note.md");
  expect(images.folders()).toEqual([]);
});

test("opening a file frees the images, also those still being read", async () => {
  const { images, place, write, reads } = setup();
  write("notes/a.png", "a");
  write("notes/b.png", "b");
  const first = place("a.png");
  await settle();
  const second = place("b.png");
  images.open("notes/note.md");
  await settle();
  expect(second.shown).toEqual([]);
  expect(freed()).toHaveLength(2);
  expect(freed()[0]).toBe(first.url);

  place("a.png");
  await settle();
  expect(reads).toEqual(["notes/a.png", "notes/b.png", "notes/a.png"]);
});
