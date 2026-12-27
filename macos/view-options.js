// View options for the native macOS shell.
//
// Injected into every Roughdraft page at document start. It adds one <style>
// element and exposes window.__roughdraftApplyViewOptions(options), which the
// app calls whenever a View menu option changes. Options are expressed as
// attributes and CSS variables on <html>, so the web app itself is unchanged.
//
// options = {
//   width:   "default" | "wide" | "wider" | "full",
//   theme:   "system" | "day" | "night" | "paper" | "sepia" | "dusk",
//   font:    "sans" | "serif" | "mono",
//   fontSize: number (px) | 0 for the app default,
//   lineSpacing: "compact" | "normal" | "relaxed",
//   focus:   boolean  (dim everything except the document card)
// }
(() => {
  const STYLE_ID = "roughdraft-native-view-options";

  const css = `
/* ---- Page width ------------------------------------------------------- */
html[data-rd-width="wide"]  { --rd-page-width: 60rem; }
html[data-rd-width="wider"] { --rd-page-width: 80vw; }
html[data-rd-width="full"]  { --rd-page-width: 95vw; }

html[data-rd-width] div:has(> .review-layout-grid),
html[data-rd-width] div:has(> div > .review-layout-grid),
html[data-rd-width] div:has(> div > div > .review-layout-grid) { max-width: none !important; }

html[data-rd-width] .review-layout-grid { --rd-main-width: var(--rd-page-width); }
html[data-rd-width] .review-layout-main { max-width: var(--rd-main-width) !important; }

@media (min-width: 1100px) {
  /* With a comment rail, the rail and its gap come out of the page width. */
  html[data-rd-width] .review-layout-grid:not(.review-layout-grid--centered) {
    --rd-main-width: calc(var(--rd-page-width) - 20rem);
  }
  html[data-rd-width] .review-layout-grid {
    grid-template-columns: minmax(0, var(--rd-main-width)) var(--review-rail-width) !important;
  }
}

/* ---- Text ------------------------------------------------------------- */
html[data-rd-font-size] .document-page-main .tiptap {
  --editor-font-size: var(--rd-font-size) !important;
}
html[data-rd-font-size] .document-page-main .markdown-code-editor .cm-editor {
  font-size: calc(var(--rd-font-size) * 0.875) !important;
}
html[data-rd-font="serif"] .document-page-main .tiptap {
  font-family: "New York", "Iowan Old Style", Charter, Georgia, serif !important;
}
html[data-rd-font="mono"] .document-page-main .tiptap {
  font-family: ui-monospace, "SF Mono", Menlo, monospace !important;
}
html[data-rd-line="compact"] .document-page-main .tiptap { line-height: 1.4 !important; }
html[data-rd-line="relaxed"] .document-page-main .tiptap { line-height: 1.85 !important; }
html[data-rd-line="compact"] .document-page-main .cm-line { line-height: 1.4 !important; }
html[data-rd-line="relaxed"] .document-page-main .cm-line { line-height: 1.85 !important; }

/* ---- Tinted themes (Day and Night use the app's own light/dark) ------- */
html[data-rd-theme="paper"] { --rd-bg: #f3f0e8; --rd-card: #fbf9f3; --rd-ink: #2b2a27; --rd-edge: #e2ddd0; }
html[data-rd-theme="sepia"] { --rd-bg: #eadfc8; --rd-card: #f4ecd8; --rd-ink: #4a3b28; --rd-edge: #d8c9a8; }
html[data-rd-theme="dusk"]  { --rd-bg: #23262d; --rd-card: #2c3038; --rd-ink: #d5d8de; --rd-edge: #3a3f49; }

html[data-rd-tinted] body,
html[data-rd-tinted] main { background-color: var(--rd-bg) !important; }
html[data-rd-tinted] { --background: var(--rd-bg); --card: var(--rd-card); }
html[data-rd-tinted] .document-page-main .rounded-\\[0\\.75rem\\] {
  background-color: var(--rd-card) !important;
  border-color: var(--rd-edge) !important;
}
html[data-rd-tinted] .document-page-main .tiptap,
html[data-rd-tinted] .document-page-main .tiptap :is(h1, h2, h3, h4, h5, h6, strong),
html[data-rd-tinted] .document-page-main .markdown-code-editor { color: var(--rd-ink) !important; }

/* ---- Focus mode ------------------------------------------------------- */
html[data-rd-focus] .document-page-header,
html[data-rd-focus] [data-testid="document-page-header"] { opacity: 0.25; transition: opacity 150ms; }
html[data-rd-focus] [data-testid="document-page-header"]:hover,
html[data-rd-focus] [data-testid="document-page-header"]:focus-within { opacity: 1; }
html[data-rd-focus] .document-page-main .rounded-\\[0\\.75rem\\] { box-shadow: none !important; }
`;

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function setAttr(root, name, value) {
    if (value === null || value === undefined || value === false || value === "") {
      root.removeAttribute(name);
    } else {
      root.setAttribute(name, value === true ? "" : String(value));
    }
  }

  window.__roughdraftApplyViewOptions = (options) => {
    const o = options || {};
    const root = document.documentElement;
    ensureStyle();

    setAttr(root, "data-rd-width", o.width && o.width !== "default" ? o.width : null);

    const tinted = ["paper", "sepia", "dusk"].includes(o.theme);
    setAttr(root, "data-rd-theme", tinted ? o.theme : null);
    setAttr(root, "data-rd-tinted", tinted);

    setAttr(root, "data-rd-font", o.font && o.font !== "sans" ? o.font : null);
    setAttr(root, "data-rd-line", o.lineSpacing && o.lineSpacing !== "normal" ? o.lineSpacing : null);

    const size = Number(o.fontSize) || 0;
    setAttr(root, "data-rd-font-size", size > 0 ? size : null);
    if (size > 0) root.style.setProperty("--rd-font-size", `${size}px`);
    else root.style.removeProperty("--rd-font-size");

    setAttr(root, "data-rd-focus", Boolean(o.focus));
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureStyle, { once: true });
  }
  ensureStyle();
})();
