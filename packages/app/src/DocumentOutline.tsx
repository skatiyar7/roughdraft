import type { Editor } from "@tiptap/react";
import {
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  ListTree,
  Pin,
  PinOff,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type DocumentHeading,
  getDocumentHeadings,
  getFoldedHeadings,
  revealPosition,
  setAllFolds,
} from "./heading-folds";
import { cn } from "./lib/utils";

interface DocumentOutlineProps {
  editor: Editor | null;
}

const ACTIVE_LINE = 96;
const PINNED_KEY = "roughdraft:outline-pinned";

// Storage can be unavailable (private windows, tests); pinning then lasts
// only as long as the page.
function readPinned() {
  try {
    return window.localStorage.getItem(PINNED_KEY) === "1";
  } catch {
    return false;
  }
}

function writePinned(pinned: boolean) {
  try {
    window.localStorage.setItem(PINNED_KEY, pinned ? "1" : "0");
  } catch {
    // Not remembered.
  }
}

function readHeadings(editor: Editor | null): DocumentHeading[] {
  if (!editor || editor.isDestroyed) return [];
  return getDocumentHeadings(editor.state.doc);
}

function headingElement(editor: Editor, pos: number): HTMLElement | null {
  try {
    const node = editor.view.nodeDOM(pos);
    return node instanceof HTMLElement ? node : null;
  } catch {
    return null;
  }
}

/**
 * The document's headings, floating at the top of the comment rail. Closed,
 * it is one small line naming the current section, so it takes no room from
 * the comment cards; open, it lays a list over the rail.
 */
export function DocumentOutline({ editor }: DocumentOutlineProps) {
  const [headings, setHeadings] = useState<DocumentHeading[]>(() =>
    readHeadings(editor),
  );
  const [foldedCount, setFoldedCount] = useState(0);
  const [activePos, setActivePos] = useState<number | null>(null);
  const [pinned, setPinned] = useState(readPinned);
  const [open, setOpen] = useState(pinned);
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!editor) return;
    const refresh = () => {
      setHeadings((current) => {
        const next = readHeadings(editor);
        const same =
          current.length === next.length &&
          current.every(
            (heading, index) =>
              heading.pos === next[index].pos &&
              heading.level === next[index].level &&
              heading.text === next[index].text,
          );
        return same ? current : next;
      });
      setFoldedCount(getFoldedHeadings(editor.state).length);
    };
    refresh();
    editor.on("transaction", refresh);
    return () => {
      editor.off("transaction", refresh);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor || headings.length === 0) return;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      let current: number | null = null;
      for (const heading of headings) {
        const element = headingElement(editor, heading.pos);
        if (!element || element.getClientRects().length === 0) continue;
        if (element.getBoundingClientRect().top <= ACTIVE_LINE) {
          current = heading.pos;
        } else {
          break;
        }
      }
      setActivePos(current ?? headings[0]?.pos ?? null);
    };
    const schedule = () => {
      if (frame == null) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame != null) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [editor, headings]);

  // Keep the current section visible in the list, without scrolling the page.
  useEffect(() => {
    const nav = navRef.current;
    if (!open || !nav || activePos == null) return;
    const item = nav.querySelector<HTMLElement>(
      `[data-outline-pos="${activePos}"]`,
    );
    if (!item) return;
    const top = item.offsetTop - nav.offsetTop;
    if (top < nav.scrollTop) {
      nav.scrollTop = top;
    } else if (top + item.offsetHeight > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = top + item.offsetHeight - nav.clientHeight;
    }
  }, [open, activePos]);

  useEffect(() => {
    if (!open || pinned) return;
    const handlePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointer, true);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer, true);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, pinned]);

  const togglePinned = useCallback(() => {
    setPinned((current) => {
      writePinned(!current);
      return !current;
    });
    setOpen(true);
  }, []);

  const jumpTo = useCallback(
    (pos: number) => {
      if (!editor) return;
      revealPosition(editor.state, editor.view.dispatch, pos);
      requestAnimationFrame(() => {
        headingElement(editor, pos)?.scrollIntoView({
          block: "start",
          behavior: "smooth",
        });
      });
      setActivePos(pos);
      if (!pinned) setOpen(false);
    },
    [editor, pinned],
  );

  const foldAll = useCallback(
    (collapse: boolean) => {
      if (!editor) return;
      setAllFolds(editor.state, editor.view.dispatch, collapse);
    },
    [editor],
  );

  if (!editor || headings.length < 2) return null;

  const active = headings.find((heading) => heading.pos === activePos);
  const minLevel = Math.min(...headings.map((heading) => heading.level));

  return (
    <div className="pointer-events-none sticky top-3 z-30 h-0">
      <div
        ref={rootRef}
        data-testid="document-outline"
        className="pointer-events-auto ml-auto w-fit max-w-full"
      >
        <button
          type="button"
          onClick={() => {
            if (pinned) return;
            setOpen((value) => !value);
          }}
          aria-expanded={open}
          title={pinned ? "Outline (pinned)" : "Outline"}
          className={cn(
            "ml-auto flex h-7 max-w-full items-center gap-1.5 rounded-full border border-stone-200/80 bg-card/85 px-2.5 text-xs text-stone-600 shadow-sm backdrop-blur transition hover:text-stone-900 dark:border-slate-700 dark:text-slate-300 dark:hover:text-slate-100",
            open && "text-stone-900 dark:text-slate-100",
          )}
        >
          <ListTree className="size-3.5 shrink-0" />
          <span className="max-w-[13rem] truncate">
            {active?.text ?? "Outline"}
          </span>
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 transition-transform",
              open && "rotate-180",
            )}
          />
        </button>
        {open ? (
          <div className="mt-1.5 w-[var(--review-rail-width,19rem)] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-stone-200 bg-card shadow-[0_16px_40px_rgba(57,47,38,0.16)] dark:border-slate-700 dark:shadow-[0_16px_40px_rgba(0,0,0,0.45)]">
            <div className="flex items-center justify-between border-b border-stone-200/70 px-3 py-1.5 dark:border-slate-700">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-stone-500 dark:text-slate-400">
                Outline
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={togglePinned}
                  aria-pressed={pinned}
                  aria-label={pinned ? "Unpin outline" : "Pin outline"}
                  title={pinned ? "Unpin" : "Pin open"}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-md text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100",
                    pinned &&
                      "bg-stone-100 text-stone-900 dark:bg-slate-700 dark:text-white",
                  )}
                >
                  {pinned ? (
                    <PinOff className="size-3.5" />
                  ) : (
                    <Pin className="size-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => foldAll(true)}
                  title="Collapse all sections"
                  className="flex size-6 items-center justify-center rounded-md text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100"
                >
                  <ChevronsDownUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => foldAll(false)}
                  disabled={foldedCount === 0}
                  title="Expand all sections"
                  className="flex size-6 items-center justify-center rounded-md text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100"
                >
                  <ChevronsUpDown className="size-3.5" />
                </button>
              </div>
            </div>
            <nav
              ref={navRef}
              className={cn(
                "overflow-y-auto py-1",
                // Pinned, it stays shorter so more of the comments show.
                pinned ? "max-h-[40vh]" : "max-h-[min(60vh,32rem)]",
              )}
            >
              {headings.map((heading) => (
                <button
                  key={heading.pos}
                  data-outline-pos={heading.pos}
                  type="button"
                  onClick={() => jumpTo(heading.pos)}
                  className={cn(
                    "block w-full truncate py-1 pr-3 text-left text-[13px] leading-5 transition hover:bg-stone-100 dark:hover:bg-slate-700/60",
                    heading.level === minLevel
                      ? "font-medium text-stone-800 dark:text-slate-100"
                      : "text-stone-600 dark:text-slate-300",
                    heading.pos === activePos &&
                      "bg-stone-100/80 text-stone-950 dark:bg-slate-700/50 dark:text-white",
                  )}
                  style={{
                    paddingLeft: `${0.75 + (heading.level - minLevel) * 0.85}rem`,
                  }}
                  title={heading.text}
                >
                  {heading.text}
                </button>
              ))}
            </nav>
          </div>
        ) : null}
      </div>
    </div>
  );
}
