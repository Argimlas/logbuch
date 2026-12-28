import { expect, test } from "bun:test";
import { ChangeSet, Text } from "@codemirror/state";
import { differences } from "../src/differences";

function apply(from: string, to: string) {
  const changes = ChangeSet.of(differences(from, to), from.length);
  return { changes, text: changes.apply(Text.of(from.split("\n"))).toString() };
}

test("turns one text into the other", () => {
  const cases = [
    ["", ""],
    ["", "new\n"],
    ["old\n", ""],
    ["a\nb\nc\n", "a\nc\n"],
    ["a\nb\nc", "X\na\nb\nY\nc\n"],
    ["same\n\n\nsame\n", "same\n\nsame\nsame\n"],
    ["a 😀 b\n", "a 😁 b\n"],
    ["a\rb\n", "a\rc\n"],
  ];
  for (const [from, to] of cases) expect(apply(from, to).text).toBe(to);
});

test("a cursor between two changes stays at its place", () => {
  const from = "first\n\nThe cursor is here.\n\nlast\n";
  const { changes, text } = apply(from, "A new line\nfirst\n\nThe cursor is here.\n\nlast one\n");
  const position = changes.mapPos(from.indexOf("here"));
  expect(text.slice(position, position + 4)).toBe("here");
});

test("big texts that have nothing in common don't take long", () => {
  const lines = (word: string) => Array.from({ length: 20_000 }, (_, i) => `${word} ${i * 7919}`).join("\n");
  const [from, to] = [lines("one"), lines("another word")];
  const start = performance.now();
  expect(apply(from, to).text).toBe(to);
  expect(performance.now() - start).toBeLessThan(2000);
});
