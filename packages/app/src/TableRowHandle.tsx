import type { Editor } from "@tiptap/react";
import { GripVertical } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { TableRowMenu } from "./TableRowMenu";
import {
  getBodyRowRange,
  getRowRefAt,
  isBodyRow,
  moveRow,
  type TableRowRef,
} from "./table-rows";

interface TableRowHandleProps {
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

interface Target {
  row: TableRowRef;
  element: HTMLTableRowElement;
  box: Box;
}

interface Drag {
  pointerId: number;
  startY: number;
  lastY: number;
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
 * A grip beside the table row under the pointer. Drag it to move the row, or
 * click it for move, insert and delete. It sits outside the table, so it adds
 * no column and stays put when a wide table scrolls sideways.
 */
export function TableRowHandle({
  editor,
  enabled,
  suggesting,
}: TableRowHandleProps) {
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
    (element: HTMLTableRowElement): Target | null => {
      if (!editor || editor.isDestroyed) return null;
      let row: TableRowRef | null = null;
      try {
        row = getRowRefAt(editor.state.doc, editor.view.posAtDOM(element, 0));
      } catch {
        row = null;
      }
      if (!row) return null;
      const table = element.closest(".tableWrapper") ?? element;
      const box = boxOf(element);
      return { row, element, box: { ...box, left: boxOf(table).left } };
    },
    [editor, boxOf],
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
      const row = element.closest("tr");
      if (row) setTarget(targetFor(row));
      else if (element.closest(".ProseMirror")) setTarget(null);
    };
    const handleLeave = () => {
      if (dragRef.current || menuOpen) return;
      // Time to cross the gap between the table and the grip.
      hideTimer = window.setTimeout(() => setTarget(null), 400);
    };
    container.addEventListener("mousemove", handleMove);
    container.addEventListener("mouseleave", handleLeave);
    return () => {
      keep();
      container.removeEventListener("mousemove", handleMove);
      container.removeEventListener("mouseleave", handleLeave);
    };
  }, [editor, enabled, menuOpen, targetFor]);

  // Any edit can move or remove the row the grip points at.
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

  // Where the dragged row would land for a pointer at this height.
  const aim = (clientY: number) => {
    const drag = dragRef.current;
    if (!drag || !target || !editor) return;
    const range = getBodyRowRange(editor.state.doc, target.row.tablePos);
    const rows = target.element.parentElement?.children;
    if (!range || !rows) return;
    let to = range.first;
    for (let index = range.first; index <= range.last; index++) {
      const rect = rows[index]?.getBoundingClientRect();
      if (rect && clientY > rect.top + rect.height / 2) {
        // Past the middle of a lower row moves after it; past the middle of
        // a higher row moves to the place after it.
        to = index < target.row.index ? index + 1 : index;
      }
    }
    drag.to = Math.min(to, range.last);
    const over = rows[drag.to];
    if (!over || drag.to === target.row.index) {
      setDropBox(null);
      return;
    }
    const box = boxOf(over);
    setDropBox({
      top: drag.to > target.row.index ? box.top + box.height : box.top,
      left: target.box.left,
      width: target.element.closest(".tableWrapper")?.clientWidth ?? box.width,
      height: 2,
    });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !target) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      moved: false,
      to: target.row.index,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || !target || !editor) return;
    if (!drag.moved && Math.abs(event.clientY - drag.startY) < DRAG_THRESHOLD) {
      return;
    }
    if (!isBodyRow(editor.state.doc, target.row)) return;
    drag.moved = true;
    drag.lastY = event.clientY;
    setMenuOpen(false);
    const scroller = scrollParent(target.element);
    if (event.clientY < SCROLL_EDGE) scroller?.scrollBy(0, -16);
    else if (event.clientY > window.innerHeight - SCROLL_EDGE) {
      scroller?.scrollBy(0, 16);
    }
    aim(event.clientY);
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    cancelDrag();
    if (!drag || !target || !editor) return;
    if (!drag.moved) {
      setMenuOpen((open) => !open);
      return;
    }
    moveRow(editor.state, editor.view.dispatch, target.row, drag.to);
  };

  const active = enabled ? target : null;

  return (
    <div ref={rootRef} data-testid="table-row-controls">
      {active && editor ? (
        <>
          <button
            type="button"
            aria-label="Table row actions"
            aria-expanded={menuOpen}
            title="Drag to move the row. Click for more."
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={cancelDrag}
            className="absolute z-20 flex h-6 w-5 cursor-grab touch-none items-center justify-center rounded-md border border-stone-200 bg-card text-stone-500 shadow-sm hover:text-stone-900 active:cursor-grabbing dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-100"
            style={{
              top: active.box.top + active.box.height / 2 - 12,
              left: active.box.left - 22,
            }}
          >
            <GripVertical className="size-3.5" />
          </button>
          {menuOpen ? (
            <div
              className="absolute z-30 w-60 rounded-xl border border-stone-200 bg-card p-1 shadow-[0_16px_40px_rgba(57,47,38,0.16)] dark:border-slate-700 dark:shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
              style={{
                top: active.box.top + active.box.height / 2 + 14,
                left: active.box.left - 22,
              }}
            >
              <TableRowMenu
                editor={editor}
                row={active.row}
                suggesting={suggesting}
                onDone={() => setMenuOpen(false)}
              />
            </div>
          ) : null}
        </>
      ) : null}
      {dropBox ? (
        <div
          className="pointer-events-none absolute z-20 rounded-full bg-sky-500"
          style={{
            top: dropBox.top - 1,
            left: dropBox.left,
            width: dropBox.width,
            height: dropBox.height,
          }}
        />
      ) : null}
    </div>
  );
}
