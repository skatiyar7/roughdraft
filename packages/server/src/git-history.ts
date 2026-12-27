// Read-only git history for one Markdown file: the branches of its repository,
// the commits ("checkpoints") that touched it, and its content at any of them.
//
// Every call runs `git` with an argument list (never a shell), and every value
// that reaches git from a request is checked first: branch names must be real
// local branches and revisions must be commit hashes.

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const GIT_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 32 * 1024 * 1024;
const DEFAULT_COMMIT_LIMIT = 200;
const HASH_PATTERN = /^[0-9a-f]{7,64}$/i;

export interface FileCheckpoint {
  hash: string;
  shortHash: string;
  subject: string;
  authorName: string;
  date: string;
  /** The file's path inside the repository at this commit (it may have been renamed since). */
  path: string;
}

export type FileHistory =
  | {
      available: true;
      repoRoot: string;
      /** Path of the file inside the repository, as it is now. */
      file: string;
      /** Checked-out branch, or null when HEAD is detached. */
      currentBranch: string | null;
      branch: string;
      branches: string[];
      commits: FileCheckpoint[];
      /** The file differs from its last committed version (or was never committed). */
      uncommittedChanges: boolean;
      truncated: boolean;
    }
  | { available: false; reason: string };

export class GitHistoryError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "GitHistoryError";
    this.status = status;
  }
}

function runGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      },
      (error, stdout, stderr) => {
        if (error) {
          const message = String(stderr || error.message).trim();
          reject(new GitHistoryError(message || "git failed", 500));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

interface RepoLocation {
  repoRoot: string;
  /** Path inside the repository, with forward slashes. */
  file: string;
}

async function locateInRepo(
  absolutePath: string,
): Promise<RepoLocation | null> {
  const directory = path.dirname(absolutePath);
  if (!fs.existsSync(directory)) return null;

  let top: string;
  try {
    top = (await runGit(directory, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    return null;
  }
  if (!top) return null;

  // Compare real paths: on macOS /tmp is a link to /private/tmp, and git
  // reports the resolved form.
  const repoRoot = fs.realpathSync(top);
  const realDirectory = fs.realpathSync(directory);
  const relative = path.relative(
    repoRoot,
    path.join(realDirectory, path.basename(absolutePath)),
  );
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;

  return { repoRoot, file: relative.split(path.sep).join("/") };
}

async function listBranches(repoRoot: string): Promise<string[]> {
  const output = await runGit(repoRoot, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname:short)",
    "refs/heads/",
  ]);
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

async function currentBranchName(repoRoot: string): Promise<string | null> {
  try {
    const name = (
      await runGit(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"])
    ).trim();
    return name || null;
  } catch {
    return null;
  }
}

const RECORD = "\x1e";
const FIELD = "\x1f";

export function parseLog(
  output: string,
  fallbackPath: string,
): FileCheckpoint[] {
  return output
    .split(RECORD)
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [header = "", ...names] = record.split("\n");
      const [
        hash = "",
        shortHash = "",
        authorName = "",
        date = "",
        subject = "",
      ] = header.split(FIELD);
      const filePath = names.map((name) => name.trim()).find(Boolean);
      return {
        hash,
        shortHash,
        authorName,
        date,
        subject,
        path: filePath || fallbackPath,
      };
    })
    .filter((commit) => HASH_PATTERN.test(commit.hash));
}

export async function getFileHistory(
  absolutePath: string,
  options: { branch?: string | null; limit?: number } = {},
): Promise<FileHistory> {
  const location = await locateInRepo(absolutePath);
  if (!location) {
    return {
      available: false,
      reason: "This file is not inside a git repository.",
    };
  }

  const { repoRoot, file } = location;
  const [branches, currentBranch] = await Promise.all([
    listBranches(repoRoot),
    currentBranchName(repoRoot),
  ]);

  let branch = currentBranch ?? "HEAD";
  if (options.branch && options.branch !== branch) {
    if (!branches.includes(options.branch)) {
      throw new GitHistoryError(`Unknown branch: ${options.branch}`, 404);
    }
    branch = options.branch;
  }

  const limit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_COMMIT_LIMIT, 1000),
  );
  let commits: FileCheckpoint[] = [];
  try {
    // `--follow` tracks renames; `--name-only` then lists the file's path at
    // each commit. The branch name is a known local branch (or HEAD), and the
    // `--end-of-options` / `--` pair keeps it and the path from being read as flags.
    const output = await runGit(repoRoot, [
      "log",
      "--follow",
      "--name-only",
      `--format=${RECORD}%H${FIELD}%h${FIELD}%an${FIELD}%aI${FIELD}%s`,
      `--max-count=${limit + 1}`,
      "--end-of-options",
      branch,
      "--",
      file,
    ]);
    commits = parseLog(output, file);
  } catch {
    // An empty repository (no commits yet) has no HEAD to log.
    commits = [];
  }

  const truncated = commits.length > limit;
  if (truncated) commits = commits.slice(0, limit);

  let uncommittedChanges = false;
  try {
    const status = await runGit(repoRoot, [
      "status",
      "--porcelain",
      "--",
      file,
    ]);
    uncommittedChanges = status.trim().length > 0;
  } catch {
    uncommittedChanges = false;
  }

  return {
    available: true,
    repoRoot,
    file,
    currentBranch,
    branch,
    branches,
    commits,
    uncommittedChanges,
    truncated,
  };
}

/** The file's content at one commit. `atPath` is the path inside the repo at that commit. */
export async function getFileAtRevision(
  absolutePath: string,
  revision: string,
  atPath?: string | null,
): Promise<{ content: string; path: string }> {
  if (!HASH_PATTERN.test(revision)) {
    throw new GitHistoryError("Revision must be a commit hash");
  }

  const location = await locateInRepo(absolutePath);
  if (!location) {
    throw new GitHistoryError("This file is not inside a git repository.", 404);
  }

  const repoPath = atPath?.trim() || location.file;
  const segments = repoPath.split("/");
  if (
    repoPath.startsWith("/") ||
    repoPath.startsWith("-") ||
    segments.some((segment) => segment === ".." || segment === "")
  ) {
    throw new GitHistoryError("Invalid path");
  }

  try {
    const content = await runGit(location.repoRoot, [
      "show",
      `${revision}:${repoPath}`,
    ]);
    return { content, path: repoPath };
  } catch (error) {
    throw new GitHistoryError(
      error instanceof Error
        ? error.message
        : "File not found at that revision",
      404,
    );
  }
}
