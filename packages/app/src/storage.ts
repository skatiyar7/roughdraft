export interface Page {
  id: string;
  title: string;
  content: string;
  version?: string;
}

export interface MarkdownFileChangeEvent {
  path: string;
  exists: boolean;
  version: string | null;
}

export class MarkdownFileConflictError extends Error {
  current: Page;

  constructor(current: Page) {
    super("Markdown file changed on disk");
    this.name = "MarkdownFileConflictError";
    this.current = current;
  }
}

export interface StoredAsset {
  markdownPath: string;
  previewUrl: string;
  mimeType: string;
}

export interface CompleteReviewResult {
  delivered: boolean;
}

export interface CompleteReviewOptions {
  overallComment?: string;
}

export interface ReviewWatchStatus {
  watching: boolean;
  watcherCount: number;
}

export interface BackendInfo {
  kind: "local-files" | "local-storage" | "remote";
  label: string;
  detail: string;
  projectPath?: string;
  sessionId?: string;
  originPath?: string;
}

export interface FileCheckpoint {
  hash: string;
  shortHash: string;
  subject: string;
  authorName: string;
  date: string;
  /** Path inside the repository at this commit. */
  path: string;
}

export type FileHistory =
  | {
      available: true;
      repoRoot: string;
      file: string;
      currentBranch: string | null;
      branch: string;
      branches: string[];
      commits: FileCheckpoint[];
      uncommittedChanges: boolean;
      truncated: boolean;
    }
  | { available: false; reason: string };

export interface StorageBackend {
  info: BackendInfo;
  canManageProjects: boolean;
  getMarkdownFile(relativePath: string): Promise<Page>;
  saveMarkdownFile(
    relativePath: string,
    content: string,
    expectedVersion?: string,
  ): Promise<Page | undefined>;
  watchMarkdownFile?(
    relativePath: string,
    onChange: (event: MarkdownFileChangeEvent) => void,
  ): () => void;
  completeReview?(
    relativePath: string,
    options?: CompleteReviewOptions,
  ): Promise<CompleteReviewResult>;
  getReviewWatchStatus?(relativePath: string): Promise<ReviewWatchStatus>;
  saveAsset(file: File): Promise<StoredAsset>;
  resolveFileUrl(path: string): string | null;
  openProject(path: string): Promise<void>;
  /** Git history of a Markdown file. Only backends that read files on disk have it. */
  getFileHistory?(
    relativePath: string,
    branch?: string | null,
  ): Promise<FileHistory>;
  getFileVersion?(
    relativePath: string,
    revision: string,
    pathAtRevision?: string,
  ): Promise<string>;
}
