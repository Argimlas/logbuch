import { expect, test } from "bun:test";
import { isConflictCopy, parentFolders, resolveLink } from "../src/paths";

test("links are relative to the file they are in", () => {
  const cases = [
    ["note.md", "other.md", "other.md"],
    ["a/b/note.md", "other.md", "a/b/other.md"],
    ["a/b/note.md", "./c/other.markdown", "a/b/c/other.markdown"],
    ["a/b/note.md", "../other.md", "a/other.md"],
    ["a/b/note.md", "../../other.md#part", "other.md"],
    ["note.md", "my%20file%23.md?x", "my file#.md"],
    ["note.md", "100%.md", "100%.md"],
  ];
  for (const [from, href, path] of cases) expect(resolveLink(from, href)).toBe(path);
});

test("paths out of the folder still lead out, so the core refuses them", () => {
  expect(resolveLink("a/note.md", "../../secret.md")).toBe("../secret.md");
  expect(resolveLink("a/note.md", "../../../secret.md")).toBe("../../secret.md");
  expect(resolveLink("a/note.md", "%2e%2e/%2e%2e/secret.md")).toBe("../secret.md");
  expect(resolveLink("a/note.md", "/etc/secret.md")).toBe("/etc/secret.md");
});

test("everything but Markdown files is ignored", () => {
  for (const href of [
    "https://example.com/a.md",
    "//example.com/a.md",
    "file:///a.md",
    "javascript:alert(1)//.md",
    "script.sh",
    "script.sh?.md",
    "#part",
    "",
  ]) {
    expect(resolveLink("note.md", href)).toBeNull();
  }
});

test("conflict copies are recognised by their name", () => {
  for (const name of [
    "note.sync-conflict-20260131-120000-ABCDEFG.md",
    "note.sync-conflict-20260131-120000.md",
    "two.dots.sync-conflict-20260131-120000-ABCDEFG.md",
    "Makefile.sync-conflict-20260131-120000-ABCDEFG",
  ]) {
    expect(isConflictCopy(name)).toBe(true);
  }
  for (const name of ["note.md", "sync-conflict.md", "note.sync-conflict-notes.md", "note.sync-conflict-2026-01-31.md"]) {
    expect(isConflictCopy(name)).toBe(false);
  }
});

test("the folders a path is in", () => {
  expect(parentFolders("note.md")).toEqual([""]);
  expect(parentFolders("a/b/note.md")).toEqual(["", "a", "a/b"]);
});
