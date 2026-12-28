import { defaultKeymap, history, historyKeymap, isolateHistory, redo, undo } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, highlightSpecialChars, keymap } from "@codemirror/view";
import { base } from "./base";
import { differences } from "./differences";
import { imageLoader, type LoadImage } from "./images";
import { linkOpener, sourceLinkClick } from "./links";
import { livePreview } from "./livePreview";
import { references } from "./references";
import { lockScroll } from "./scrollLock";
import { strings } from "./strings";
import { syncDispatch } from "./sync";
import { tableAlign } from "./tableAlign";
import { tableScroll } from "./tableScroll";
import { focusCellAt, isInTable, keepCell, tableWidget } from "./tableWidget";

export type Mode = "source" | "split" | "preview";

interface Options {
  source: HTMLElement;
  preview: HTMLElement;
  onChange: () => void;
  /** A link to a Markdown file, a website or a mail address was clicked. */
  openLink: (href: string) => void;
  loadImage: LoadImage;
  scrollLocked: () => boolean;
}

const nonce = document.querySelector("style")?.nonce;

/** Source and preview: two editors on one document. */
export function createViews({ source, preview, onChange, openLink, loadImage, scrollLocked }: Options) {
  const shared: Extension = [
    base,
    references,
    EditorView.lineWrapping,
    tableAlign,
    linkOpener.of(openLink),
    nonce ? EditorView.cspNonce.of(nonce) : [],
  ];

  // No drawSelection(): its cursor and selection layer sits above the whole
  // editor and would not follow or be clipped by a scrolled table line.
  const sourceExtensions: Extension = [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    shared,
    syntaxHighlighting(defaultHighlightStyle),
    highlightSpecialChars(),
    tableScroll,
    sourceLinkClick,
    EditorView.contentAttributes.of({ "aria-label": strings.sourceEditor }),
    // Changes made in the preview arrive here too.
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange();
    }),
  ];

  // The source view owns the one undo history, the preview forwards its undo
  // keys there. Same bindings as historyKeymap.
  const undoSource = () => undo(sourceView);
  const redoSource = () => redo(sourceView);
  const previewExtensions: Extension = [
    keymap.of([
      { key: "Mod-z", run: undoSource, preventDefault: true },
      { key: "Mod-y", mac: "Mod-Shift-z", run: redoSource, preventDefault: true },
      { linux: "Ctrl-Shift-z", run: redoSource, preventDefault: true },
      ...defaultKeymap,
    ]),
    shared,
    imageLoader.of(loadImage),
    livePreview,
    tableWidget({ undo: undoSource, redo: redoSource }),
    EditorView.contentAttributes.of({ "aria-label": strings.previewEditor }),
  ];

  const sourceView: EditorView = new EditorView({
    parent: source,
    extensions: sourceExtensions,
    dispatchTransactions: (trs, view) => syncDispatch(trs, view, () => previewView),
  });
  const previewView: EditorView = new EditorView({
    parent: preview,
    extensions: previewExtensions,
    dispatchTransactions: (trs, view) => syncDispatch(trs, view, () => sourceView),
  });

  /** The view the user last worked in. */
  let active = previewView;
  for (const view of [sourceView, previewView]) {
    view.dom.addEventListener("focusin", () => (active = view));
  }
  const syncScroll = lockScroll(sourceView, previewView, scrollLocked);

  function focus() {
    active.focus();
    // A cursor in a rendered table belongs into its cell, once that is drawn.
    const { head } = active.state.selection.main;
    if (active == previewView && isInTable(previewView.state, head)) {
      previewView.requestMeasure({ read: () => null, write: () => focusCellAt(previewView, head) });
    }
  }

  return {
    text: () => sourceView.state.doc,

    /** Replaces the text and starts a new undo history. */
    load(text: string) {
      // No transactions, so nothing is forwarded.
      sourceView.setState(EditorState.create({ doc: text, extensions: sourceExtensions }));
      previewView.setState(EditorState.create({ doc: sourceView.state.doc, extensions: previewExtensions }));
      for (const view of [sourceView, previewView]) view.scrollDOM.scrollTop = 0;
    },

    /** Changes the text to this one. Cursors and scroll positions stay, and it can be undone. */
    update(text: string) {
      const changes = sourceView.state.changes(differences(sourceView.state.doc.toString(), text));
      // CodeMirror keeps the position itself, but not when the text gets so
      // much shorter that the browser has to scroll.
      const positions = [sourceView, previewView].map((view) => ({ view, effect: view.scrollSnapshot().map(changes) }));
      keepCell(previewView, () => {
        sourceView.dispatch({ changes, annotations: isolateHistory.of("full") });
        for (const { view, effect } of positions) if (effect) view.dispatch({ effects: effect });
      });
    },

    focus,
    syncScroll,

    /** The cursor stays in the same place of the text. */
    setMode(mode: Mode) {
      const from = active;
      source.hidden = mode == "preview";
      preview.hidden = mode == "source";
      if (mode == "source") active = sourceView;
      if (mode == "preview") active = previewView;
      // A view that was hidden has stale measurements.
      sourceView.requestMeasure();
      previewView.requestMeasure();
      requestAnimationFrame(syncScroll);
      if (active != from) active.dispatch({ selection: from.state.selection, scrollIntoView: true });
      focus();
    },

    /** From source to preview and back. From split to the view not worked in. */
    otherMode: (): Mode => (active == sourceView ? "preview" : "source"),
  };
}
