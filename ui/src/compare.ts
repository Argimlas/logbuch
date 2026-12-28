import { history, historyKeymap, invertedEffects, isolateHistory } from "@codemirror/commands";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { Chunk, getChunks, getOriginalDoc, originalDocChangeEffect, unifiedMergeView, updateOriginalDoc } from "@codemirror/merge";
import { ChangeSet, EditorState, type Extension, StateField, type Text, type TransactionSpec } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, highlightSpecialChars, keymap, WidgetType } from "@codemirror/view";
import { base } from "./base";
import { lineDifferences } from "./differences";
import { cspNonce } from "./nonce";
import { strings } from "./strings";

export type Choice = "mine" | "theirs" | "both";
type Author = "mine" | "theirs" | "both" | null;

export interface Sides {
  mine: Text;
  theirs: Text;
  /** What both were made from, or null if that isn't known. */
  before: Text | null;
  names: { mine: string; theirs: string };
}

// The document is the result and starts as "mine", the "original" of the merge
// view is "theirs". A place is decided once both have the same text there.

const diffConfig = { override: lineDifferences };

export const placesIn = (state: EditorState): readonly Chunk[] => getChunks(state)?.chunks ?? [];

/** What decides these places. Everything else is refused by the view. */
export function decide(state: EditorState, places: readonly Chunk[], choice: Choice): TransactionSpec {
  const mine = state.doc;
  const theirs = getOriginalDoc(state);
  const chosen = places.map((place) => {
    const { mineLines, theirLines } = linesOf(place, theirs, mine);
    return choice == "mine" ? mineLines : choice == "theirs" ? theirLines : joined(mineLines, theirLines).lines;
  });
  const inMine = places.map(({ fromB, toB }, i) => replaceLines(mine, fromB, toB, chosen[i]));
  const inTheirs = places.map(({ fromA, toA }, i) => replaceLines(theirs, fromA, toA, chosen[i]));
  return {
    changes: choice == "mine" ? [] : inMine,
    effects: choice == "theirs" ? [] : originalDocChangeEffect(state, ChangeSet.of(inTheirs, theirs.length)),
    annotations: isolateHistory.of("full"),
    filter: false,
  };
}

function linesOf({ fromA, toA, endA, fromB, toB, endB }: Chunk, theirs: Text, mine: Text) {
  const lines = (doc: Text, from: number, to: number, end: number) =>
    from == to ? [] : doc.sliceString(from, end).split("\n");
  return { theirLines: lines(theirs, fromA, toA, endA), mineLines: lines(mine, fromB, toB, endB) };
}

/** My lines and then theirs. Lines both have at the start or end are only there once. */
function joined(mine: string[], theirs: string[]) {
  const max = Math.min(mine.length, theirs.length);
  let start = 0;
  while (start < max && mine[start] == theirs[start]) start++;
  let end = 0;
  while (end < max - start && mine[mine.length - 1 - end] == theirs[theirs.length - 1 - end]) end++;
  const theirRest = theirs.slice(start, theirs.length - end);
  return {
    lines: [...mine.slice(0, mine.length - end), ...theirRest, ...mine.slice(mine.length - end)],
    /** Whether that is more than one of the two sides. */
    isMore: theirRest.length > 0 && mine.length > start + end,
  };
}

/** `to` is behind the line break of the last line, also if the text has none there. */
function replaceLines(doc: Text, from: number, to: number, lines: string[]) {
  const insert = lines.join("\n");
  if (to <= doc.length) return { from, to, insert: lines.length ? `${insert}\n` : "" };
  // Up to the end, so the line break is the one in front.
  if (!lines.length) return { from: Math.max(0, from - 1), to: doc.length, insert: "" };
  if (from > doc.length) return { from: doc.length, insert: `\n${insert}` };
  return { from, to: doc.length, insert };
}

/** Who changed each of these places, as far as it is certain. */
export function authors(places: readonly Chunk[], before: Text, theirs: Text, mine: Text): Author[] {
  const theirChanges = Chunk.build(before, theirs, diffConfig);
  const myChanges = Chunk.build(before, mine, diffConfig);
  const touched = (changes: readonly Chunk[], from: number, end: number) =>
    changes.some((change) => change.fromB <= end && change.endB >= from);
  return places.map((place) => {
    const byThem = touched(theirChanges, place.fromA, place.endA);
    const byMe = touched(myChanges, place.fromB, place.endB);
    return byThem && byMe ? "both" : byThem ? "theirs" : byMe ? "mine" : null;
  });
}

/** The buttons above a place. */
class PlaceWidget extends WidgetType {
  constructor(
    readonly names: Sides["names"],
    readonly author: Author,
    readonly emptySide: "mine" | "theirs" | null,
    readonly hasBoth: boolean,
  ) {
    super();
  }

  eq(other: PlaceWidget) {
    return (
      other.names == this.names &&
      other.author == this.author &&
      other.emptySide == this.emptySide &&
      other.hasBoth == this.hasBoth
    );
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "place";
    const notes = [
      this.author && strings.compare.author[this.author],
      this.emptySide && strings.compare.empty(this.names[this.emptySide]),
    ].filter(Boolean);
    if (notes.length) {
      const note = document.createElement("span");
      note.textContent = notes.join(" ");
      dom.append(note);
    }
    const buttons = document.createElement("div");
    buttons.className = "buttons";
    for (const choice of ["mine", "theirs", "both"] as const) {
      if (choice == "both" && !this.hasBoth) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = choice;
      button.textContent = choice == "both" ? strings.compare.both : this.names[choice];
      button.addEventListener("click", () => {
        const at = view.posAtDOM(dom);
        const place = placesIn(view.state).find(({ fromB }) => fromB == at);
        if (place) view.dispatch(decide(view.state, [place], choice));
        // The button is gone, and with it the focus.
        view.focus();
      });
      buttons.append(button);
    }
    dom.append(buttons);
    return dom;
  }

  ignoreEvent() {
    return true;
  }
}

function placeButtons({ before, names }: Sides) {
  const build = (state: EditorState): DecorationSet => {
    const places = placesIn(state);
    const theirs = getOriginalDoc(state);
    const by = before && places.length ? authors(places, before, theirs, state.doc) : [];
    return Decoration.set(
      places.map((place, i) => {
        const { mineLines, theirLines } = linesOf(place, theirs, state.doc);
        const emptySide = !mineLines.length ? "mine" : !theirLines.length ? "theirs" : null;
        const widget = new PlaceWidget(names, by[i] ?? null, emptySide, joined(mineLines, theirLines).isMore);
        // Above the text of the other side, which has -1.
        return Decoration.widget({ widget, block: true, side: -2 }).range(place.fromB);
      }),
    );
  };
  return StateField.define<DecorationSet>({
    create: build,
    update: (buttons, { startState, state }) => (placesIn(startState) == placesIn(state) ? buttons : build(state)),
    provide: (field) => EditorView.decorations.from(field),
  });
}

/** Without the view, so it can be tested. */
export const compareExtensions = (sides: Sides): Extension => [
  history(),
  // The history only knows changes of the document, "mine" changes the other side.
  invertedEffects.of(({ effects, startState }) => {
    const doc = getOriginalDoc(startState);
    return effects
      .filter((effect) => effect.is(updateOriginalDoc))
      .map(({ value }) => updateOriginalDoc.of({ doc, changes: value.changes.invert(doc) }));
  }),
  unifiedMergeView({
    original: sides.theirs,
    diffConfig,
    mergeControls: false,
    gutter: false,
    collapseUnchanged: {},
  }),
  placeButtons(sides),
  // Not readOnly, that would also switch off undo. Decisions and undo skip this filter.
  EditorState.changeFilter.of(() => false),
];

/** Two versions of a text, to be merged place by place. */
export function createCompare(parent: HTMLElement, onChange: () => void) {
  const view = new EditorView({ parent });
  return {
    open(sides: Sides) {
      view.setState(
        EditorState.create({
          doc: sides.mine,
          extensions: [
            compareExtensions(sides),
            base,
            keymap.of(historyKeymap),
            EditorView.lineWrapping,
            EditorView.editable.of(false),
            EditorView.contentAttributes.of({ tabindex: "0", "aria-label": strings.compare.label }),
            EditorState.phrases.of({ "$ unchanged lines": strings.compare.unchanged }),
            syntaxHighlighting(defaultHighlightStyle),
            highlightSpecialChars(),
            cspNonce(),
            EditorView.updateListener.of(({ startState, state }) => {
              if (placesIn(startState) != placesIn(state)) onChange();
            }),
          ],
        }),
      );
      view.scrollDOM.scrollTop = 0;
      view.focus();
    },
    close: () => view.setState(EditorState.create()),
    decideAll(choice: Choice) {
      view.dispatch(decide(view.state, placesIn(view.state), choice));
      view.focus();
    },
    /** How many places are not decided yet. */
    placesLeft() {
      const { length } = placesIn(view.state);
      // Should the merge view ever miss a difference, this must not count as decided.
      return length || (view.state.doc.eq(getOriginalDoc(view.state)) ? 0 : 1);
    },
    result: () => view.state.doc,
    focus: () => view.focus(),
  };
}
