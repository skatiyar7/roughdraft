import type { Editor } from "@tiptap/react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Plus,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "./lib/utils";
import {
  countColumnNotes,
  deleteColumn,
  getColumnCount,
  insertColumn,
  moveColumn,
  type TableColumnRef,
} from "./table-columns";
import {
  countRowNotes,
  deleteRow,
  getBodyRowRange,
  insertRow,
  isBodyRow,
  moveRow,
  type TableRowRef,
} from "./table-rows";

interface TableRowMenuProps {
  editor: Editor;
  row: TableRowRef;
  /** Say that row changes are not recorded as suggestions. */
  suggesting: boolean;
  onDone: () => void;
}

/** The row actions, shared by the row handle and the right-click menu. */
export function TableRowMenu({
  editor,
  row,
  suggesting,
  onDone,
}: TableRowMenuProps) {
  const range = getBodyRowRange(editor.state.doc, row.tablePos);
  if (!range) return null;
  const body = isBodyRow(editor.state.doc, row);
  const notes = body ? countRowNotes(editor.state.doc, row) : 0;

  const run = (action: () => void) => () => {
    action();
    editor.commands.focus(undefined, { scrollIntoView: false });
    onDone();
  };
  const { state, view } = editor;

  return (
    <div data-testid="table-row-menu">
      {body ? (
        <>
          <Item
            icon={<ArrowUp className="size-3.5" />}
            hint="⌥↑"
            disabled={row.index <= range.first}
            onClick={run(() =>
              moveRow(state, view.dispatch, row, row.index - 1),
            )}
          >
            Move row up
          </Item>
          <Item
            icon={<ArrowDown className="size-3.5" />}
            hint="⌥↓"
            disabled={row.index >= range.last}
            onClick={run(() =>
              moveRow(state, view.dispatch, row, row.index + 1),
            )}
          >
            Move row down
          </Item>
          <Item
            icon={<Plus className="size-3.5" />}
            onClick={run(() =>
              insertRow(state, view.dispatch, row.tablePos, row.index),
            )}
          >
            Insert row above
          </Item>
        </>
      ) : null}
      <Item
        icon={<Plus className="size-3.5" />}
        onClick={run(() =>
          insertRow(state, view.dispatch, row.tablePos, row.index + 1),
        )}
      >
        Insert row below
      </Item>
      {body ? (
        <DeleteItem
          label="Delete row"
          notes={notes}
          onDelete={run(() => deleteRow(state, view.dispatch, row))}
        />
      ) : null}
      {suggesting ? <DirectNote /> : null}
    </div>
  );
}

interface TableColumnMenuProps {
  editor: Editor;
  column: TableColumnRef;
  suggesting: boolean;
  onDone: () => void;
}

/** The column actions, shared by the column handle and the right-click menu. */
export function TableColumnMenu({
  editor,
  column,
  suggesting,
  onDone,
}: TableColumnMenuProps) {
  const count = getColumnCount(editor.state.doc, column.tablePos);
  if (!count) return null;
  const { state, view } = editor;
  const run = (action: () => void) => () => {
    action();
    editor.commands.focus(undefined, { scrollIntoView: false });
    onDone();
  };

  return (
    <div data-testid="table-column-menu">
      <Item
        icon={<ArrowLeft className="size-3.5" />}
        disabled={column.index <= 0}
        onClick={run(() =>
          moveColumn(state, view.dispatch, column, column.index - 1),
        )}
      >
        Move column left
      </Item>
      <Item
        icon={<ArrowRight className="size-3.5" />}
        disabled={column.index >= count - 1}
        onClick={run(() =>
          moveColumn(state, view.dispatch, column, column.index + 1),
        )}
      >
        Move column right
      </Item>
      <Item
        icon={<Plus className="size-3.5" />}
        onClick={run(() =>
          insertColumn(state, view.dispatch, column.tablePos, column.index),
        )}
      >
        Insert column left
      </Item>
      <Item
        icon={<Plus className="size-3.5" />}
        onClick={run(() =>
          insertColumn(state, view.dispatch, column.tablePos, column.index + 1),
        )}
      >
        Insert column right
      </Item>
      {count > 1 ? (
        <DeleteItem
          label="Delete column"
          notes={countColumnNotes(state.doc, column)}
          onDelete={run(() => deleteColumn(state, view.dispatch, column))}
        />
      ) : null}
      {suggesting ? <DirectNote /> : null}
    </div>
  );
}

function DirectNote() {
  return (
    <div className="px-3 pt-1 pb-0.5 text-[12px] leading-4 text-stone-500 dark:text-slate-400">
      Table changes apply directly, not as suggestions. Undo: ⌘Z
    </div>
  );
}

/** Delete, with a second click when the cells hold review notes. */
function DeleteItem({
  label,
  notes,
  onDelete,
}: {
  label: string;
  notes: number;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Item
      icon={<Trash2 className="size-3.5" />}
      destructive
      onClick={() => {
        if (notes > 0 && !confirming) {
          setConfirming(true);
          return;
        }
        onDelete();
      }}
    >
      {confirming
        ? `Delete with ${notes} comment${notes === 1 ? "" : "s"}/edit${notes === 1 ? "" : "s"}?`
        : label}
    </Item>
  );
}

function Item({
  children,
  icon,
  hint,
  disabled,
  destructive,
  onClick,
}: {
  children: ReactNode;
  icon: ReactNode;
  hint?: string;
  disabled?: boolean;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      // Keep the editor's selection while the menu is used.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-40",
        destructive
          ? "text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-900/40"
          : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700",
      )}
    >
      {icon}
      <span className="flex-1">{children}</span>
      {hint ? (
        <span className="text-[12px] text-stone-400 dark:text-slate-500">
          {hint}
        </span>
      ) : null}
    </button>
  );
}
