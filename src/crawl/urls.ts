/** URL rules for the crawler: which links count as pages of the same site, and how to compare them. */

/** Links to these file types are downloads or media, not pages to scan. */
const NOT_PAGES =
  /\.(pdf|zip|gz|tar|png|jpe?g|gif|svg|webp|avif|ico|mp3|mp4|webm|mov|docx?|xlsx?|pptx?|csv|json|xml|txt)$/i;

/**
 * One canonical spelling per page, so the crawler never scans the same page twice:
 * no fragment, sorted query, no default port, lower-case host, "/x/index.html" → "/x/".
 * Returns null for anything that is not an http(s) URL.
 */
export function normaliseUrl(raw: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  url.searchParams.sort();
  if (url.pathname.endsWith("/index.html"))
    url.pathname = url.pathname.slice(0, -"index.html".length);
  return url.href.endsWith("?") ? url.href.slice(0, -1) : url.href;
}

export function sameOrigin(a: string, b: string): boolean {
  return new URL(a).origin === new URL(b).origin;
}

export function isExcluded(url: string, exclude: readonly string[]): boolean {
  return exclude.some((part) => url.includes(part));
}

/** Turn raw href values found on pageUrl into the crawlable page URLs, in first-seen order. */
export function resolveLinks(
  hrefs: readonly string[],
  pageUrl: string,
  startUrl: string,
  exclude: readonly string[],
): string[] {
  const out = new Set<string>();
  for (const href of hrefs) {
    if (href.trim() === "" || href.startsWith("#")) continue;
    const url = normaliseUrl(href, pageUrl);
    if (url === null || !sameOrigin(url, startUrl)) continue;
    if (NOT_PAGES.test(new URL(url).pathname) || isExcluded(url, exclude)) continue;
    out.add(url);
  }
  return [...out];
}
