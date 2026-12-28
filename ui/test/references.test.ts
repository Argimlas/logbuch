import { expect, test } from "bun:test";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { base } from "../src/base";
import { linkAt } from "../src/links";
import { definitions, references } from "../src/references";
import { tableData } from "../src/tableWidget";

const create = (doc: string) => EditorState.create({ doc, extensions: [base, references] });
const defined = (state: EditorState) => Object.fromEntries(state.facet(definitions));

/** Where the link at `^` leads. */
const target = (doc: string) => linkAt(create(doc.replace("^", "")), doc.indexOf("^"));

test("references lead to their definition", () => {
  const end = "\n\n[Ref]: https://example.com/a \"Title\"\n[b c]: <my file.md>\n[other]: b.md\n";
  const cases = [
    ["[te^xt][ref]", "https://example.com/a"],
    ["[r^ef][]", "https://example.com/a"],
    ["[R^EF]", "https://example.com/a"],
    ["[te^xt][ B \t c ]", "my file.md"],
    ["[see https://ot^her.org][ref]", "https://example.com/a"],
    ["| [te^xt][ref] | b |\n|---|---|", "https://example.com/a"],
    ["> [te^xt][other]", "b.md"],
  ];
  for (const [doc, href] of cases) expect(target(doc + end)).toBe(href);
});

test("text in brackets is no link without a definition", () => {
  for (const doc of ["as i^s [sic]", "[si^c]", "[@fig^:id]", "[te^xt][ref]", "[te^xt][]", "[1^][2]\n\n[1]: a.md", "[^^1]\n\n[^1]: a.md"]) {
    expect(target(doc)).toBeNull();
  }
  // An address in it still is one.
  expect(target("[see https://exam^ple.com]")).toBe("https://example.com/");
});

test("definitions follow the CommonMark rules", () => {
  expect(defined(create("[a]: 1.md\n[A]: 2.md\n\n> [b]: 3.md\n\n- [c]:\n  4.md\n\n[ẞ]: 5.md"))).toEqual({
    A: "1.md",
    B: "3.md",
    C: "4.md",
    SS: "5.md",
  });
  expect(defined(create("```\n[a]: 1.md\n```\n\ntext\n[b]: 2.md\n\n    [c]: 3.md"))).toEqual({});
});

test("definitions at the end of a long file are found", () => {
  const doc = "Some *text* with [brackets].\n\n".repeat(10_000) + "[brackets]: a.md\n";
  expect(linkAt(create(doc), doc.indexOf("brackets"))).toBe("a.md");
});

test("definitions change only when one is edited", () => {
  const before = create("[ref]\n\n[ref]: a.md\n");
  const typed = before.update({ changes: { from: 0, insert: "text " } }).state;
  expect(typed.facet(definitions)).toBe(before.facet(definitions));
  const edited = typed.update({ changes: { from: typed.doc.length - 4, insert: "bc" } }).state;
  expect(defined(edited)).toEqual({ REF: "abc.md" });
  const removed = edited.update({ changes: { from: 12, to: edited.doc.length } }).state;
  expect(defined(removed)).toEqual({});
});

test("table cells show references as links and other brackets as they are", () => {
  const cells = (row: string) => {
    const state = create(`| a | b |\n|---|---|\n${row}\n\n[ref]: a.md\n[img]: a.png\n`);
    return tableData(state, ensureSyntaxTree(state, state.doc.length)!.topNode.getChild("Table")!)!.rows[0];
  };
  expect(cells("| [text][ref] | [ref] |")).toEqual([
    [{ cls: "cm-lp-link", href: "a.md", children: ["text"] }],
    [{ cls: "cm-lp-link", href: "a.md", children: ["ref"] }],
  ]);
  expect(cells("| ![alt][img] | ![alt][none] |")).toEqual([[{ image: "a.png", alt: "alt" }], ["![", "alt", "][none]"]]);
  expect(cells("| a [*sic*] | [x][none] |")).toEqual([
    ["a ", "[", { cls: "cm-lp-em", children: ["sic"] }, "]"],
    ["[", "x", "][none]"],
  ]);
});
