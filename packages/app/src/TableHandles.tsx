import type { Editor } from "@tiptap/react";
import { GripHorizontal, GripVertical } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "./lib/utils";
import { TableColumnMenu, TableRowMenu } from "./TableRowMenu";
import { getColumnCount, moveColumn } from "./table-columns";
import {
  getBodyRowRange,
  getRowRefAt,
  isBodyRow,
  moveRow,
  type TableRowRef,
} from "./table-rows";

interface TableHandlesProps {
  editor: Editor | null;
  enabled: boolean;
  suggesting: boolean;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

type Axis = "row" | "column";

interface Target {
  /** The row or column number, and its table. */
  ref: TableRowRef;
  /** The row, or a cell of the column. */
  element: HTMLElement;
  box: Box;
  /** The table's visible area. */
  frame: Box;
}

interface Drag {
  pointerId: number;
  start: number;
  moved: boolean;
  to: number;
}

const DRAG_THRESHOLD = 4;
const SCROLL_EDGE = 60;

function scrollParent(element: HTMLElement): HTMLElement | null {
  let current = element.parentElement;
  while (current) {
    const { overflowY } = getComputedStyle(current);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      current.scrollHeight > current.clientHeight
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return document.scrollingElement as HTMLElement | null;
}

/**
 * Grips for the table row and column under the pointer: one left of the row,
 * one above the column. Drag a grip to move it, or click it for move, insert
 * and delete. They sit outside the table, so they add no cells.
 */
export function TableHandles(props: TableHandlesProps) {
  return (
    <>
      <AxisHandle axis="row" {...props} />
      <AxisHandle axis="column" {...props} />
    </>
  );
}

function AxisHandle({
  axis,
  editor,
  enabled,
  suggesting,
}: TableHandlesProps & { axis: Axis }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropBox, setDropBox] = useState<Box | null>(null);

  // Boxes are relative to the editor's container, which the grip sits in.
  const boxOf = useCallback((element: Element): Box => {
    const origin = rootRef.current?.parentElement?.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top - (origin?.top ?? 0),
      left: rect.left - (origin?.left ?? 0),
      width: rect.width,
      height: rect.height,
    };
  }, []);

  const targetFor = useCallback(
    (element: HTMLElement): Target | null => {
      if (!editor || editor.isDestroyed) return null;
      const tableRow = element.closest("tr");
      if (!tableRow) return null;
      let row: TableRowRef | null = null;
      try {
        row = getRowRefAt(editor.state.doc, editor.view.posAtDOM(tableRow, 0));
      } catch {
        row = null;
      }
      if (!row) return null;
      const frame = boxOf(element.closest(".tableWrapper") ?? tableRow);
      if (axis === "row") {
        return { ref: row, element: tableRow, box: boxOf(tableRow), frame };
      }
      const cell = element.closest<HTMLTableCellElement>("td, th");
      if (!cell) return null;
      return {
        ref: { tablePos: row.tablePos, index: cell.cellIndex },
        element: cell,
        box: boxOf(cell),
        frame,
      };
    },
    [axis, editor, boxOf],
  );

  useEffect(() => {
    const container = rootRef.current?.parentElement;
    if (!container || !editor || !enabled) return;
    let hideTimer: number | undefined;
    const keep = () => window.clearTimeout(hideTimer);
    const handleMove = (event: MouseEvent) => {
      keep();
      if (dragRef.current || menuOpen) return;
      const element = event.target as HTMLElement;
      if (rootRef.current?.contains(element)) return;
      if (element.closest("tr")) setTarget(targetFor(element));
      else if (element.closest(".ProseMirror")) setTarget(null);
    };
    const handleLeave = () => {
      if (dragRef.current || menuOpen) return;
      // Time to cross the gap between the table and the grip.
      hideTimer = window.setTimeout(() => setTarget(null), 400);
    };
    // A wide table scrolling sideways moves the cells from under the grips.
    const handleScroll = () => {
      if (dragRef.current) return;
      setTarget(null);
      setMenuOpen(false);
    };
    container.addEventListener("mousemove", handleMove);
    container.addEventListener("mouseleave", handleLeave);
    container.addEventListener("scroll", handleScroll, true);
    return () => {
      keep();
      container.removeEventListener("mousemove", handleMove);
      container.removeEventListener("mouseleave", handleLeave);
      container.removeEventListener("scroll", handleScroll, true);
    };
  }, [editor, enabled, menuOpen, targetFor]);

  // Any edit can move or remove what the grip points at.
  useEffect(() => {
    if (!editor) return;
    const reset = ({
      transaction,
    }: {
      transaction: { docChanged: boolean };
    }) => {
      if (!transaction.docChanged) return;
      setTarget(null);
      setMenuOpen(false);
      setDropBox(null);
      dragRef.current = null;
    };
    editor.on("transaction", reset);
    return () => {
      editor.off("transaction", reset);
    };
  }, [editor]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer, true);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer, true);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  const cancelDrag = useCallback(() => {
    dragRef.current = null;
    setDropBox(null);
  }, []);

  // Where the dragged row or column would land for this pointer position.
  const aim = (point: number) => {
    const drag = dragRef.current;
    if (!drag || !target || !editor) return;
    const { tablePos, index: from } = target.ref;
    const isRow = axis === "row";
    const range = isRow
      ? getBodyRowRange(editor.state.doc, tablePos)
      : { first: 0, last: getColumnCount(editor.state.doc, tablePos) - 1 };
    // The rows of the table body, or the cells beside the dragged one.
    const items = target.element.parentElement?.children;
    if (!range || !items) return;
    let to = range.first;
    for (let index = range.first; index <= range.last; index++) {
      const rect = items[index]?.getBoundingClientRect();
      if (!rect) continue;
      const middle = isRow
        ? rect.top + rect.height / 2
        : rect.left + rect.width / 2;
      // Past the middle of a later one moves after it; past the middle of an
      // earlier one moves to the place after it.
      if (point > middle) to = index < from ? index + 1 : index;
    }
    drag.to = Math.min(to, range.last);
    const over = items[drag.to];
    if (!over || drag.to === from) {
      setDropBox(null);
      return;
    }
    const box = boxOf(over);
    const after = drag.to > from;
    const table = boxOf(target.element.closest("table") ?? target.element);
    setDropBox(
      isRow
        ? {
            top: (after ? box.top + box.height : box.top) - 1,
            left: target.frame.left,
            width: target.frame.width,
            height: 2,
          }
        : {
            top: table.top,
            left: (after ? box.left + box.width : box.left) - 1,
            width: 2,
            height: table.height,
          },
    );
  };

  // Near an edge of what is visible, scroll so that a long or wide table can
  // be dragged across.
  const autoScroll = (element: HTMLElement, point: number) => {
    if (axis === "row") {
      const scroller = scrollParent(element);
      if (point < SCROLL_EDGE) scroller?.scrollBy(0, -16);
      else if (point > window.innerHeight - SCROLL_EDGE) {
        scroller?.scrollBy(0, 16);
      }
      return;
    }
    const wrapper = element.closest<HTMLElement>(".tableWrapper");
    const rect = wrapper?.getBoundingClientRect();
    if (!wrapper || !rect) return;
    if (point < rect.left + SCROLL_EDGE) wrapper.scrollLeft -= 16;
    else if (point > rect.right - SCROLL_EDGE) wrapper.scrollLeft += 16;
  };

  const pointOf = (event: ReactPointerEvent) =>
    axis === "row" ? event.clientY : event.clientX;

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !target) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      start: pointOf(event),
      moved: false,
      to: target.ref.index,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || !target || !editor) return;
    const point = pointOf(event);
    if (!drag.moved && Math.abs(point - drag.start) < DRAG_THRESHOLD) return;
    // The header row stays put.
    if (axis === "row" && !isBodyRow(editor.state.doc, target.ref)) return;
    drag.moved = true;
    setMenuOpen(false);
    autoScroll(target.element, point);
    aim(point);
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    cancelDrag();
    if (!drag || !target || !editor) return;
    if (!drag.moved) {
      setMenuOpen((open) => !open);
      return;
    }
    const move = axis === "row" ? moveRow : moveColumn;
    move(editor.state, editor.view.dispatch, target.ref, drag.to);
  };

  // A column scrolled out of view has no grip.
  const center = target ? target.box.left + target.box.width / 2 : 0;
  const visible =
    axis === "row" ||
    (!!target &&
      center >= target.frame.left &&
      center <= target.frame.left + target.frame.width);
  const active = enabled && visible ? target : null;
  const grip = active
    ? axis === "row"
      ? {
          top: active.box.top + active.box.height / 2 - 12,
          left: active.frame.left - 22,
        }
      : { top: active.frame.top - 22, left: center - 12 }
    : null;

  return (
    <div ref={rootRef} data-testid={`table-${axis}-controls`}>
      {active && grip && editor ? (
        <>
          <button
            type="button"
            aria-label={`Table ${axis} actions`}
            aria-expanded={menuOpen}
            title={`Drag to move the ${axis}. Click for more.`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={cancelDrag}
            className={cn(
              "absolute z-20 flex cursor-grab touch-none items-center justify-center rounded-md border border-stone-200 bg-card text-stone-500 shadow-sm hover:text-stone-900 active:cursor-grabbing dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-100",
              axis === "row" ? "h-6 w-5" : "h-5 w-6",
            )}
            style={grip}
          >
            {axis === "row" ? (
              <GripVertical className="size-3.5" />
            ) : (
              <GripHorizontal className="size-3.5" />
            )}
          </button>
          {menuOpen ? (
            <div
              className="absolute z-30 w-60 rounded-xl border border-stone-200 bg-card p-1 shadow-[0_16px_40px_rgba(57,47,38,0.16)] dark:border-slate-700 dark:shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
              style={{ top: grip.top + 26, left: grip.left }}
            >
              {axis === "row" ? (
                <TableRowMenu
                  editor={editor}
                  row={active.ref}
                  suggesting={suggesting}
                  onDone={() => setMenuOpen(false)}
                />
              ) : (
                <TableColumnMenu
                  editor={editor}
                  column={active.ref}
                  suggesting={suggesting}
                  onDone={() => setMenuOpen(false)}
                />
              )}
            </div>
          ) : null}
        </>
      ) : null}
      {dropBox ? (
        <div
          className="pointer-events-none absolute z-20 rounded-full bg-sky-500"
          style={dropBox}
        />
      ) : null}
    </div>
  );
}
