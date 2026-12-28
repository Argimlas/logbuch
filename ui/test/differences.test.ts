import { expect, test } from "bun:test";
import { Chunk } from "@codemirror/merge";
import { ChangeSet, Text } from "@codemirror/state";
import { differences, lineDifferences } from "../src/differences";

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

/** Whether the lines between the chunks are the same, and no chunk is empty. */
function isComplete(a: string, b: string) {
  const [textA, textB] = [a, b].map((text) => Text.of(text.split("\n")));
  let [endA, endB] = [0, 0];
  for (const { fromA, toA, fromB, toB } of Chunk.build(textA, textB, { override: lineDifferences })) {
    if (`${a}\n`.slice(endA, fromA) != `${b}\n`.slice(endB, fromB)) return false;
    if (fromA == toA && fromB == toB) return false;
    [endA, endB] = [toA, toB];
  }
  return `${a}\n`.slice(endA) == `${b}\n`.slice(endB);
}

test("the merge view misses no difference next to blank lines", () => {
  const texts = [""];
  for (let i = 0; i < 6; i++) for (const text of texts.slice(-(2 ** i))) texts.push(`${text}\n`, `${text}\na`);
  for (const a of texts) for (const b of texts) if (!isComplete(a, b)) throw new Error(JSON.stringify([a, b]));
});

test("the merge view misses no difference in random texts", () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const line = () => ["", "", "a", "ab", "the cat", "- item", "# T", "the cat sat"][random(8)];
  const lines = (max: number) => Array.from({ length: random(max) }, line);
  for (let i = 0; i < 10_000; i++) {
    const a = lines(25);
    const b = a.slice();
    for (let j = random(6); j >= 0; j--) b.splice(random(b.length + 1), random(4), ...lines(4));
    const [from, to] = [a.join("\n"), b.join("\n")];
    if (!isComplete(from, to)) throw new Error(JSON.stringify([from, to]));
  }
});
