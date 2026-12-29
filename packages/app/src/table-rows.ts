import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  type EditorState,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";

/**
 * Moving, adding and deleting table rows. The header row stays where it is:
 * a Markdown table cannot do without one. These change the table directly;
 * CriticMarkup has no way to suggest a row move.
 */

export interface TableRowRef {
  /** Position of the table node. */
  tablePos: number;
  /** Row number within the table; 0 is the first row. */
  index: number;
}

type Dispatch = (tr: Transaction) => void;

export function getRowRefAt(
  doc: ProseMirrorNode,
  pos: number,
): TableRowRef | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name !== "tableRow") continue;
    return {
      tablePos: $pos.before(depth - 1),
      index: $pos.index(depth - 1),
    };
  }
  return null;
}

export function getTable(doc: ProseMirrorNode, tablePos: number) {
  const table = doc.nodeAt(tablePos);
  return table?.type.name === "table" ? table : null;
}

/** How many rows at the top are header rows. */
function headerRowCount(table: ProseMirrorNode) {
  let count = 0;
  while (count < table.childCount) {
    const row = table.child(count);
    if (row.firstChild?.type.name !== "tableHeader") break;
    count++;
  }
  return count;
}

/** The first and last row numbers that can be moved or deleted. */
export function getBodyRowRange(doc: ProseMirrorNode, tablePos: number) {
  const table = getTable(doc, tablePos);
  if (!table) return null;
  const first = headerRowCount(table);
  return { first, last: table.childCount - 1 };
}

export function isBodyRow(doc: ProseMirrorNode, row: TableRowRef) {
  const range = getBodyRowRange(doc, row.tablePos);
  return !!range && row.index >= range.first && row.index <= range.last;
}

function rowStart(table: ProseMirrorNode, tablePos: number, index: number) {
  let pos = tablePos + 1;
  for (let i = 0; i < index; i++) pos += table.child(i).nodeSize;
  return pos;
}

/** Puts the cursor in the first cell of a row. */
function selectRow(tr: Transaction, tablePos: number, index: number) {
  const table = getTable(tr.doc, tablePos);
  if (!table) return;
  const start = rowStart(table, tablePos, index);
  tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)));
}

export function moveRow(
  state: EditorState,
  dispatch: Dispatch,
  row: TableRowRef,
  to: number,
): boolean {
  const range = getBodyRowRange(state.doc, row.tablePos);
  const table = getTable(state.doc, row.tablePos);
  if (!range || !table || !isBodyRow(state.doc, row)) return false;
  const target = Math.max(range.first, Math.min(range.last, to));
  if (target === row.index) return false;

  const node = table.child(row.index);
  const from = rowStart(table, row.tablePos, row.index);
  const tr = state.tr.delete(from, from + node.nodeSize);
  const without = getTable(tr.doc, row.tablePos);
  if (!without) return false;
  tr.insert(rowStart(without, row.tablePos, target), node);
  selectRow(tr, row.tablePos, target);
  dispatch(tr.scrollIntoView());
  return true;
}

export function deleteRow(
  state: EditorState,
  dispatch: Dispatch,
  row: TableRowRef,
): boolean {
  const table = getTable(state.doc, row.tablePos);
  if (!table || !isBodyRow(state.doc, row) || table.childCount < 2) {
    return false;
  }
  const from = rowStart(table, row.tablePos, row.index);
  const tr = state.tr.delete(from, from + table.child(row.index).nodeSize);
  selectRow(tr, row.tablePos, Math.min(row.index, table.childCount - 2));
  dispatch(tr);
  return true;
}

/** Inserts an empty body row so that it becomes row number `index`. */
export function insertRow(
  state: EditorState,
  dispatch: Dispatch,
  tablePos: number,
  index: number,
): boolean {
  const table = getTable(state.doc, tablePos);
  const range = getBodyRowRange(state.doc, tablePos);
  if (!table || !range) return false;
  const at = Math.max(range.first, Math.min(table.childCount, index));
  const { schema } = state;
  // Copy column widths and alignment from a neighbouring row.
  const model = table.child(Math.min(at, table.childCount - 1));
  const cells: ProseMirrorNode[] = [];
  model.forEach((cell) => {
    const filled = schema.nodes.tableCell.createAndFill(cell.attrs);
    if (filled) cells.push(filled);
  });
  const tr = state.tr.insert(
    rowStart(table, tablePos, at),
    schema.nodes.tableRow.create(null, cells),
  );
  selectRow(tr, tablePos, at);
  dispatch(tr.scrollIntoView());
  return true;
}

/** Adds the ids of the comments and suggestions inside `node`. */
export function collectNoteIds(node: ProseMirrorNode, ids: Set<string>) {
  node.descendants((child) => {
    for (const mark of child.marks) {
      if (mark.type.name === "commentRef") {
        for (const id of mark.attrs.commentIds ?? []) ids.add(String(id));
      }
      if (mark.type.name === "criticChange" && mark.attrs.changeId) {
        ids.add(String(mark.attrs.changeId));
      }
    }
  });
}

/** Comments and suggestions that would go if the row were deleted. */
export function countRowNotes(doc: ProseMirrorNode, row: TableRowRef) {
  const ids = new Set<string>();
  const node = getTable(doc, row.tablePos)?.maybeChild(row.index);
  if (node) collectNoteIds(node, ids);
  return ids.size;
}

/** Option-Up and Option-Down move the row the cursor is in. */
export const TableRowKeys = Extension.create({
  name: "tableRowKeys",

  addKeyboardShortcuts() {
    const move = (step: number) => () => {
      const { state, view, isEditable } = this.editor;
      if (!isEditable) return false;
      const row = getRowRefAt(state.doc, state.selection.from);
      if (!row || !isBodyRow(state.doc, row)) return false;
      moveRow(state, view.dispatch, row, row.index + step);
      // Swallow the key at the ends too, so the cursor does not jump.
      return true;
    };
    return { "Alt-ArrowUp": move(-1), "Alt-ArrowDown": move(1) };
  },
});
