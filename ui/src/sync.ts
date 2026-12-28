import { Annotation, Transaction, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

/**
 * Marks a change that was forwarded from the other view, so it is not sent back
 * and filters that change the document (table alignment) don't run on it again.
 */
export const syncAnnotation = Annotation.define<boolean>();

/** What the other view has to apply after `tr`, or null if nothing. */
export function forwarded(tr: Transaction): TransactionSpec | null {
  if (tr.changes.empty || tr.annotation(syncAnnotation)) return null;
  const annotations: Annotation<unknown>[] = [syncAnnotation.of(true)];
  const userEvent = tr.annotation(Transaction.userEvent);
  if (userEvent) annotations.push(Transaction.userEvent.of(userEvent));
  return { changes: tr.changes, annotations };
}

/**
 * Pattern from https://codemirror.net/examples/split/: each view applies its
 * own transactions and forwards document changes to the other view.
 */
export function syncDispatch(trs: readonly Transaction[], view: EditorView, other: () => EditorView) {
  view.update(trs);
  for (const tr of trs) {
    const spec = forwarded(tr);
    if (spec) other().dispatch(spec);
  }
  if (import.meta.env.DEV && !view.state.doc.eq(other().state.doc)) {
    console.error("Views out of sync", { view: view.state.doc.toString(), other: other().state.doc.toString() });
  }
}
