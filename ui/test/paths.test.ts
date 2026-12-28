import { expect, test } from "bun:test";
import { resolveLink } from "../src/paths";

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
