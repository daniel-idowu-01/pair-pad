/**
 * Builds the document rendered inside the live HTML/CSS/JS preview iframe
 * (see the room page's isLivePreviewLanguage branch). Kept separate from
 * the room page so the security-relevant part - the injected policy - is
 * one small, reviewable, unit-testable function.
 *
 * Two layers of isolation, not one:
 * - The <iframe> itself is sandboxed (`sandbox="allow-scripts allow-modals"`,
 *   deliberately no `allow-same-origin`): the rendered page gets a unique
 *   opaque origin per render, so it can't read the app's cookies/localStorage,
 *   can't navigate the top-level page, can't open popups. `allow-modals` is
 *   included on purpose - alert()/confirm() are extremely common in "look, JS
 *   works" demos, and without it they silently no-op instead of erroring, a
 *   confusing failure mode for exactly this feature's target use case.
 * - This function injects a Content-Security-Policy <meta> tag into the
 *   document itself. The sandbox attribute alone still allows outbound
 *   network requests (fetch/XHR/WebSocket/remote <script src>) - CSP is
 *   what closes that off, since a `Content-Security-Policy` *header* isn't
 *   available for srcdoc content (there's no HTTP response to attach it to).
 *   `script-src 'unsafe-inline'` isn't a hole here: sandbox's allow-scripts
 *   already permits inline script execution (the whole point of the
 *   feature) - this CSP's job is narrower, restricting what an already-
 *   running script can *reach*: no fetch/XHR/WebSocket (connect-src), no
 *   loading more script/frames/plugins (script-src/frame-src/object-src
 *   only cover *loading*, not the inline script already on the page), no
 *   <base> retargeting, no form submission. Passive media (img/font/style
 *   from https:) stays allowed so ordinary embeds (a hotlinked image, a
 *   Google Font) still work - those can't exfiltrate more than what's
 *   already visible on the page, since there's no cookie/localStorage
 *   access to begin with.
 */
const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https: data:",
  "img-src https: data: blob:",
  "font-src https: data:",
  "media-src https: data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const PREVIEW_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP};">`;

// Anchored on `<!doctype html>` rather than `<head>`: matching `<head>` by
// regex risks targeting the wrong occurrence (inside a comment, inside a
// string in a <script> block) in arbitrary user text. `<!doctype html>` is
// far more constrained and only meaningful at the very start of a document,
// so this is safe even on malformed/partial HTML. When present, the CSP
// meta goes right after it, preserving standards mode. When absent (a bare
// fragment, or just missing), it's prepended - quirks mode either way,
// which doesn't matter for a doctype-less fragment.
export function buildPreviewDoc(html: string): string {
  const doctypeMatch = html.match(/^\s*<!doctype\s+html[^>]*>/i);
  if (doctypeMatch) {
    const end = doctypeMatch[0].length;
    return html.slice(0, end) + "\n" + PREVIEW_CSP_META + html.slice(end);
  }
  return PREVIEW_CSP_META + "\n" + html;
}
