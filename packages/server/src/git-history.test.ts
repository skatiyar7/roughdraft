import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GitHistoryError,
  getFileAtRevision,
  getFileHistory,
  parseLog,
} from "./git-history.js";

let repo: string;

function git(...args: string[]) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Tester",
      GIT_AUTHOR_EMAIL: "tester@example.com",
      GIT_COMMITTER_NAME: "Tester",
      GIT_COMMITTER_EMAIL: "tester@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();
}

function write(relativePath: string, content: string) {
  const absolute = path.join(repo, relativePath);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function commit(message: string) {
  git("add", "-A");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "roughdraft-git-history-"));
  git("init", "-q", "-b", "main");
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe("getFileHistory", () => {
  it("reports files outside a repository as unavailable", async () => {
    const outside = fs.mkdtempSync(
      path.join(os.tmpdir(), "roughdraft-no-git-"),
    );
    try {
      fs.writeFileSync(path.join(outside, "a.md"), "# A\n");
      const history = await getFileHistory(path.join(outside, "a.md"));
      expect(history.available).toBe(false);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("lists checkpoints newest first, following renames", async () => {
    write("notes/old.md", "one\n");
    const first = commit("first");
    write("notes/old.md", "one\ntwo\n");
    commit("second");
    git("mv", "notes/old.md", "notes/new.md");
    commit("rename");
    write("other.md", "unrelated\n");
    commit("unrelated");

    const history = await getFileHistory(path.join(repo, "notes/new.md"));
    if (!history.available) throw new Error(history.reason);

    expect(history.file).toBe("notes/new.md");
    expect(history.currentBranch).toBe("main");
    expect(history.commits.map((c) => c.subject)).toEqual([
      "rename",
      "second",
      "first",
    ]);
    expect(history.commits[0]?.path).toBe("notes/new.md");
    expect(history.commits[2]?.path).toBe("notes/old.md");
    expect(history.commits[2]?.hash).toBe(first);
    expect(history.uncommittedChanges).toBe(false);
  });

  it("shows another branch's checkpoints and rejects unknown branches", async () => {
    write("doc.md", "base\n");
    commit("base");
    git("checkout", "-q", "-b", "draft");
    write("doc.md", "base\ndraft\n");
    commit("on draft");
    git("checkout", "-q", "main");

    const onMain = await getFileHistory(path.join(repo, "doc.md"));
    const onDraft = await getFileHistory(path.join(repo, "doc.md"), {
      branch: "draft",
    });
    if (!onMain.available || !onDraft.available) throw new Error("unavailable");

    expect(onMain.branches.sort()).toEqual(["draft", "main"]);
    expect(onMain.commits.map((c) => c.subject)).toEqual(["base"]);
    expect(onDraft.branch).toBe("draft");
    expect(onDraft.commits.map((c) => c.subject)).toEqual(["on draft", "base"]);

    await expect(
      getFileHistory(path.join(repo, "doc.md"), { branch: "--all" }),
    ).rejects.toBeInstanceOf(GitHistoryError);
  });

  it("flags uncommitted and never-committed files", async () => {
    write("doc.md", "v1\n");
    commit("v1");
    write("doc.md", "v2\n");
    write("new.md", "fresh\n");

    const changed = await getFileHistory(path.join(repo, "doc.md"));
    const fresh = await getFileHistory(path.join(repo, "new.md"));
    if (!changed.available || !fresh.available) throw new Error("unavailable");

    expect(changed.uncommittedChanges).toBe(true);
    expect(fresh.commits).toEqual([]);
    expect(fresh.uncommittedChanges).toBe(true);
  });
});

describe("getFileAtRevision", () => {
  it("returns the content at a checkpoint, at its old path", async () => {
    write("old.md", "first version\n");
    const first = commit("first");
    git("mv", "old.md", "new.md");
    write("new.md", "second version\n");
    commit("second");

    const version = await getFileAtRevision(
      path.join(repo, "new.md"),
      first,
      "old.md",
    );
    expect(version.content).toBe("first version\n");
  });

  it("refuses revisions that are not hashes and unsafe paths", async () => {
    write("doc.md", "x\n");
    const hash = commit("x");
    const file = path.join(repo, "doc.md");

    await expect(getFileAtRevision(file, "HEAD")).rejects.toThrow(
      "commit hash",
    );
    await expect(getFileAtRevision(file, "--output=x")).rejects.toThrow();
    await expect(getFileAtRevision(file, hash, "../secret.md")).rejects.toThrow(
      "Invalid path",
    );
  });
});

describe("parseLog", () => {
  it("falls back to the current path when a record lists no name", () => {
    const output = `\x1e${"a".repeat(40)}\x1faaaaaaa\x1fT\x1f2026-01-01T00:00:00Z\x1fmsg\n`;
    expect(parseLog(output, "doc.md")).toEqual([
      {
        hash: "a".repeat(40),
        shortHash: "aaaaaaa",
        authorName: "T",
        date: "2026-01-01T00:00:00Z",
        subject: "msg",
        path: "doc.md",
      },
    ]);
  });
});
