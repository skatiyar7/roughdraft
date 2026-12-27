/**
 * The label written as `by` on comments and suggested changes the user makes.
 *
 * Roughdraft has no accounts, so the label is a local preference. A host shell
 * (such as the macOS app) can set `window.__roughdraftAuthor`; otherwise the
 * `roughdraft.author` localStorage key is used. Without either, the label
 * stays the generic "user".
 */

export const DEFAULT_AUTHOR_ID = "user";
export const AUTHOR_STORAGE_KEY = "roughdraft.author";
const MAX_AUTHOR_LENGTH = 40;

declare global {
  interface Window {
    __roughdraftAuthor?: unknown;
  }
}

/**
 * Keeps the label safe for inline attributes and YAML endmatter: letters,
 * digits, spaces and a few separators only. "AI" is reserved for agents.
 */
export function normalizeAuthorId(input: unknown): string {
  if (typeof input !== "string") return DEFAULT_AUTHOR_ID;
  const cleaned = input
    .replace(/[^\p{L}\p{N} ._@-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_AUTHOR_LENGTH)
    .trim();
  if (!cleaned || cleaned.toUpperCase() === "AI") return DEFAULT_AUTHOR_ID;
  return cleaned;
}

export function currentUserAuthorId(): string {
  if (typeof window === "undefined") return DEFAULT_AUTHOR_ID;
  const fromHost = normalizeAuthorId(window.__roughdraftAuthor);
  if (fromHost !== DEFAULT_AUTHOR_ID) return fromHost;
  try {
    return normalizeAuthorId(window.localStorage?.getItem(AUTHOR_STORAGE_KEY));
  } catch {
    return DEFAULT_AUTHOR_ID;
  }
}
