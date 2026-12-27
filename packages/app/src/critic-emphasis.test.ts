import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import {
  criticMarkdownToEditorState,
  editorStateToCriticMarkdown,
} from "./critic-markup";

function roundTrip(markdown: string) {
  const { doc, comments, frontmatter, endmatter } =
    criticMarkdownToEditorState(markdown);
  return editorStateToCriticMarkdown(doc, comments, { frontmatter, endmatter });
}

function emphasisMarks(doc: JSONContent) {
  const found: Array<{ text: string; style: string }> = [];
  const visit = (node: JSONContent) => {
    const mark = node.marks?.find((m) => m.type === "emphasisMark");
    if (mark && node.text) {
      found.push({ text: node.text, style: String(mark.attrs?.style) });
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(doc);
  return found;
}

describe("emphasis marks (highlight and underline)", () => {
  it("reads a bare highlight and an underline as emphasis marks", () => {
    const { doc, comments } = criticMarkdownToEditorState(
      'Keep {==list prices flat==} and {==offer a discount==}{mark="underline"}.\n',
    );
    expect(emphasisMarks(doc)).toEqual([
      { text: "list prices flat", style: "highlight" },
      { text: "offer a discount", style: "underline" },
    ]);
    expect(comments.size).toBe(0);
  });

  it("round-trips both styles unchanged", () => {
    const markdown =
      'Keep {==list prices flat==} and {==offer a **12-month** discount==}{mark="underline"}.\n';
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("leaves highlights that carry a comment as comments", () => {
    const markdown =
      'Revisit {==this sentence==}{>>Needs a source.<<}{id="c1" by="user" at="2026-12-27T00:00:00.000Z"} and {==this one==}.\n';
    const { doc, comments } = criticMarkdownToEditorState(markdown);
    expect(comments.size).toBe(1);
    expect(emphasisMarks(doc)).toEqual([
      { text: "this one", style: "highlight" },
    ]);
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("keeps emphasis in lists and headings", () => {
    // Compare with the same document without marks: the list spacing is the
    // serializer's own, not something the marks change.
    const plain = roundTrip("## A key heading\n\n- first point\n- second\n");
    const marked = roundTrip(
      "## A {==key==} heading\n\n- first {==point==}\n- second\n",
    );
    expect(marked).toBe(
      plain.replace("key", "{==key==}").replace("point", "{==point==}"),
    );
  });

  it("serializes a newly added mark, keeping spaces outside the markers", () => {
    const { doc, comments } = criticMarkdownToEditorState("Hello world\n");
    const paragraph = doc.content?.[0];
    if (!paragraph) throw new Error("no paragraph");
    paragraph.content = [
      { type: "text", text: "Hello" },
      {
        type: "text",
        text: " world",
        marks: [{ type: "emphasisMark", attrs: { style: "underline" } }],
      },
    ];
    expect(editorStateToCriticMarkdown(doc, comments)).toBe(
      'Hello {==world==}{mark="underline"}\n',
    );
  });
});
