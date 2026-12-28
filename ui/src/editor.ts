import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, highlightSpecialChars, keymap } from "@codemirror/view";
import { strings } from "./strings";

const nonce = document.querySelector("style")?.nonce;

/** The source view. `load` replaces the text and starts a new undo history. */
export function createEditor(parent: HTMLElement, onChange: () => void) {
  const extensions = [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(defaultHighlightStyle),
    highlightSpecialChars(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ "aria-label": strings.editor }),
    // Without this CodeMirror would drop the "\r" in files with mixed line
    // endings, and saving would change lines nobody touched.
    EditorState.lineSeparator.of("\n"),
    EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, "\n")),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange();
    }),
    nonce ? EditorView.cspNonce.of(nonce) : [],
  ];

  const view = new EditorView({ parent, extensions });
  return {
    view,
    load: (text: string) => view.setState(EditorState.create({ doc: text, extensions })),
  };
}
