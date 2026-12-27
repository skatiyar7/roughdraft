import { describe, expect, it } from "vitest";
import { diffDocuments, diffSequences, diffWords } from "./text-diff";

function apply(a: string[], ops: ReturnType<typeof diffSequences>) {
  const fromOps: string[] = [];
  const toOps: string[] = [];
  for (const op of ops) {
    if (op.type !== "insert") fromOps.push(...op.items);
    if (op.type !== "delete") toOps.push(...op.items);
  }
  return { fromOps, toOps, a };
}

describe("diffSequences", () => {
  it("reconstructs both inputs for many random pairs", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let round = 0; round < 300; round++) {
      const a = Array.from({ length: Math.floor(random() * 12) }, () =>
        String.fromCharCode(97 + Math.floor(random() * 4)),
      );
      const b = Array.from({ length: Math.floor(random() * 12) }, () =>
        String.fromCharCode(97 + Math.floor(random() * 4)),
      );
      const ops = diffSequences(a, b);
      const { fromOps, toOps } = apply(a, ops);
      expect(fromOps).toEqual(a);
      expect(toOps).toEqual(b);
    }
  });

  it("finds the minimal edit for a single change", () => {
    expect(diffSequences(["a", "b", "c"], ["a", "x", "c"])).toEqual([
      { type: "equal", items: ["a"] },
      { type: "delete", items: ["b"] },
      { type: "insert", items: ["x"] },
      { type: "equal", items: ["c"] },
    ]);
  });

  it("handles empty sides", () => {
    expect(diffSequences([], ["a"])).toEqual([
      { type: "insert", items: ["a"] },
    ]);
    expect(diffSequences(["a"], [])).toEqual([
      { type: "delete", items: ["a"] },
    ]);
    expect(diffSequences([], [])).toEqual([]);
  });
});

describe("diffWords", () => {
  it("marks just the changed word inside a sentence", () => {
    expect(diffWords("The quick brown fox", "The quick red fox")).toEqual([
      { type: "equal", text: "The quick " },
      { type: "delete", text: "brown" },
      { type: "insert", text: "red" },
      { type: "equal", text: " fox" },
    ]);
  });

  it("gives up on text that was rewritten", () => {
    expect(diffWords("alpha beta gamma", "one two three four")).toBeNull();
  });
});

describe("diffDocuments", () => {
  it("reports identical documents", () => {
    const diff = diffDocuments("# A\n\nText\n", "# A\n\nText\n");
    expect(diff.identical).toBe(true);
    expect(diff.blocks).toEqual([
      { kind: "equal", lines: ["# A", "", "Text"] },
    ]);
  });

  it("groups a replaced paragraph into one inline change", () => {
    const diff = diffDocuments(
      "# Title\n\nRevenue grew fast this year.\n\nEnd\n",
      "# Title\n\nRevenue grew slowly this year.\n\nEnd\n",
    );
    expect(diff.linesAdded).toBe(1);
    expect(diff.linesRemoved).toBe(1);
    expect(diff.blocks.map((block) => block.kind)).toEqual([
      "equal",
      "change",
      "equal",
    ]);
  });

  it("keeps pure insertions and deletions as their own blocks", () => {
    const diff = diffDocuments("a\nb\n", "a\nb\nc\n");
    expect(diff.blocks.at(-1)).toEqual({ kind: "insert", lines: ["c"] });
    expect(diff.linesAdded).toBe(1);
    expect(diff.linesRemoved).toBe(0);
  });

  it("treats CRLF and LF as the same", () => {
    expect(diffDocuments("a\r\nb\r\n", "a\nb\n").identical).toBe(true);
  });
});
