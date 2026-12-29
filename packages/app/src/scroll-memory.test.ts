import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPlace, readPlace, rememberScroll } from "./scroll-memory";

/** Three 100 px blocks in a container whose top is at 0. jsdom has no layout. */
function makeDocument(blockCount = 3) {
  const container = document.createElement("div");
  const editor = document.createElement("div");
  editor.className = "ProseMirror";
  container.appendChild(editor);
  document.body.appendChild(container);
  container.getBoundingClientRect = () => new DOMRect(0, 0, 500, 200);
  for (let index = 0; index < blockCount; index++) {
    const block = document.createElement("p");
    block.getBoundingClientRect = () =>
      new DOMRect(0, index * 100 - container.scrollTop, 500, 100);
    editor.appendChild(block);
  }
  return container;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("scroll memory", () => {
  it("reads the block at the top and puts it back there", () => {
    const container = makeDocument();
    container.scrollTop = 130;
    const place = readPlace(container);
    expect(place).toEqual({ block: 1, offset: -30 });
    container.scrollTop = 0;
    if (place) applyPlace(container, place);
    expect(container.scrollTop).toBe(130);
  });

  it("restores a saved place the next time the document is shown", () => {
    const first = makeDocument();
    const stop = rememberScroll(first, "/a.md", { restore: true });
    first.scrollTop = 130;
    first.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(300);
    stop();

    const second = makeDocument();
    const stopSecond = rememberScroll(second, "/a.md", { restore: true });
    expect(second.scrollTop).toBe(130);
    stopSecond();
  });

  it("does not overwrite the place while the text is still loading", () => {
    window.localStorage.setItem(
      "roughdraft:scroll",
      JSON.stringify({ "/a.md": { block: 2, offset: 0 } }),
    );
    const container = makeDocument(0);
    const stop = rememberScroll(container, "/a.md", { restore: true });
    container.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(300);
    expect(window.localStorage.getItem("roughdraft:scroll")).toContain(
      '"block":2',
    );
    stop();
  });

  it("leaves the reader where they moved to", () => {
    window.localStorage.setItem(
      "roughdraft:scroll",
      JSON.stringify({ "/a.md": { block: 2, offset: 0 } }),
    );
    const container = makeDocument();
    const stop = rememberScroll(container, "/a.md", { restore: true });
    window.dispatchEvent(new Event("wheel"));
    container.scrollTop = 10;
    vi.advanceTimersByTime(2000);
    expect(container.scrollTop).toBe(10);
    stop();
  });
});
