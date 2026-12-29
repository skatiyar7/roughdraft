import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  criticMarkdownToEditorState,
  editorStateToCriticMarkdown,
} from "./critic-markup";
import { createEditorExtensions } from "./editor-extensions";
import {
  countColumnNotes,
  deleteColumn,
  insertColumn,
  moveColumn,
} from "./table-columns";
import {
  countRowNotes,
  deleteRow,
  getRowRefAt,
  insertRow,
  moveRow,
} from "./table-rows";

const markdown = [
  "| Name | Score |",
  "| --- | --- |",
  "| one | 1 |",
  "| {==two==}{>>check this<<}{#c1} | 2 |",
  "| three | 3 |",
  "",
].join("\n");

let editor: Editor | null = null;

function open() {
  const state = criticMarkdownToEditorState(markdown);
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: createEditorExtensions(""),
    content: state.doc,
  });
  const current = editor;
  const save = () =>
    editorStateToCriticMarkdown(current.getJSON(), state.comments, {
      frontmatter: state.frontmatter,
      endmatter: state.endmatter,
    });
  return { current, save };
}

function rowOf(current: Editor, text: string) {
  let found: number | null = null;
  current.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) found = pos;
  });
  if (found === null) throw new Error(`no text ${text}`);
  const row = getRowRefAt(current.state.doc, found);
  if (!row) throw new Error(`${text} is not in a table`);
  return row;
}

/** First column of each table line, header and divider left out. */
function firstColumn(saved: string) {
  return saved
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) => line.split("|")[1].trim());
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("table rows", () => {
  it("moves a row with its comment, and saves the new order", () => {
    const { current, save } = open();
    const { state, view } = current;
    expect(moveRow(state, view.dispatch, rowOf(current, "two"), 3)).toBe(true);
    const saved = save();
    expect(firstColumn(saved)).toEqual(["one", "three", expect.any(String)]);
    expect(saved).toContain("{==two==}{>>check this<<}");
  });

  it("never moves the header or moves a row above it", () => {
    const { current, save } = open();
    const { view } = current;
    expect(
      moveRow(current.state, view.dispatch, rowOf(current, "Name"), 2),
    ).toBe(false);
    expect(
      moveRow(current.state, view.dispatch, rowOf(current, "one"), 0),
    ).toBe(false);
    moveRow(current.state, view.dispatch, rowOf(current, "three"), 0);
    expect(save().split("\n")[0]).toContain("Name");
    expect(firstColumn(save())[0]).toBe("three");
  });

  it("deletes a body row but not the header", () => {
    const { current, save } = open();
    const { view } = current;
    expect(
      deleteRow(current.state, view.dispatch, rowOf(current, "Name")),
    ).toBe(false);
    expect(deleteRow(current.state, view.dispatch, rowOf(current, "one"))).toBe(
      true,
    );
    expect(firstColumn(save())).toHaveLength(2);
    expect(save()).not.toContain("| one");
  });

  it("counts the comments a row holds", () => {
    const { current } = open();
    expect(countRowNotes(current.state.doc, rowOf(current, "two"))).toBe(1);
    expect(countRowNotes(current.state.doc, rowOf(current, "one"))).toBe(0);
  });

  it("inserts an empty row below", () => {
    const { current, save } = open();
    const row = rowOf(current, "one");
    insertRow(
      current.state,
      current.view.dispatch,
      row.tablePos,
      row.index + 1,
    );
    expect(firstColumn(save())[1]).toBe("");
    expect(firstColumn(save())).toHaveLength(4);
  });
});

/** Each table line of the saved file as its cell texts, divider left out. */
function cells(saved: string) {
  return saved
    .split("\n")
    .filter((line) => line.startsWith("|") && !line.startsWith("| ---"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim().replace(/\{.*\}/, "")),
    );
}

describe("table columns", () => {
  it("moves a column, header and comments included", () => {
    const { current, save } = open();
    const { tablePos } = rowOf(current, "one");
    moveColumn(current.state, current.view.dispatch, { tablePos, index: 0 }, 1);
    const saved = save();
    expect(cells(saved)[0]).toEqual(["Score", "Name"]);
    expect(cells(saved)[1]).toEqual(["1", "one"]);
    expect(saved).toContain("{==two==}{>>check this<<}");
  });

  it("inserts a column with a header cell, and deletes it again", () => {
    const { current, save } = open();
    const { tablePos } = rowOf(current, "one");
    insertColumn(current.state, current.view.dispatch, tablePos, 1);
    expect(cells(save())[0]).toEqual(["Name", "", "Score"]);
    const table = current.state.doc.nodeAt(tablePos);
    expect(table?.child(0).child(1).type.name).toBe("tableHeader");
    expect(table?.child(1).child(1).type.name).toBe("tableCell");
    deleteColumn(current.state, current.view.dispatch, { tablePos, index: 1 });
    expect(cells(save())[0]).toEqual(["Name", "Score"]);
  });

  it("never deletes the last column, and counts a column's comments", () => {
    const { current, save } = open();
    const { tablePos } = rowOf(current, "one");
    const doc = () => current.state.doc;
    expect(countColumnNotes(doc(), { tablePos, index: 0 })).toBe(1);
    expect(countColumnNotes(doc(), { tablePos, index: 1 })).toBe(0);
    const { view } = current;
    deleteColumn(current.state, view.dispatch, { tablePos, index: 1 });
    expect(
      deleteColumn(current.state, view.dispatch, { tablePos, index: 0 }),
    ).toBe(false);
    expect(cells(save())).toHaveLength(4);
  });
});
