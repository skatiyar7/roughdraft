/**
 * Opens an EventSource only while the page is visible.
 *
 * Browsers (and WKWebView) allow about six HTTP/1.1 connections per host, and
 * every open Roughdraft page holds long-lived event streams. With several tabs
 * open, the streams of background tabs used up every connection and new tabs
 * stayed blank waiting for one. Closing the streams of hidden pages frees those
 * connections; the server replays the current state when a stream reopens, so
 * nothing is missed while a page is in the background.
 */
export function openVisibleEventSource(
  url: string,
  attach: (source: EventSource) => void,
): () => void {
  let source: EventSource | null = null;

  const open = () => {
    if (source) return;
    source = new EventSource(url);
    attach(source);
  };

  const close = () => {
    source?.close();
    source = null;
  };

  const sync = () => {
    if (document.visibilityState === "hidden") close();
    else open();
  };

  sync();
  document.addEventListener("visibilitychange", sync);

  return () => {
    document.removeEventListener("visibilitychange", sync);
    close();
  };
}
