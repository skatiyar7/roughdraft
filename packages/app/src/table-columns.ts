import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  type EditorState,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { collectNoteIds, getTable } from "./table-rows";

/**
 * Moving, adding and deleting table columns. As with rows, these change the
 * table directly. Markdown tables have no merged cells, so a column is the
 * cell at the same place in every row.
 */

export interface TableColumnRef {
  /** Position of the table node. */
  tablePos: number;
  /** Column number within the table; 0 is the first column. */
  index: number;
}

type Dispatch = (tr: Transaction) => void;

export function getColumnCount(doc: ProseMirrorNode, tablePos: number) {
  return getTable(doc, tablePos)?.firstChild?.childCount ?? 0;
}

function hasColumn(doc: ProseMirrorNode, column: TableColumnRef) {
  return (
    column.index >= 0 && column.index < getColumnCount(doc, column.tablePos)
  );
}

/** The position of cell `index` in a row that starts at `rowPos`. */
function cellStart(row: ProseMirrorNode, rowPos: number, index: number) {
  let pos = rowPos + 1;
  for (let i = 0; i < index; i++) pos += row.child(i).nodeSize;
  return pos;
}

/**
 * Runs `edit` on every row, last row first, so that the positions of the rows
 * still to be edited do not move.
 */
function eachRow(
  table: ProseMirrorNode,
  tablePos: number,
  edit: (row: ProseMirrorNode, rowPos: number) => void,
) {
  const rows: Array<[ProseMirrorNode, number]> = [];
  table.forEach((row, offset) => {
    rows.push([row, tablePos + 1 + offset]);
  });
  for (const [row, rowPos] of rows.reverse()) edit(row, rowPos);
}

/** Puts the cursor in the top cell of a column. */
function selectColumn(tr: Transaction, tablePos: number, index: number) {
  const row = getTable(tr.doc, tablePos)?.firstChild;
  if (!row) return;
  const pos = cellStart(row, tablePos + 1, index);
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
}

export function moveColumn(
  state: EditorState,
  dispatch: Dispatch,
  column: TableColumnRef,
  to: number,
): boolean {
  const table = getTable(state.doc, column.tablePos);
  if (!table || !hasColumn(state.doc, column)) return false;
  const last = getColumnCount(state.doc, column.tablePos) - 1;
  const target = Math.max(0, Math.min(last, to));
  if (target === column.index) return false;

  const tr = state.tr;
  eachRow(table, column.tablePos, (row, rowPos) => {
    const cell = row.child(column.index);
    const from = cellStart(row, rowPos, column.index);
    tr.delete(from, from + cell.nodeSize);
    const without = tr.doc.nodeAt(rowPos);
    if (without) tr.insert(cellStart(without, rowPos, target), cell);
  });
  selectColumn(tr, column.tablePos, target);
  dispatch(tr.scrollIntoView());
  return true;
}

export function deleteColumn(
  state: EditorState,
  dispatch: Dispatch,
  column: TableColumnRef,
): boolean {
  const table = getTable(state.doc, column.tablePos);
  const count = getColumnCount(state.doc, column.tablePos);
  if (!table || !hasColumn(state.doc, column) || count < 2) return false;

  const tr = state.tr;
  eachRow(table, column.tablePos, (row, rowPos) => {
    const from = cellStart(row, rowPos, column.index);
    tr.delete(from, from + row.child(column.index).nodeSize);
  });
  selectColumn(tr, column.tablePos, Math.min(column.index, count - 2));
  dispatch(tr);
  return true;
}

/** Inserts an empty column so that it becomes column number `index`. */
export function insertColumn(
  state: EditorState,
  dispatch: Dispatch,
  tablePos: number,
  index: number,
): boolean {
  const table = getTable(state.doc, tablePos);
  if (!table) return false;
  const at = Math.max(0, Math.min(getColumnCount(state.doc, tablePos), index));

  const tr = state.tr;
  eachRow(table, tablePos, (row, rowPos) => {
    // A header row gets a header cell.
    const type = row.firstChild?.type;
    const cell = type?.createAndFill();
    if (cell) tr.insert(cellStart(row, rowPos, at), cell);
  });
  selectColumn(tr, tablePos, at);
  dispatch(tr.scrollIntoView());
  return true;
}

/** Comments and suggestions that would go if the column were deleted. */
export function countColumnNotes(doc: ProseMirrorNode, column: TableColumnRef) {
  const ids = new Set<string>();
  getTable(doc, column.tablePos)?.forEach((row) => {
    const cell = row.maybeChild(column.index);
    if (cell) collectNoteIds(cell, ids);
  });
  return ids.size;
}
