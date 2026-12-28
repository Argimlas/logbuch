import { expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { base } from "../src/base";
import { linkAt } from "../src/links";
import { references } from "../src/references";

/** Where the link at `^` leads. */
function target(doc: string) {
  const state = EditorState.create({ doc: doc.replace("^", ""), extensions: [base, references] });
  return linkAt(state, doc.indexOf("^"));
}

test("web, mail and file links have a target", () => {
  const cases = [
    ["[te^xt](https://example.com/a)", "https://example.com/a"],
    ["[text](https://exam^ple.com/a)", "https://example.com/a"],
    ["[te^xt](mailto:me@example.com)", "mailto:me@example.com"],
    ["[te^xt](<my file.md>)", "my file.md"],
    ["[te^xt](https://example.com/a_\\(b\\))", "https://example.com/a_(b)"],
    ["<https://exam^ple.com>", "https://example.com/"],
    ["<me@exam^ple.com>", "mailto:me@example.com"],
    ["me@exam^ple.com", "mailto:me@example.com"],
    ["https://exam^ple.com/a.", "https://example.com/a"],
    ["www.exam^ple.com:8080/@me", "https://www.example.com:8080/@me"],
    ["[![lo^go](logo.png)](https://example.com)", "https://example.com/"],
    ["[https://ot^her.org](https://example.com/a)", "https://example.com/a"],
    ["[ref]: https://exam^ple.com", "https://example.com/"],
    ["[ref]: oth^er.md", "other.md"],
  ];
  for (const [doc, href] of cases) expect(target(doc)).toBe(href);
});

test("lookalike letters in a domain are recognisable", () => {
  expect(target("[apple.com](https://^аррӏе.com)")).toBe("https://xn--80ak6aa92e.com/");
});

test("everything else leads nowhere", () => {
  for (const doc of [
    "[te^xt](javascript:alert(1))",
    "[te^xt](file:///etc/passwd)",
    "[te^xt](//example.com)",
    "[te^xt](www.example.com)",
    "[te^xt](script.sh)",
    "[te^xt]()",
    "![te^xt](https://example.com/logo.png)",
    "te^xt",
  ]) {
    expect(target(doc)).toBeNull();
  }
});
