import { Change, diff } from "@codemirror/merge";

/**
 * What turns the text `from` into `to`, in small pieces, so a cursor between
 * them stays where it is. Texts that differ a lot are compared less precisely,
 * the result is right anyway.
 */
export const differences = (from: string, to: string) =>
  diff(from, to, { scanLimit: 500, timeout: 200 }).map(({ fromA, toA, fromB, toB }) => ({
    from: fromA,
    to: toA,
    insert: to.slice(fromB, toB),
  }));

/**
 * The differences for the merge view, as its `override`. It rounds them to
 * whole lines, but where lines are only added or removed next to a blank one it
 * can miss some of them (@codemirror/merge 6.13.0). That doesn't happen if such
 * a difference starts with the line break in front of it.
 */
export function lineDifferences(a: string, b: string): Change[] {
  // Some change nothing, and would be a place with nothing to decide.
  const changes = diff(a, b, { scanLimit: 500 }).filter((c) => c.fromA < c.toA || c.fromB < c.toB);
  changes.forEach((change, i) => {
    const { fromA, toA, fromB, toB } = change;
    if (fromA < toA && fromB < toB) return;
    const [text, from, to] = fromA < toA ? [a, fromA, toA] : [b, fromB, toB];
    if (!text.slice(from, to).includes("\n")) return;

    // Moving it is the same change as long as what it passes is the same text
    // as what it leaves: "[x\n]x\n" and "x\n[x\n]".
    const startsLine = (by: number) => text[from + by - 1] == "\n";
    const maxLeft = fromA - (changes[i - 1]?.toA ?? 0);
    const maxRight = (changes[i + 1]?.fromA ?? a.length) - toA;
    let by = 0;
    while (!startsLine(by) && by < maxRight && text[from + by] == text[to + by]) by++;
    if (!startsLine(by)) {
      by = 0;
      while (!startsLine(by) && -by < maxLeft && text[from + by - 1] == text[to + by - 1]) by--;
    }
    if (!startsLine(by)) by = 0;
    const before = -by < maxLeft && startsLine(by) ? 1 : 0;
    changes[i] = new Change(fromA + by - before, toA + by, fromB + by - before, toB + by);
  });
  return changes;
}
