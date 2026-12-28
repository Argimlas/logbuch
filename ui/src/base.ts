import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** What every editor needs: the source view, the preview and the table cells. */
export const base: Extension = [
  markdown({ base: markdownLanguage }),
  // Without this CodeMirror would drop the "\r" in files with mixed line
  // endings, and saving would change lines nobody touched.
  EditorState.lineSeparator.of("\n"),
  EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, "\n")),
];
