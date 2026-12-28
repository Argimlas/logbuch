import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** Every editor needs it, else the CSP refuses CodeMirror's styles. */
export function cspNonce(): Extension {
  const nonce = document.querySelector("style")?.nonce;
  return nonce ? EditorView.cspNonce.of(nonce) : [];
}
