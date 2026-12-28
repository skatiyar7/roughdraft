import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import { createEditorExtensions } from "./editor-extensions";
import {
  getDocumentHeadings,
  getFoldedHeadings,
  getSectionRange,
  headingFoldsPluginKey,
  revealPosition,
  setAllFolds,
} from "./heading-folds";

const html = [
  "<h1>Title</h1>",
  "<p>intro</p>",
  "<h2>One</h2>",
  "<p>one body</p>",
  "<h3>One A</h3>",
  "<p>one a body</p>",
  "<h2>Two</h2>",
  "<p>two body</p>",
].join("");

let editor: Editor | null = null;

function createTestEditor() {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: createEditorExtensions(""),
    content: html,
  });
  return editor;
}

function headingPos(current: Editor, text: string) {
  const heading = getDocumentHeadings(current.state.doc).find(
    (item) => item.text === text,
  );
  if (!heading) throw new Error(`no heading ${text}`);
  return heading.pos;
}

function toggle(current: Editor, text: string) {
  current.view.dispatch(
    current.state.tr.setMeta(headingFoldsPluginKey, {
      type: "toggle",
      pos: headingPos(current, text),
    }),
  );
}

function hiddenText(current: Editor) {
  return [...current.view.dom.querySelectorAll(".rd-folded")].map(
    (element) => element.textContent,
  );
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("heading folds", () => {
  it("lists top-level headings with their levels", () => {
    const current = createTestEditor();
    expect(
      getDocumentHeadings(current.state.doc).map((h) => [h.level, h.text]),
    ).toEqual([
      [1, "Title"],
      [2, "One"],
      [3, "One A"],
      [2, "Two"],
    ]);
  });

  it("ends a section at the next heading of the same or higher level", () => {
    const current = createTestEditor();
    const doc = current.state.doc;
    const one = getSectionRange(doc, headingPos(current, "One"));
    const two = headingPos(current, "Two");
    expect(one?.to).toBe(two);
    const title = getSectionRange(doc, headingPos(current, "Title"));
    expect(title?.to).toBe(doc.content.size);
  });

  it("hides a folded section and nothing else", () => {
    const current = createTestEditor();
    toggle(current, "One");
    expect(hiddenText(current)).toEqual(["one body", "One A", "one a body"]);
    toggle(current, "One");
    expect(hiddenText(current)).toEqual([]);
  });

  it("opens a section when the cursor moves into it", () => {
    const current = createTestEditor();
    toggle(current, "One");
    const inside = headingPos(current, "One A") + 2;
    current.view.dispatch(
      current.state.tr.setSelection(
        TextSelection.create(current.state.doc, inside),
      ),
    );
    expect(getFoldedHeadings(current.state)).toEqual([]);
  });

  it("reveals only the folds that hide a position", () => {
    const current = createTestEditor();
    setAllFolds(current.state, current.view.dispatch, true);
    expect(getFoldedHeadings(current.state)).toHaveLength(4);
    // Inside the paragraph under "One A".
    const inside =
      (getSectionRange(current.state.doc, headingPos(current, "One A"))?.from ??
        0) + 2;
    expect(revealPosition(current.state, current.view.dispatch, inside)).toBe(
      true,
    );
    // Title, One and One A hid it; Two did not.
    expect(getFoldedHeadings(current.state)).toEqual([
      headingPos(current, "Two"),
    ]);
    expect(revealPosition(current.state, current.view.dispatch, inside)).toBe(
      false,
    );
  });

  it("keeps folds on their headings through edits above them", () => {
    const current = createTestEditor();
    toggle(current, "Two");
    current.commands.insertContentAt(1, "Big ");
    expect(getFoldedHeadings(current.state)).toEqual([
      headingPos(current, "Two"),
    ]);
    expect(current.getText()).toContain("Big Title");
  });
});
