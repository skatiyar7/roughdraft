function isApplePlatform(platform?: string | null) {
  if (!platform) return false;

  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function getAddCommentShortcutLabel(platform?: string | null) {
  return isApplePlatform(platform) ? "Cmd + Option + M" : "Ctrl + Alt + M";
}

interface AddCommentShortcutEventLike {
  code: string;
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export function matchesAddCommentShortcut(
  event: AddCommentShortcutEventLike,
  platform?: string | null,
) {
  if (event.shiftKey || event.code !== "KeyM" || !event.altKey) {
    return false;
  }

  return isApplePlatform(platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

/** Shortcut labels for the reader's own highlight and underline marks. */
export function getEmphasisShortcutLabel(
  style: "highlight" | "underline",
  platform?: string | null,
) {
  const key = style === "highlight" ? "H" : "U";
  return isApplePlatform(platform)
    ? `Cmd + Shift + ${key}`
    : `Ctrl + Shift + ${key}`;
}

/** Cmd-Shift-H (highlight) or Cmd-Shift-U (underline); Ctrl off Apple platforms. */
export function matchEmphasisShortcut(
  event: AddCommentShortcutEventLike,
  platform?: string | null,
): "highlight" | "underline" | null {
  if (!event.shiftKey || event.altKey) return null;
  const modifier = isApplePlatform(platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
  if (!modifier) return null;
  if (event.code === "KeyH") return "highlight";
  if (event.code === "KeyU") return "underline";
  return null;
}
