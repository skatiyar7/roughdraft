import type { Editor } from "@tiptap/react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "./lib/utils";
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
  const [confirming, setConfirming] = useState(false);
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
        <Item
          icon={<Trash2 className="size-3.5" />}
          destructive
          onClick={() => {
            // A second click when the row holds review notes.
            if (notes > 0 && !confirming) {
              setConfirming(true);
              return;
            }
            run(() => deleteRow(state, view.dispatch, row))();
          }}
        >
          {confirming
            ? `Delete with ${notes} comment${notes === 1 ? "" : "s"}/edit${notes === 1 ? "" : "s"}?`
            : "Delete row"}
        </Item>
      ) : null}
      {suggesting ? (
        <div className="px-3 pt-1 pb-0.5 text-[12px] leading-4 text-stone-500 dark:text-slate-400">
          Row changes apply directly, not as suggestions. Undo: ⌘Z
        </div>
      ) : null}
    </div>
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
