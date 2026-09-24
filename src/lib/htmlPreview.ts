/**
 * Builds the document rendered inside the live HTML/CSS/JS preview iframe.
 *
 * Two layers of isolation: the <iframe> itself is sandboxed in the room page
 * (`allow-scripts allow-modals`, no `allow-same-origin` - opaque origin, no
 * access to the app's cookies/storage, no top navigation, no popups;
 * allow-modals so alert()/confirm() work instead of silently no-op'ing).
 * That still allows outbound network requests, though - this function's job
 * is closing that off via an injected CSP <meta> tag (no HTTP response
 * exists for srcdoc content, so a CSP header isn't an option). Inline
 * scripts stay allowed (the whole point), but they can't fetch/XHR/open
 * more frames. Passive media (https: images/fonts) stays allowed since it
 * can't exfiltrate anything the page doesn't already show.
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

// Anchored on `<!doctype html>` rather than `<head>` - matching `<head>` by
// regex risks a false hit inside a comment or a <script> string. A doctype
// is only ever meaningful at the very start, so this is safe even on
// malformed HTML; missing one just means prepending instead (quirks mode).
export function buildPreviewDoc(html: string): string {
  const doctypeMatch = html.match(/^\s*<!doctype\s+html[^>]*>/i);
  if (doctypeMatch) {
    const end = doctypeMatch[0].length;
    return html.slice(0, end) + "\n" + PREVIEW_CSP_META + html.slice(end);
  }
  return PREVIEW_CSP_META + "\n" + html;
}
