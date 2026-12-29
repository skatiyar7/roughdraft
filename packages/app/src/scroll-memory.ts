/**
 * Remembers where each document was being read, across reloads and relaunches.
 *
 * The place is stored as "which block is at the top, and how far down it",
 * not as a pixel offset, so it survives a change of width or font size.
 */

const STORAGE_KEY = "roughdraft:scroll";
const MAX_DOCUMENTS = 200;
const BLOCKS = ".ProseMirror > *";
const SAVE_DELAY = 200;
const RETRY_DELAY = 100;
const MAX_TRIES = 50;
// Layout settles after the first paint: fonts, view options, comment cards.
const SETTLE_DELAYS = [150, 500, 1200];

export interface ReadingPlace {
  block: number;
  offset: number;
}

function readAll(): Record<string, ReadingPlace> {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
}

function write(key: string, place: ReadingPlace) {
  const all = readAll();
  // Re-inserting keeps the newest last, so the oldest is dropped first.
  delete all[key];
  all[key] = place;
  const keys = Object.keys(all);
  for (const old of keys.slice(0, keys.length - MAX_DOCUMENTS)) delete all[old];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Not remembered.
  }
}

/** The first block that reaches below the top of the scrolling area. */
export function readPlace(container: HTMLElement): ReadingPlace | null {
  const top = container.getBoundingClientRect().top;
  const blocks = container.querySelectorAll<HTMLElement>(BLOCKS);
  for (let block = 0; block < blocks.length; block++) {
    const rect = blocks[block].getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > top) {
      return { block, offset: Math.round(rect.top - top) };
    }
  }
  return null;
}

export function applyPlace(container: HTMLElement, place: ReadingPlace) {
  const blocks = container.querySelectorAll<HTMLElement>(BLOCKS);
  const element = blocks[Math.min(place.block, blocks.length - 1)];
  if (!element) return false;
  const delta =
    element.getBoundingClientRect().top -
    container.getBoundingClientRect().top -
    place.offset;
  container.scrollTop += delta;
  return true;
}

/**
 * Restores the document's place once its text is on screen, then keeps it up
 * to date. Returns a function that stops.
 */
export function rememberScroll(
  container: HTMLElement,
  key: string,
  options: { restore: boolean },
): () => void {
  const place = options.restore ? readAll()[key] : undefined;
  const timers = new Set<number>();
  let saveTimer: number | null = null;
  let restoring = !!place;
  let tries = 0;

  const later = (run: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      run();
    }, delay);
    timers.add(timer);
  };

  const save = () => {
    saveTimer = null;
    const current = readPlace(container);
    if (current) write(key, current);
  };
  const flush = () => {
    if (saveTimer == null) return;
    window.clearTimeout(saveTimer);
    save();
  };
  const handleScroll = () => {
    // The document's own loading must not overwrite the stored place.
    if (restoring || saveTimer != null) return;
    saveTimer = window.setTimeout(save, SAVE_DELAY);
  };
  // The reader moving takes over from any restore still settling.
  const takeOver = () => {
    restoring = false;
    for (const timer of timers) window.clearTimeout(timer);
    timers.clear();
  };

  const restore = () => {
    if (!restoring || !place) return;
    if (!applyPlace(container, place)) {
      tries += 1;
      if (tries < MAX_TRIES) later(restore, RETRY_DELAY);
      else restoring = false;
      return;
    }
    for (const delay of SETTLE_DELAYS) {
      later(() => {
        applyPlace(container, place);
        if (delay === SETTLE_DELAYS.at(-1)) restoring = false;
      }, delay);
    }
  };

  // A background tab has no reliable layout; restore when it is first shown.
  const restoreWhenVisible = () => {
    if (document.visibilityState === "hidden") return;
    document.removeEventListener("visibilitychange", restoreWhenVisible);
    restore();
  };

  const userEvents = ["wheel", "pointerdown", "keydown", "touchstart"];
  for (const name of userEvents) {
    window.addEventListener(name, takeOver, { capture: true, passive: true });
  }
  container.addEventListener("scroll", handleScroll, { passive: true });
  window.addEventListener("pagehide", flush);
  if (place) {
    document.addEventListener("visibilitychange", restoreWhenVisible);
    restoreWhenVisible();
  }

  return () => {
    // On a change of document the old text is already gone, so only drop a
    // pending save.
    if (saveTimer != null) window.clearTimeout(saveTimer);
    takeOver();
    for (const name of userEvents) {
      window.removeEventListener(name, takeOver, { capture: true });
    }
    container.removeEventListener("scroll", handleScroll);
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", restoreWhenVisible);
  };
}
