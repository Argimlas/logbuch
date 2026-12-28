import { expect, test } from "bun:test";
import { history, undo } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import { base } from "../src/base";
import { forwarded } from "../src/sync";
import { tableAlign } from "../src/tableAlign";
import { tableWidget } from "../src/tableWidget";

const create = (doc: string, ...extensions: Extension[]) =>
  EditorState.create({ doc, extensions: [base, tableAlign, extensions] });
const preview = tableWidget({ undo: () => false, redo: () => false });

/** Types at the first `^` in `doc`, one character after the other. */
function type(doc: string, text: string, ...extensions: Extension[]) {
  const at = doc.indexOf("^");
  let state = create(doc.replace("^", ""), ...extensions);
  state = state.update({ selection: { anchor: at } }).state;
  for (const char of text) {
    state = state.update({ ...state.replaceSelection(char), userEvent: "input.type" }).state;
  }
  return state;
}

test("the columns line up after typing", () => {
  expect(type("| a^ | b |\n|---|:-:|\n| 1 | 2 |\n", "bcd").doc.toString()).toBe(
    "| abcd |  b  |\n| ---- | :-: |\n| 1    |  2  |\n",
  );
});

test("other tables and other text stay as they are", () => {
  const rest = "\n\n|x|y|\n|-|-|\n|1|2|\n\n*  text  \n";
  expect(type("| a^ | b |\n|---|---|" + rest, "b").doc.toString()).toEndWith(rest);
});

test("one undo takes back typing and alignment", () => {
  const doc = "| a | b |\n|---|---|\n";
  let state = create(doc, history());
  state = state.update({ changes: { from: 3, insert: "bcd" }, userEvent: "input.type" }).state;
  expect(state.doc.toString()).not.toBe(doc);
  undo({ state, dispatch: (tr) => (state = tr.state) });
  expect(state.doc.toString()).toBe(doc);
});

test("a table with a \\r in it keeps its line endings", () => {
  for (const [before, after] of [
    ["| a^ | b\r\n|---|---\r\n| 1 | 2\r\n", "| abcd | b\r\n|---|---\r\n| 1 | 2\r\n"],
    ["| a^ | b |\n|---|---|\n| 1 | 2 |\r\n", "| abcd | b |\n|---|---|\n| 1 | 2 |\r\n"],
  ]) {
    expect(type(before, "bcd").doc.toString()).toBe(after);
  }
});

test("forwarded changes keep both views equal", () => {
  let source = create("| a | b |\n|---|---|\n| 1 | 2 |\n");
  let other = create(source.doc.toString(), preview);
  for (const char of "x | y") {
    const tr = source.update({ changes: { from: 3, insert: char }, userEvent: "input.type" });
    source = tr.state;
    const back = other.update(forwarded(tr)!);
    other = back.state;
    expect(other.doc.toString()).toBe(source.doc.toString());
    expect(forwarded(back)).toBeNull();
  }
});

test("a table can be typed", () => {
  // The preview moves the cursor behind a new table, see openAtCursor.
  const delimiter = type("| a | b |\n^", "|-|-", preview).doc.toString();
  expect(delimiter).toBe("| a   | b   |\n| --- | --- |");
  expect(type(`${delimiter}^`, "--|\n|", preview).doc.toString()).toBe(`${delimiter}\n|     |     |`);
});

const table = "| a   | b   |\n| --- | --- |\n| 1   | 2   |";

test("text typed next to a rendered table stays out of it", () => {
  const typed = (doc: string, text: string) => type(doc, text, preview).doc.toString();
  expect(typed(`${table}^`, "xy")).toBe(`${table}\n\nxy`);
  expect(typed(`${table}^`, "\nxy")).toBe(`${table}\n\nxy`);
  expect(typed(`${table}\n^`, "xy")).toBe(`${table}\n\nxy`);
  expect(typed(`${table}\n^\nend`, "xy")).toBe(`${table}\n\nxy\nend`);
  expect(typed(`${table}\n\n^`, "xy")).toBe(`${table}\n\nxy`);
  expect(typed(`^${table}`, "xy")).toBe(`xy\n${table}`);
  expect(typed(`text\n^${table}`, "xy")).toBe(`text\nxy\n${table}`);
});
