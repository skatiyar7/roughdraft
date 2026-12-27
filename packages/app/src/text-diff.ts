// Diff between two versions of a Markdown document, for the History panel.
//
// Lines are compared first (Myers' algorithm). Where a run of lines was
// replaced by another run, the two runs are compared again word by word, so a
// one-word edit inside a long paragraph shows as that word, not as the whole
// paragraph deleted and re-added.

export type DiffOpType = "equal" | "insert" | "delete";

export interface DiffOp {
  type: DiffOpType;
  items: string[];
}

/** Above this many edits the diff gives up and reports a full replacement. */
const MAX_EDIT_DISTANCE = 4000;

function pushOp(ops: DiffOp[], type: DiffOpType, items: string[]) {
  if (items.length === 0) return;
  const last = ops.at(-1);
  if (last && last.type === type) {
    last.items.push(...items);
  } else {
    ops.push({ type, items: [...items] });
  }
}

function myers(a: string[], b: string[]): DiffOp[] | null {
  const n = a.length;
  const m = b.length;
  const ops: DiffOp[] = [];
  if (n === 0 || m === 0) {
    pushOp(ops, "delete", a);
    pushOp(ops, "insert", b);
    return ops;
  }

  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] holds v (for diagonals -d-1..d+1) as it was before step d.
  const trace: Int32Array[] = [];

  for (let d = 0; d <= max; d++) {
    if (d > MAX_EDIT_DISTANCE) return null;
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, a, b);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], a: string[], b: string[]): DiffOp[] {
  const steps: Array<[DiffOpType, string]> = [];
  let x = a.length;
  let y = b.length;

  for (let d = trace.length - 1; d >= 0; d--) {
    const snapshot = trace[d];
    const at = (k: number) => snapshot[k + d + 1];
    const k = x - y;
    const prevK =
      k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      steps.push(["equal", a[x - 1]]);
      x--;
      y--;
    }
    if (d > 0) {
      if (x === prevX) steps.push(["insert", b[y - 1]]);
      else steps.push(["delete", a[x - 1]]);
    }
    x = prevX;
    y = prevY;
  }

  const ops: DiffOp[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const [type, item] = steps[i];
    pushOp(ops, type, [item]);
  }
  return ops;
}

/** Shortest edit script from `a` to `b`, as runs of equal, deleted and inserted items. */
export function diffSequences(a: string[], b: string[]): DiffOp[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const ops: DiffOp[] = [];
  pushOp(ops, "equal", a.slice(0, start));
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  const middle = myers(middleA, middleB) ?? [
    { type: "delete" as const, items: middleA },
    { type: "insert" as const, items: middleB },
  ];
  for (const op of middle) pushOp(ops, op.type, op.items);
  pushOp(ops, "equal", a.slice(endA));
  return ops;
}

const WORD_TOKEN = /\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_]/gu;

export function tokenizeWords(text: string): string[] {
  return text.match(WORD_TOKEN) ?? [];
}

export interface DiffSegment {
  type: DiffOpType;
  text: string;
}

export type DocumentDiffBlock =
  | { kind: "equal"; lines: string[] }
  | { kind: "delete"; lines: string[] }
  | { kind: "insert"; lines: string[] }
  | {
      kind: "change";
      oldLines: string[];
      newLines: string[];
      segments: DiffSegment[];
    };

export interface DocumentDiff {
  blocks: DocumentDiffBlock[];
  linesAdded: number;
  linesRemoved: number;
  identical: boolean;
}

/**
 * Word-level segments for a replaced run of lines, or null when the two runs
 * share too little for an inline view to read well.
 */
export function diffWords(
  oldText: string,
  newText: string,
): DiffSegment[] | null {
  const ops = diffSequences(tokenizeWords(oldText), tokenizeWords(newText));
  let shared = 0;
  let total = 0;
  for (const op of ops) {
    const length = op.items.join("").trim().length;
    total += length;
    if (op.type === "equal") shared += length;
  }
  if (total > 0 && shared / total < 0.35) return null;
  return ops.map((op) => ({ type: op.type, text: op.items.join("") }));
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
}

export function diffDocuments(oldText: string, newText: string): DocumentDiff {
  const ops = diffSequences(splitLines(oldText), splitLines(newText));
  const blocks: DocumentDiffBlock[] = [];
  let linesAdded = 0;
  let linesRemoved = 0;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.type === "equal") {
      blocks.push({ kind: "equal", lines: op.items });
      continue;
    }

    const next = ops[i + 1];
    if (next && next.type !== "equal" && next.type !== op.type) {
      const oldLines = op.type === "delete" ? op.items : next.items;
      const newLines = op.type === "insert" ? op.items : next.items;
      linesRemoved += oldLines.length;
      linesAdded += newLines.length;
      i++;
      const segments = diffWords(oldLines.join("\n"), newLines.join("\n"));
      if (segments) {
        blocks.push({ kind: "change", oldLines, newLines, segments });
      } else {
        blocks.push({ kind: "delete", lines: oldLines });
        blocks.push({ kind: "insert", lines: newLines });
      }
      continue;
    }

    if (op.type === "delete") linesRemoved += op.items.length;
    else linesAdded += op.items.length;
    blocks.push({ kind: op.type, lines: op.items });
  }

  return {
    blocks,
    linesAdded,
    linesRemoved,
    identical: linesAdded === 0 && linesRemoved === 0,
  };
}
