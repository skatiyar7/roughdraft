import {
  ArrowLeftRight,
  ChevronsUpDown,
  Eye,
  FileText,
  GitBranch,
  GitCompare,
  History,
  Loader2,
} from "lucide-react";
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/dialog";
import { cn } from "./lib/utils";
import { splitYamlDocumentMetadata, toHtml } from "./markdown";
import type { FileCheckpoint, FileHistory, StorageBackend } from "./storage";
import { type DocumentDiffBlock, diffDocuments } from "./text-diff";

/** "current" is the file on disk now; anything else is a commit hash. */
type VersionKey = string;
const CURRENT: VersionKey = "current";

type PanelMode = "view" | "compare";

interface HistoryPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  backend: StorageBackend;
  documentPath: string;
  filename: string;
}

const relativeTime = new Intl.RelativeTimeFormat(undefined, {
  numeric: "auto",
});

function formatRelativeDate(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const seconds = Math.round((then - Date.now()) / 1000);
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) {
      return relativeTime.format(Math.round(seconds / size), unit);
    }
  }
  return "just now";
}

function formatFullDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

/** CriticMarkup shown as plain marks in the read-only view of an old version. */
function criticMarkupToHtml(markdown: string): string {
  return markdown
    .replace(
      /\{==([\s\S]*?)==\}\{mark="underline"\}/g,
      '<u class="history-critic-underline">$1</u>',
    )
    .replace(/\{(?:#[\w-]+|[a-z]+="[^"]*"(?:\s+[a-z]+="[^"]*")*)\}/gi, "")
    .replace(
      /\{\+\+([\s\S]*?)\+\+\}/g,
      '<ins class="history-critic-ins">$1</ins>',
    )
    .replace(/\{--([\s\S]*?)--\}/g, '<del class="history-critic-del">$1</del>')
    .replace(
      /\{~~([\s\S]*?)~>([\s\S]*?)~~\}/g,
      '<del class="history-critic-del">$1</del><ins class="history-critic-ins">$2</ins>',
    )
    .replace(
      /\{==([\s\S]*?)==\}/g,
      '<mark class="history-critic-mark">$1</mark>',
    )
    .replace(
      /\{>>([\s\S]*?)<<\}/g,
      '<span class="history-critic-comment" title="Comment">$1</span>',
    );
}

const BLOCKED_TAGS = "script,style,iframe,object,embed,link,meta,base,form";

function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const node of Array.from(doc.querySelectorAll(BLOCKED_TAGS))) {
    node.remove();
  }
  doc.querySelectorAll("*").forEach((element) => {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      if (
        name.startsWith("on") ||
        ((name === "href" || name === "src") && value.startsWith("javascript:"))
      ) {
        element.removeAttribute(attribute.name);
      }
    }
  });
  return doc.body.innerHTML;
}

function renderVersionHtml(markdown: string, backend: StorageBackend): string {
  const { body } = splitYamlDocumentMetadata(markdown);
  return sanitizeHtml(
    toHtml(criticMarkupToHtml(body), {
      resolveFileUrl: (path) => backend.resolveFileUrl(path),
    }),
  );
}

function versionLabel(key: VersionKey, commits: FileCheckpoint[]): string {
  if (key === CURRENT) return "Current file";
  const commit = commits.find((c) => c.hash === key);
  return commit ? `${commit.shortHash} · ${commit.subject}` : key.slice(0, 7);
}

function VersionSelect({
  label,
  value,
  onChange,
  commits,
  testId,
}: {
  label: string;
  value: VersionKey;
  onChange: (key: VersionKey) => void;
  commits: FileCheckpoint[];
  testId: string;
}) {
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-stone-500 dark:text-slate-400">
      <span className="shrink-0 font-semibold uppercase tracking-wide">
        {label}
      </span>
      <span className="relative min-w-0 flex-1">
        <select
          data-testid={testId}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          className="h-8 w-full appearance-none truncate rounded-md border border-stone-200 bg-white py-0 pr-7 pl-2 text-[0.8rem] text-stone-800 outline-none focus-visible:ring-2 focus-visible:ring-stone-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value={CURRENT}>Current file</option>
          {commits.map((commit) => (
            <option key={commit.hash} value={commit.hash}>
              {commit.shortHash} · {commit.subject} (
              {formatRelativeDate(commit.date)})
            </option>
          ))}
        </select>
        <ChevronsUpDown className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-stone-400" />
      </span>
    </label>
  );
}

const CONTEXT_LINES = 3;

function DiffLines({
  lines,
  kind,
}: {
  lines: string[];
  kind: "equal" | "delete" | "insert";
}) {
  return (
    <div
      className={cn(
        "border-l-[3px] py-0.5 pr-3 pl-3",
        kind === "equal" &&
          "border-transparent text-stone-500 dark:text-slate-400",
        kind === "delete" &&
          "border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-500 dark:bg-rose-950/50 dark:text-rose-200",
        kind === "insert" &&
          "border-emerald-500 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-100",
      )}
    >
      {lines.map((line, index) => (
        <div
          // Lines are static once rendered; their position is their identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: static list
          key={index}
          className={cn(
            "min-h-[1.5em] whitespace-pre-wrap break-words",
            kind === "delete" && "line-through decoration-rose-400/70",
          )}
        >
          {line || "\u00a0"}
        </div>
      ))}
    </div>
  );
}

function EqualBlock({
  lines,
  position,
}: {
  lines: string[];
  position: "first" | "middle" | "last" | "only";
}) {
  const [expanded, setExpanded] = useState(false);
  const keepBefore =
    position === "first" || position === "only" ? 0 : CONTEXT_LINES;
  const keepAfter =
    position === "last" || position === "only" ? 0 : CONTEXT_LINES;
  const hidden = lines.length - keepBefore - keepAfter;

  if (expanded || hidden <= 1) return <DiffLines lines={lines} kind="equal" />;

  return (
    <>
      {keepBefore > 0 ? (
        <DiffLines lines={lines.slice(0, keepBefore)} kind="equal" />
      ) : null}
      <button
        type="button"
        data-testid="history-diff-expand"
        onClick={() => setExpanded(true)}
        className="my-1 w-full rounded-md bg-stone-100 px-3 py-1 text-left text-xs text-stone-500 transition hover:bg-stone-200 hover:text-stone-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-200"
      >
        Show {hidden} unchanged {hidden === 1 ? "line" : "lines"}
      </button>
      {keepAfter > 0 ? (
        <DiffLines lines={lines.slice(lines.length - keepAfter)} kind="equal" />
      ) : null}
    </>
  );
}

function DiffBlockView({
  block,
  position,
}: {
  block: DocumentDiffBlock;
  position: "first" | "middle" | "last" | "only";
}) {
  if (block.kind === "equal")
    return <EqualBlock lines={block.lines} position={position} />;
  if (block.kind !== "change")
    return <DiffLines lines={block.lines} kind={block.kind} />;

  return (
    <div className="whitespace-pre-wrap break-words border-l-[3px] border-amber-400 bg-amber-50/60 py-0.5 pr-3 pl-3 text-stone-800 dark:border-amber-500 dark:bg-amber-950/30 dark:text-slate-100">
      {block.segments.map((segment, index) =>
        segment.type === "equal" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: static list
          <span key={index}>{segment.text}</span>
        ) : segment.type === "delete" ? (
          <del
            // biome-ignore lint/suspicious/noArrayIndexKey: static list
            key={index}
            className="mx-px rounded-sm bg-rose-200/80 px-0.5 text-rose-900 decoration-rose-500/80 dark:bg-rose-900/70 dark:text-rose-100"
          >
            {segment.text}
          </del>
        ) : (
          <ins
            // biome-ignore lint/suspicious/noArrayIndexKey: static list
            key={index}
            className="mx-px rounded-sm bg-emerald-200/80 px-0.5 text-emerald-950 no-underline dark:bg-emerald-800/70 dark:text-emerald-50"
          >
            {segment.text}
          </ins>
        ),
      )}
    </div>
  );
}

function DiffView({ fromText, toText }: { fromText: string; toText: string }) {
  const diff = useMemo(
    () => diffDocuments(fromText, toText),
    [fromText, toText],
  );

  if (diff.identical) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-stone-500 dark:text-slate-400">
        These two checkpoints are identical.
      </div>
    );
  }

  return (
    <div data-testid="history-diff">
      <div className="mb-3 flex items-center gap-3 text-xs text-stone-500 dark:text-slate-400">
        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
          +{diff.linesAdded}
        </span>
        <span className="font-semibold text-rose-700 dark:text-rose-400">
          −{diff.linesRemoved}
        </span>
        <span>lines changed</span>
        <span className="ml-auto flex items-center gap-2">
          <span className="rounded-sm bg-rose-200/80 px-1 text-rose-900 line-through dark:bg-rose-900/70 dark:text-rose-100">
            removed
          </span>
          <span className="rounded-sm bg-emerald-200/80 px-1 text-emerald-950 dark:bg-emerald-800/70 dark:text-emerald-50">
            added
          </span>
        </span>
      </div>
      <div className="text-[0.9rem] leading-[1.5]">
        {diff.blocks.map((block, index) => (
          <DiffBlockView
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks are rebuilt as a whole
            key={index}
            block={block}
            position={
              diff.blocks.length === 1
                ? "only"
                : index === 0
                  ? "first"
                  : index === diff.blocks.length - 1
                    ? "last"
                    : "middle"
            }
          />
        ))}
      </div>
    </div>
  );
}

function CheckpointRow({
  title,
  meta,
  badge,
  active,
  marker,
  onClick,
  testId,
}: {
  title: string;
  meta: string;
  badge?: string;
  active: boolean;
  marker?: string | null;
  onClick: (event: MouseEvent) => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "group relative flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-stone-300 dark:focus-visible:ring-slate-600",
        active
          ? "bg-[#EEE9E1] dark:bg-slate-700"
          : "hover:bg-stone-100 dark:hover:bg-slate-800",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[0.82rem] font-medium text-stone-800 dark:text-slate-100">
          {title}
        </span>
        {marker ? (
          <span className="shrink-0 rounded bg-stone-800 px-1.5 py-px text-[0.6rem] font-bold tracking-wide text-white uppercase dark:bg-slate-200 dark:text-slate-900">
            {marker}
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-[0.7rem] text-stone-500 dark:text-slate-400">
        <span className="truncate">{meta}</span>
        {badge ? (
          <span className="shrink-0 rounded-full bg-amber-100 px-1.5 text-[0.62rem] font-medium text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
            {badge}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function HistoryPanel({
  open,
  onOpenChange,
  backend,
  documentPath,
  filename,
}: HistoryPanelProps) {
  const [history, setHistory] = useState<FileHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [branch, setBranch] = useState<string | null>(null);
  const [mode, setMode] = useState<PanelMode>("view");
  const [viewAs, setViewAs] = useState<"rendered" | "source">("rendered");
  const [selected, setSelected] = useState<VersionKey>(CURRENT);
  const [compareFrom, setCompareFrom] = useState<VersionKey>(CURRENT);
  const [compareTo, setCompareTo] = useState<VersionKey>(CURRENT);
  const [contents, setContents] = useState<Record<VersionKey, string>>({});
  const [contentErrors, setContentErrors] = useState<
    Record<VersionKey, string>
  >({});

  const commits = history?.available ? history.commits : [];

  // Reload the history (and the current file) every time the panel opens.
  useEffect(() => {
    if (!open || !backend.getFileHistory) return;
    let cancelled = false;
    setLoadingHistory(true);
    setHistoryError(null);
    setContents((current) => {
      const { [CURRENT]: _discard, ...rest } = current;
      return rest;
    });
    backend
      .getFileHistory(documentPath, branch)
      .then((next) => {
        if (cancelled) return;
        setHistory(next);
        if (!next.available) return;
        const latest = next.commits[0]?.hash;
        const previous = next.commits[1]?.hash;
        setSelected(latest ?? CURRENT);
        setCompareTo(CURRENT);
        setCompareFrom(
          (next.uncommittedChanges ? latest : (previous ?? latest)) ?? CURRENT,
        );
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setHistoryError(
            error instanceof Error ? error.message : String(error),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, backend, documentPath, branch]);

  const needed = useMemo(() => {
    if (!open || !history?.available) return [];
    return mode === "view" ? [selected] : [compareFrom, compareTo];
  }, [open, history, mode, selected, compareFrom, compareTo]);

  const loadContent = useCallback(
    async (key: VersionKey) => {
      if (key === CURRENT) {
        return (await backend.getMarkdownFile(documentPath)).content;
      }
      const commit = commits.find((c) => c.hash === key);
      if (!backend.getFileVersion) throw new Error("History is not available");
      return backend.getFileVersion(documentPath, key, commit?.path);
    },
    [backend, commits, documentPath],
  );

  useEffect(() => {
    for (const key of needed) {
      if (key in contents || key in contentErrors) continue;
      loadContent(key)
        .then((text) => setContents((current) => ({ ...current, [key]: text })))
        .catch((error: unknown) =>
          setContentErrors((current) => ({
            ...current,
            [key]: error instanceof Error ? error.message : String(error),
          })),
        );
    }
  }, [needed, contents, contentErrors, loadContent]);

  const selectedCommit = commits.find((c) => c.hash === selected) ?? null;
  const selectedIndex = selectedCommit ? commits.indexOf(selectedCommit) : -1;
  const previousOfSelected =
    selectedIndex >= 0
      ? (commits[selectedIndex + 1] ?? null)
      : (commits[0] ?? null);

  const compare = (from: VersionKey, to: VersionKey) => {
    setCompareFrom(from);
    setCompareTo(to);
    setMode("compare");
  };

  const handleRowClick = (key: VersionKey, event: MouseEvent) => {
    if (mode === "view") {
      setSelected(key);
    } else if (event.shiftKey || event.altKey) {
      setCompareTo(key);
    } else {
      setCompareFrom(key);
    }
  };

  const markerFor = (key: VersionKey) => {
    if (mode !== "compare") return null;
    if (key === compareFrom && key === compareTo) return "From · To";
    if (key === compareFrom) return "From";
    if (key === compareTo) return "To";
    return null;
  };

  const renderContent = (key: VersionKey) => {
    const error = contentErrors[key];
    if (error) {
      return (
        <p className="text-sm text-rose-700 dark:text-rose-400">{error}</p>
      );
    }
    const text = contents[key];
    if (text === undefined) {
      return (
        <div className="flex h-40 items-center justify-center text-stone-400">
          <Loader2 className="size-5 animate-spin" />
        </div>
      );
    }
    if (viewAs === "source") {
      return (
        <pre className="whitespace-pre-wrap break-words font-mono text-[0.8rem] leading-[1.55] text-stone-800 dark:text-slate-200">
          {text}
        </pre>
      );
    }
    return (
      <div
        data-testid="history-rendered"
        className="tiptap history-rendered"
        // Old versions are sanitized before they are shown.
        // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized above
        dangerouslySetInnerHTML={{ __html: renderVersionHtml(text, backend) }}
      />
    );
  };

  const fromText = contents[compareFrom];
  const toText = contents[compareTo];
  const compareError = contentErrors[compareFrom] ?? contentErrors[compareTo];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="history-panel"
        className="flex h-[min(88vh,60rem)] w-[calc(100vw-2rem)] max-w-[min(76rem,calc(100vw-2rem))] flex-col gap-0 overflow-hidden p-0"
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-stone-200 px-5 py-3 pr-12 dark:border-slate-700">
          <History className="size-4 text-stone-500 dark:text-slate-400" />
          <DialogTitle className="min-w-0 truncate text-sm font-semibold">
            History · {filename}
          </DialogTitle>
          {history?.available ? (
            <label className="relative flex items-center gap-1.5 text-xs text-stone-500 dark:text-slate-400">
              <GitBranch className="size-3.5" />
              <select
                data-testid="history-branch"
                aria-label="Branch"
                value={history.branch}
                onChange={(event) => setBranch(event.currentTarget.value)}
                className="h-7 appearance-none rounded-md border border-stone-200 bg-white pr-6 pl-2 text-xs text-stone-800 outline-none focus-visible:ring-2 focus-visible:ring-stone-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {history.currentBranch === null ? (
                  <option value="HEAD">HEAD (detached)</option>
                ) : null}
                {history.branches.map((name) => (
                  <option key={name} value={name}>
                    {name}
                    {name === history.currentBranch ? " (checked out)" : ""}
                  </option>
                ))}
              </select>
              <ChevronsUpDown className="pointer-events-none absolute right-1.5 size-3 text-stone-400" />
            </label>
          ) : null}
          <div className="ml-auto flex rounded-md bg-stone-100 p-0.5 dark:bg-slate-800">
            {(
              [
                ["view", "View", Eye],
                ["compare", "Compare", GitCompare],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                data-testid={`history-mode-${value}`}
                onClick={() => setMode(value)}
                className={cn(
                  "flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition",
                  mode === value
                    ? "bg-white text-stone-900 shadow-sm dark:bg-slate-600 dark:text-white"
                    : "text-stone-500 hover:text-stone-800 dark:text-slate-400 dark:hover:text-slate-200",
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {loadingHistory && !history ? (
          <div className="flex flex-1 items-center justify-center text-stone-400">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : historyError ? (
          <div className="flex flex-1 items-center justify-center p-8 text-sm text-rose-700 dark:text-rose-400">
            {historyError}
          </div>
        ) : history && !history.available ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center text-sm text-stone-500 dark:text-slate-400">
            <p className="font-medium text-stone-700 dark:text-slate-200">
              No history for this file
            </p>
            <p>{history.reason}</p>
          </div>
        ) : history?.available ? (
          <div className="flex min-h-0 flex-1">
            <aside className="flex w-72 shrink-0 flex-col border-r border-stone-200 dark:border-slate-700">
              <div className="px-4 pt-3 pb-1 text-[0.65rem] font-semibold tracking-wide text-stone-400 uppercase dark:text-slate-500">
                {commits.length}{" "}
                {commits.length === 1 ? "checkpoint" : "checkpoints"}
                {history.truncated ? " (latest shown)" : ""}
              </div>
              <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
                <CheckpointRow
                  testId="history-row-current"
                  title="Current file"
                  meta="On disk now"
                  badge={
                    history.uncommittedChanges
                      ? "uncommitted changes"
                      : undefined
                  }
                  active={mode === "view" && selected === CURRENT}
                  marker={markerFor(CURRENT)}
                  onClick={(event) => handleRowClick(CURRENT, event)}
                />
                {commits.map((commit) => (
                  <CheckpointRow
                    key={commit.hash}
                    testId={`history-row-${commit.shortHash}`}
                    title={commit.subject || "(no message)"}
                    meta={`${commit.shortHash} · ${commit.authorName} · ${formatRelativeDate(commit.date)}`}
                    active={mode === "view" && selected === commit.hash}
                    marker={markerFor(commit.hash)}
                    onClick={(event) => handleRowClick(commit.hash, event)}
                  />
                ))}
                {commits.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-stone-500 dark:text-slate-400">
                    This file has not been committed on {history.branch} yet.
                  </p>
                ) : null}
              </div>
              {mode === "compare" ? (
                <p className="border-t border-stone-200 px-4 py-2 text-[0.68rem] leading-4 text-stone-400 dark:border-slate-700 dark:text-slate-500">
                  Click a checkpoint to set From. Shift-click to set To.
                </p>
              ) : null}
            </aside>

            <section className="flex min-w-0 flex-1 flex-col">
              {mode === "view" ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 px-5 py-2.5 dark:border-slate-700">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-stone-800 dark:text-slate-100">
                        {selectedCommit
                          ? selectedCommit.subject
                          : "Current file"}
                      </div>
                      <div className="truncate text-xs text-stone-500 dark:text-slate-400">
                        {selectedCommit
                          ? `${selectedCommit.shortHash} · ${selectedCommit.authorName} · ${formatFullDate(selectedCommit.date)}${selectedCommit.path !== history.file ? ` · was ${selectedCommit.path}` : ""}`
                          : `${history.file} on disk`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setViewAs(
                            viewAs === "rendered" ? "source" : "rendered",
                          )
                        }
                        className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-stone-600 transition hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <FileText className="size-3.5" />
                        {viewAs === "rendered"
                          ? "Show source"
                          : "Show rendered"}
                      </button>
                      {previousOfSelected &&
                      previousOfSelected.hash !== selected ? (
                        <button
                          type="button"
                          data-testid="history-compare-previous"
                          onClick={() =>
                            compare(previousOfSelected.hash, selected)
                          }
                          className="flex items-center gap-1 rounded-md bg-stone-100 px-2 py-1 text-xs font-medium text-stone-700 transition hover:bg-stone-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          <GitCompare className="size-3.5" />
                          Compare with previous
                        </button>
                      ) : null}
                      {selected !== CURRENT ? (
                        <button
                          type="button"
                          data-testid="history-compare-current"
                          onClick={() => compare(selected, CURRENT)}
                          className="flex items-center gap-1 rounded-md bg-stone-800 px-2 py-1 text-xs font-medium text-white transition hover:bg-stone-700 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white"
                        >
                          <GitCompare className="size-3.5" />
                          Compare with current
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
                    <div className="mx-auto max-w-[46.5rem]">
                      {renderContent(selected)}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 border-b border-stone-200 px-5 py-2.5 dark:border-slate-700">
                    <VersionSelect
                      label="From"
                      value={compareFrom}
                      onChange={setCompareFrom}
                      commits={commits}
                      testId="history-compare-from"
                    />
                    <button
                      type="button"
                      aria-label="Swap From and To"
                      title="Swap From and To"
                      onClick={() => {
                        setCompareFrom(compareTo);
                        setCompareTo(compareFrom);
                      }}
                      className="flex size-8 shrink-0 items-center justify-center rounded-md text-stone-500 transition hover:bg-stone-100 hover:text-stone-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                    >
                      <ArrowLeftRight className="size-4" />
                    </button>
                    <VersionSelect
                      label="To"
                      value={compareTo}
                      onChange={setCompareTo}
                      commits={commits}
                      testId="history-compare-to"
                    />
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto px-8 py-5">
                    <div className="mx-auto max-w-[52rem]">
                      {compareError ? (
                        <p className="text-sm text-rose-700 dark:text-rose-400">
                          {compareError}
                        </p>
                      ) : fromText === undefined || toText === undefined ? (
                        <div className="flex h-40 items-center justify-center text-stone-400">
                          <Loader2 className="size-5 animate-spin" />
                        </div>
                      ) : (
                        <>
                          <p className="mb-3 truncate text-xs text-stone-500 dark:text-slate-400">
                            Changes from{" "}
                            <strong>
                              {versionLabel(compareFrom, commits)}
                            </strong>{" "}
                            to{" "}
                            <strong>{versionLabel(compareTo, commits)}</strong>
                          </p>
                          <DiffView fromText={fromText} toText={toText} />
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
