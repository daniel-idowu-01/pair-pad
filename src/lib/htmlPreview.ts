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

// Anchored on the doctype, not <head>, which could falsely match inside a comment or script string.
export function buildPreviewDoc(html: string): string {
  const doctypeMatch = html.match(/^\s*<!doctype\s+html[^>]*>/i);
  if (doctypeMatch) {
    const end = doctypeMatch[0].length;
    return html.slice(0, end) + "\n" + PREVIEW_CSP_META + html.slice(end);
  }
  return PREVIEW_CSP_META + "\n" + html;
}
