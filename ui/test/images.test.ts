import { expect, spyOn, test } from "bun:test";
import { createImages } from "../src/images";

function setup() {
  const reads: string[] = [];
  const missing = new Set<string>();
  const images = createImages(async (path) => {
    reads.push(path);
    if (missing.has(path)) throw { code: "not_found" };
    return new ArrayBuffer(1);
  });
  images.open("notes/note.md");
  return { images, reads, missing };
}

const rejection = (promise: Promise<unknown>) => promise.then(() => null, (error) => error.code);

test("images are relative to the file and read once", async () => {
  const { images, reads } = setup();
  const url = await images.load("../img/a%20b.png");
  expect(url).toStartWith("blob:");
  expect(await images.load("../img/a b.png")).toBe(url);
  expect(reads).toEqual(["img/a b.png"]);
});

test("remote images are never read", async () => {
  const { images, reads } = setup();
  for (const href of ["https://example.com/a.png", "//example.com/a.png", "data:image/png;base64,", "file:///a.png", ""]) {
    expect(await rejection(images.load(href))).toBe("not_local");
  }
  expect(reads).toEqual([]);
});

test("a missing image is tried again", async () => {
  const { images, missing } = setup();
  missing.add("notes/a.png");
  expect(await rejection(images.load("a.png"))).toBe("not_found");
  missing.clear();
  expect(await images.load("a.png")).toStartWith("blob:");
});

test("opening a file frees the images, also those still being read", async () => {
  const revoke = spyOn(URL, "revokeObjectURL");
  const { images, reads } = setup();
  const first = await images.load("a.png");
  const second = images.load("b.png");
  images.open("notes/note.md");
  const freed = [first, await second];
  await Promise.resolve();
  expect(revoke.mock.calls.map(([url]) => url)).toEqual(freed);

  await images.load("a.png");
  expect(reads).toEqual(["notes/a.png", "notes/b.png", "notes/a.png"]);
});
