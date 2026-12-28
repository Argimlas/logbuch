import { syntaxTree } from "@codemirror/language";
import { type EditorState, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { autolinkHref, resolveLink, webUrl } from "./paths";

/** Called with the target of a link the user clicked, see `linkTarget`. */
export const linkOpener = Facet.define<(href: string) => void, (href: string) => void>({
  combine: (values) => values[0] ?? (() => {}),
});

// Nodes in which a URL node is only the target of something else.
const HAS_TARGET = ["Link", "Image", "LinkReference"];

/** Whether a node is a link, and not just the target of one. */
export function isLink(node: SyntaxNode) {
  if (node.name != "URL") return node.name == "Link" || node.name == "Autolink";
  return !["Link", "Image", "Autolink"].includes(node.parent?.name ?? "");
}

/** Target of a Link, Image, Autolink or URL node, or null for reference links. */
export function hrefOf(state: EditorState, node: SyntaxNode): string | null {
  const url = node.name == "URL" ? node : node.getChild("URL");
  if (!url) return null;
  const text = state.sliceDoc(url.from, url.to).trim();
  if (!HAS_TARGET.includes(url.parent!.name)) return autolinkHref(text);
  // `[a](<path with spaces.md>)`: the angle brackets belong to the syntax, and
  // so does a backslash in front of punctuation.
  return text.replace(/^<(.*)>$/, "$1").replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/** Where a click on a link leads, or null if it leads nowhere we want to go. */
export function linkTarget(state: EditorState, node: SyntaxNode): string | null {
  const href = hrefOf(state, node);
  if (href == null) return null;
  return webUrl(href) ?? (resolveLink("", href) != null ? href : null);
}

/** Target of the innermost link around `pos`. */
export function linkAt(state: EditorState, pos: number): string | null {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); node; node = node.parent) {
    if (isLink(node)) return linkTarget(state, node);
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
