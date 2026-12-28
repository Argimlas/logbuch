import { diff } from "@codemirror/merge";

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
