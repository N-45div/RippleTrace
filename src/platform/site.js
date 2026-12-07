// The site's base URL comes from the frontend (view.getContext().siteUrl).
// Anything from the frontend is untrusted, so accept only an https origin
// (scheme + host, no path) before using it to build links.

/** "https://x.atlassian.net/anything" -> "https://x.atlassian.net"; throws otherwise. */
export function siteOrigin(siteUrl) {
  try {
    const url = new URL(siteUrl);
    if (url.protocol === 'https:') return url.origin;
  } catch {
    // fall through
  }
  throw new Error('The page did not send a valid site URL.');
}
