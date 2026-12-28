import { syntaxTree } from "@codemirror/language";
import { type EditorState, Facet } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { autolinkHref, resolveLink, webUrl } from "./paths";
import { definitions, destination, labelKey } from "./references";

/** Called with the target of a link the user clicked, see `linkTarget`. */
export const linkOpener = Facet.define<(href: string) => void, (href: string) => void>({
  combine: (values) => values[0] ?? (() => {}),
});

/**
 * Target of a Link, Image, Autolink or URL node as it is written in the file.
 * Null for a reference without a definition: the parser makes a Link of every
 * `[text]`, but then it is only text in brackets.
 */
export function hrefOf(state: EditorState, node: SyntaxNode): string | null {
  if (node.name == "URL") {
    const text = state.sliceDoc(node.from, node.to);
    return node.parent?.name == "LinkReference" ? destination(text) : autolinkHref(text);
  }
  if (node.name == "Autolink") return hrefOf(state, node.getChild("URL")!);

  const [open, close, parenthesis] = node.getChildren("LinkMark");
  if (parenthesis) {
    // An address in the text of the link is a URL node too.
    const url = node.getChildren("URL").find((url) => url.from >= parenthesis.to);
    return url ? destination(state.sliceDoc(url.from, url.to)) : "";
  }
  // `[text][label]`, or `[label][]` and `[label]`.
  const label = node.getChild("LinkLabel");
  const isFull = label && label.to - label.from > 2;
  const text = isFull ? state.sliceDoc(label.from + 1, label.to - 1) : state.sliceDoc(open.to, close.from);
  return state.facet(definitions).get(labelKey(text)) ?? null;
}

/** Whether a node is a link, and not just the target of one. */
export function isLink(state: EditorState, node: SyntaxNode): boolean {
  if (node.name == "Link") return hrefOf(state, node) != null;
  if (node.name != "URL") return node.name == "Autolink";
  const { parent } = node;
  if (parent?.name == "Link" || parent?.name == "Image") return hrefOf(state, parent) == null;
  return parent?.name != "Autolink";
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
    if (isLink(state, node)) return linkTarget(state, node);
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
