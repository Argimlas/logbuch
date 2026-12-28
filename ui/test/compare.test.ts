import { expect, test } from "bun:test";
import { redo, undo } from "@codemirror/commands";
import { EditorState, Text, type TransactionSpec } from "@codemirror/state";
import { getOriginalDoc } from "@codemirror/merge";
import { type Choice, authors, compareExtensions, decide, placesIn } from "../src/compare";

const text = (lines: string) => Text.of(lines.split("\n"));
const start = (mine: string, theirs: string, before: string | null = null) =>
  EditorState.create({
    doc: text(mine),
    extensions: compareExtensions({
      mine: text(mine),
      theirs: text(theirs),
      before: before == null ? null : text(before),
      names: { mine: "Mine", theirs: "Theirs" },
    }),
  });
const all = (state: EditorState, choice: Choice) => state.update(decide(state, placesIn(state), choice)).state;

/** The result if every place is decided like this. */
function merged(mine: string, theirs: string, choice: Choice) {
  const state = all(start(mine, theirs), choice);
  expect(placesIn(state)).toHaveLength(0);
  return state.doc.toString();
}

const cases = [
  ["a\nb\nc\n", "a\nB\nc\n"],
  ["a\nc\n", "a\nb\nc\n"],
  ["a\nb\nc\n", "a\nc\n"],
  ["", "a\nb\n"],
  ["a\nb\n", ""],
  ["a", "a\nb"],
  ["a\nb", "a"],
  ["a\n", "a"],
  ["a", "a\n"],
  ["\n\na", "a"],
  ["a\nb\nc", "x\ny"],
];

test("all mine and all theirs give exactly that text", () => {
  for (const [mine, theirs] of cases) {
    expect(merged(mine, theirs, "mine")).toBe(mine);
    expect(merged(mine, theirs, "theirs")).toBe(theirs);
  }
});

test("both keeps the lines of both sides, mine first", () => {
  expect(merged("a\nmine\nz\n", "a\ntheirs\nz\n", "both")).toBe("a\nmine\ntheirs\nz\n");
  expect(merged("a\nmine", "a\ntheirs", "both")).toBe("a\nmine\ntheirs");
  // Only one side has something there.
  expect(merged("a", "a\ntheirs", "both")).toBe("a\ntheirs");
  expect(merged("a\nmine\nz", "a\nz", "both")).toBe("a\nmine\nz");
});

test("each place is decided on its own", () => {
  let state = start("A\nb\nc\nd\ne\nf\nG\n", "a\nb\nc\nd\ne\nf\ng\n");
  expect(placesIn(state)).toHaveLength(2);
  state = state.update(decide(state, [placesIn(state)[1]], "theirs")).state;
  expect(placesIn(state)).toHaveLength(1);
  state = all(state, "mine");
  expect(state.doc.toString()).toBe("A\nb\nc\nd\ne\nf\ng\n");
});

test("nothing but decisions changes the text", () => {
  const state = start("a\n", "b\n");
  const type: TransactionSpec = { changes: { from: 0, insert: "x" }, userEvent: "input.type" };
  expect(state.update(type).state.doc.toString()).toBe("a\n");
});

test("shows who changed a place", () => {
  const before = "a\nb\nc\nd\ne\nf\ng\nh";
  const mine = "a\nB1\nc\nd\ne\nF1\ng\nh";
  const theirs = "a\nb\nc\nD2\ne\nF2\ng\nh\ni";
  const state = start(mine, theirs, before);
  const who = (state: EditorState) => authors(placesIn(state), text(before), getOriginalDoc(state), state.doc);
  expect(who(state)).toEqual(["mine", "theirs", "both", "theirs"]);
  // Decisions don't change that for the others.
  const next = state.update(decide(state, [placesIn(state)[0]], "mine")).state;
  expect(who(next)).toEqual(["theirs", "both", "theirs"]);
});

test("random texts: no line gets lost, and every decision can be undone", () => {
  let seed = 1;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const randomText = () => Array.from({ length: random(9) }, () => "abc\n\n"[random(5)]).join(random(2) ? "\n" : "");
  const choices: Choice[] = ["mine", "theirs", "both"];
  const both = (state: EditorState) => [state.doc.toString(), getOriginalDoc(state).toString(), placesIn(state).length];

  for (let round = 0; round < 3000; round++) {
    const [mine, theirs] = [randomText(), randomText()];
    for (const choice of choices.slice(0, 2)) {
      expect(merged(mine, theirs, choice)).toBe(choice == "mine" ? mine : theirs);
    }
    const lines = merged(mine, theirs, "both").split("\n");
    for (const side of [mine, theirs]) {
      let at = 0;
      for (const line of side.split("\n")) {
        // An empty text is one empty line, which is nothing to keep.
        if (!side) break;
        at = lines.indexOf(line, at) + 1;
        expect(at).toBeGreaterThan(0);
      }
    }

    let state = start(mine, theirs, randomText());
    const steps = [both(state)];
    while (placesIn(state).length) {
      const places = placesIn(state);
      state = state.update(decide(state, [places[random(places.length)]], choices[random(3)])).state;
      expect(placesIn(state).length).toBeLessThan(places.length);
      steps.push(both(state));
    }
    const dispatch = (tr: { state: EditorState }) => (state = tr.state);
    for (const step of steps.slice(0, -1).reverse()) {
      undo({ state, dispatch });
      expect(both(state)).toEqual(step);
    }
    for (const step of steps.slice(1)) {
      redo({ state, dispatch });
      expect(both(state)).toEqual(step);
    }
  }
});

test("decisions in a long text leave the other places alone", () => {
  const lines = Array.from({ length: 600 }, (_, i) => (i % 3 ? `line ${i}` : ""));
  const change = (word: string, step: number) =>
    lines.flatMap((line, i) => (i % step ? [line] : i % 2 ? [] : [word, "", line])).join("\n");
  const [mine, theirs] = [change("mine", 35), change("theirs", 50)];
  let state = start(mine, theirs, lines.join("\n"));
  const expected = all(state, "theirs").doc.toString();
  expect(expected).toBe(theirs);
  while (placesIn(state).length) {
    const places = placesIn(state);
    state = state.update(decide(state, [places[places.length >> 1]], "theirs")).state;
    expect(placesIn(state)).toHaveLength(places.length - 1);
  }
  expect(state.doc.toString()).toBe(theirs);
});
