import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type EditorState, Facet, StateField } from "@codemirror/state";

/** Targets of the definitions `[label]: target` in a document, see `labelKey`. */
type Definitions = ReadonlyMap<string, string>;

const NONE: Definitions = new Map();

/** What reference links lead to. A table cell gets them from the document around it. */
export const definitions = Facet.define<Definitions, Definitions>({ combine: (values) => values[0] ?? NONE });

/** Labels match when their keys are equal, see https://spec.commonmark.org/0.31.2/#matches */
export function labelKey(label: string) {
  // There is no case folding in JavaScript. Going through both cases also makes "ẞ" equal "SS".
  return label.trim().replace(/\s+/g, " ").toLowerCase().toUpperCase();
}

/** The target of a link, as it is written in the file, without the syntax around it. */
export function destination(text: string) {
  // `[a](<path with spaces.md>)`: the angle brackets belong to the syntax, and
  // so does a backslash in front of punctuation.
  return text.trim().replace(/^<(.*)>$/, "$1").replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

// The only nodes that can have a definition somewhere inside.
const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

/** Null if the document could not be parsed to its end within `timeout` milliseconds. */
function findDefinitions(state: EditorState, timeout: number): Definitions | null {
  // Definitions are often at the very end, which is not parsed yet in a long file.
  const tree = ensureSyntaxTree(state, state.doc.length, timeout);
  if (!tree) return null;
  const found = new Map<string, string>();
  tree.iterate({
    enter(ref) {
      if (ref.name != "LinkReference") return CONTAINERS.has(ref.name);
      const label = ref.node.getChild("LinkLabel");
      const url = ref.node.getChild("URL");
      if (!label || !url) return false;
      const key = labelKey(state.sliceDoc(label.from + 1, label.to - 1));
      // The first definition counts. `[^1]: …` is a footnote.
      if (!key.startsWith("^") && !found.has(key)) found.set(key, destination(state.sliceDoc(url.from, url.to)));
      return false;
    },
  });
  return found;
}

const isEqual = (a: Definitions, b: Definitions) => a.size == b.size && [...a].every(([key, target]) => b.get(key) == target);

/** Collects the definitions of the document. */
export const references = StateField.define<Definitions>({
  create: (state) => findDefinitions(state, 500) ?? NONE,
  update(old, tr) {
    if (!tr.docChanged && syntaxTree(tr.state) == syntaxTree(tr.startState)) return old;
    // Out of time: the parser goes on in the background, which ends up here again.
    const found = findDefinitions(tr.state, 50);
    // The same object as long as nothing changed, so nothing else has to update.
    return found && !isEqual(old, found) ? found : old;
  },
  provide: (field) => definitions.from(field),
});
