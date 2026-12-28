import { syntaxTree } from "@codemirror/language";
import { type EditorState, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { resolveLink } from "./paths";

/** Called with the target of a link the user clicked, as it is written in the file. */
export const linkOpener = Facet.define<(href: string) => void, (href: string) => void>({
  combine: (values) => values[0] ?? (() => {}),
});

/** Target of a Link, Image, Autolink or bare URL node, or null for reference links. */
export function hrefOf(state: EditorState, node: SyntaxNode): string | null {
  const url = node.name == "URL" ? node : node.getChild("URL");
  if (!url) return null;
  // `[a](<path with spaces.md>)`: the angle brackets belong to the syntax.
  return state.sliceDoc(url.from, url.to).trim().replace(/^<(.*)>$/, "$1");
}

/** Like `hrefOf`, but null if the link doesn't lead to a Markdown file. */
export function fileLinkOf(state: EditorState, node: SyntaxNode): string | null {
  const href = hrefOf(state, node);
  return href != null && resolveLink("", href) != null ? href : null;
}

/** The innermost link to a Markdown file around `pos`. */
function linkAt(state: EditorState, pos: number): string | null {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); node; node = node.parent) {
    if (node.name == "Link") return fileLinkOf(state, node);
  }
  return null;
}

/** Source view: Ctrl+click (Cmd+click on macOS) opens a link, a plain click places the cursor. */
export const sourceLinkClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button != 0 || !(event.ctrlKey || event.metaKey)) return false;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    const href = pos == null ? null : linkAt(view.state, pos);
    if (!href) return false;
    event.preventDefault();
    view.state.facet(linkOpener)(href);
    return true;
  },
});
