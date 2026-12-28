import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * Collapsible sections. A folded heading hides every top-level block after it
 * up to the next heading of the same or a higher level. Folding is a view
 * decoration only: the document and its Markdown never change, and the fold
 * state lasts as long as the page.
 */

export interface DocumentHeading {
  pos: number;
  level: number;
  text: string;
}

interface FoldState {
  folded: number[];
}

type FoldMeta =
  | { type: "toggle"; pos: number }
  | { type: "set"; folded: number[] }
  | { type: "reveal"; pos: number };

export const headingFoldsPluginKey = new PluginKey<FoldState>("headingFolds");

/** Top-level headings in document order. */
export function getDocumentHeadings(doc: ProseMirrorNode): DocumentHeading[] {
  const headings: DocumentHeading[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name !== "heading") return;
    const text = node.textContent.replace(/\u2060/g, "").trim();
    if (!text) return;
    headings.push({ pos: offset, level: Number(node.attrs.level) || 1, text });
  });
  return headings;
}

/** The range [from, to) of blocks a heading at `pos` hides when folded. */
export function getSectionRange(
  doc: ProseMirrorNode,
  pos: number,
): { from: number; to: number } | null {
  const heading = doc.nodeAt(pos);
  if (!heading || heading.type.name !== "heading") return null;
  const level = Number(heading.attrs.level) || 1;
  const from = pos + heading.nodeSize;
  let to = doc.content.size;
  let found = false;
  doc.forEach((node, offset) => {
    if (found || offset < from) return;
    if (
      node.type.name === "heading" &&
      (Number(node.attrs.level) || 1) <= level
    ) {
      to = offset;
      found = true;
    }
  });
  return { from, to };
}

function isFoldableHeading(doc: ProseMirrorNode, pos: number) {
  const range = getSectionRange(doc, pos);
  return !!range && range.to > range.from;
}

function foldsContaining(state: FoldState, doc: ProseMirrorNode, pos: number) {
  return state.folded.filter((headingPos) => {
    const range = getSectionRange(doc, headingPos);
    return !!range && pos >= range.from && pos < range.to;
  });
}

function applyFolds(
  tr: Transaction,
  value: FoldState,
  newState: EditorState,
): FoldState {
  let folded = value.folded;
  if (tr.docChanged) {
    folded = folded
      .map((pos) => tr.mapping.mapResult(pos, 1))
      .filter((result) => !result.deleted)
      .map((result) => result.pos)
      .filter((pos) => newState.doc.nodeAt(pos)?.type.name === "heading");
  }

  const meta = tr.getMeta(headingFoldsPluginKey) as FoldMeta | undefined;
  if (meta?.type === "toggle") {
    folded = folded.includes(meta.pos)
      ? folded.filter((pos) => pos !== meta.pos)
      : isFoldableHeading(newState.doc, meta.pos)
        ? [...folded, meta.pos]
        : folded;
  } else if (meta?.type === "set") {
    folded = meta.folded.filter((pos) => isFoldableHeading(newState.doc, pos));
  } else if (meta?.type === "reveal") {
    const hiding = foldsContaining({ folded }, newState.doc, meta.pos);
    folded = folded.filter((pos) => !hiding.includes(pos));
  }

  // Moving the cursor into hidden text (a comment card, a search result,
  // an outline jump) opens the sections around it.
  if (tr.selectionSet && folded.length > 0) {
    const hiding = foldsContaining(
      { folded },
      newState.doc,
      newState.selection.from,
    );
    if (hiding.length > 0) {
      folded = folded.filter((pos) => !hiding.includes(pos));
    }
  }

  return folded === value.folded ? value : { folded };
}

function buildDecorations(doc: ProseMirrorNode, state: FoldState) {
  const decorations: Decoration[] = [];
  const hidden = new Set<number>();

  for (const headingPos of state.folded) {
    const range = getSectionRange(doc, headingPos);
    if (!range) continue;
    doc.forEach((_node, offset) => {
      if (offset >= range.from && offset < range.to) hidden.add(offset);
    });
  }

  doc.forEach((node, offset) => {
    if (node.type.name === "heading") {
      const foldable = isFoldableHeading(doc, offset);
      const folded = state.folded.includes(offset);
      if (foldable || folded) {
        decorations.push(
          Decoration.node(offset, offset + node.nodeSize, {
            class: folded
              ? "rd-fold-heading rd-fold-collapsed"
              : "rd-fold-heading",
          }),
          Decoration.widget(offset + 1, () => createToggle(offset, folded), {
            side: -1,
            ignoreSelection: true,
            key: `fold-${offset}-${folded ? 1 : 0}`,
          }),
        );
      }
    }
    if (hidden.has(offset)) {
      decorations.push(
        Decoration.node(offset, offset + node.nodeSize, {
          class: "rd-folded",
        }),
      );
    }
  });

  return DecorationSet.create(doc, decorations);
}

function createToggle(pos: number, folded: boolean) {
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "rd-fold-toggle";
  toggle.contentEditable = "false";
  toggle.dataset.rdFoldPos = String(pos);
  toggle.setAttribute("aria-expanded", folded ? "false" : "true");
  toggle.setAttribute(
    "aria-label",
    folded ? "Expand section" : "Collapse section",
  );
  toggle.title = folded
    ? "Expand section (Option-click: all sections)"
    : "Collapse section (Option-click: all sections)";
  return toggle;
}

export const HeadingFolds = Extension.create({
  name: "headingFolds",

  addProseMirrorPlugins() {
    return [
      new Plugin<FoldState>({
        key: headingFoldsPluginKey,
        state: {
          init: () => ({ folded: [] }),
          apply: (tr, value, _oldState, newState) =>
            applyFolds(tr, value, newState),
        },
        props: {
          decorations(state) {
            const foldState = headingFoldsPluginKey.getState(state);
            return foldState ? buildDecorations(state.doc, foldState) : null;
          },
          handleDOMEvents: {
            mousedown(view, event) {
              const target = event.target as HTMLElement | null;
              const toggle = target?.closest<HTMLElement>(".rd-fold-toggle");
              if (!toggle) return false;
              event.preventDefault();
              const pos = Number(toggle.dataset.rdFoldPos);
              if (!Number.isFinite(pos)) return true;
              if (event.altKey) {
                const foldState = headingFoldsPluginKey.getState(view.state);
                const collapse = !foldState?.folded.includes(pos);
                setAllFolds(view.state, view.dispatch, collapse);
              } else {
                view.dispatch(
                  view.state.tr.setMeta(headingFoldsPluginKey, {
                    type: "toggle",
                    pos,
                  } satisfies FoldMeta),
                );
              }
              return true;
            },
          },
        },
      }),
    ];
  },
});

export function getFoldedHeadings(state: EditorState): number[] {
  return headingFoldsPluginKey.getState(state)?.folded ?? [];
}

export function setAllFolds(
  state: EditorState,
  dispatch: (tr: Transaction) => void,
  collapse: boolean,
) {
  const folded = collapse
    ? getDocumentHeadings(state.doc).map((heading) => heading.pos)
    : [];
  dispatch(
    state.tr.setMeta(headingFoldsPluginKey, {
      type: "set",
      folded,
    } satisfies FoldMeta),
  );
}

export function revealPosition(
  state: EditorState,
  dispatch: (tr: Transaction) => void,
  pos: number,
): boolean {
  const foldState = headingFoldsPluginKey.getState(state);
  if (!foldState || foldsContaining(foldState, state.doc, pos).length === 0) {
    return false;
  }
  dispatch(
    state.tr.setMeta(headingFoldsPluginKey, {
      type: "reveal",
      pos,
    } satisfies FoldMeta),
  );
  return true;
}

/**
 * Comment and suggestion anchors inside a folded section have no box. They
 * are measured at the heading that hides them instead, so their cards stay
 * next to the section rather than jumping to the top of the rail.
 */
export function visibleAnchorElement(element: HTMLElement): HTMLElement {
  if (element.getClientRects().length > 0) return element;
  let block: Element | null = element.closest(".rd-folded");
  while (block) {
    let previous = block.previousElementSibling;
    while (previous && !previous.classList.contains("rd-fold-collapsed")) {
      previous = previous.previousElementSibling;
    }
    if (!previous) return element;
    if (!previous.classList.contains("rd-folded")) {
      return previous as HTMLElement;
    }
    block = previous;
  }
  return element;
}
