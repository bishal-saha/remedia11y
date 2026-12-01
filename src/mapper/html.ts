/**
 * Static sites: map a finding to the line of the HTML file the page was served from.
 *
 * With `source.static` set, a page's URL path names its file (`/product.html`, `/` → index.html).
 * parse5 parses that file exactly as a browser would, and keeps each element's position in the
 * text. The finding's structural path (axe's `ancestry`) is walked through that tree.
 *
 * A script may have changed the page since it loaded, so the path can land on a different element.
 * - The element's stable attributes (id, class, src, href, name, type, for) must be the same as in
 *   the finding's markup, or there is no mapping at all.
 * - It is `exact` only when something ties it to that element: at least one stable attribute, or
 *   the same text, or being <html>/<head>/<body>. A bare `<li>` with different text could be any
 *   list item: `heuristic`.
 */
import { readFile, realpath } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import type { SourceLocation } from "../model.ts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

const STABLE = ["id", "class", "src", "href", "name", "type", "for"];

const isElement = (node: Node): node is Element => "tagName" in node;

/** "main:nth-child(2)" → { tag: "main", nth: 2 }; nth null when there is no position. */
function step(part: string): { tag: string; nth: number | null } | null {
  const match = /^([a-z][\w-]*)(?::nth-child\((\d+)\))?$/i.exec(part.trim());
  if (match === null) return null;
  return {
    tag: (match[1] ?? "").toLowerCase(),
    nth: match[2] === undefined ? null : Number(match[2]),
  };
}

/** Attributes of the first tag in an HTML snippet (the finding's markup). */
export function snippetAttributes(
  html: string,
): { tag: string; attrs: Map<string, string> } | null {
  const tag = /^\s*<([a-z][\w-]*)/i.exec(html)?.[1]?.toLowerCase();
  if (tag === undefined) return null;
  // <html>, <head> and <body> only exist as the document's own; anything else goes in a body.
  const document = parse(["html", "head", "body"].includes(tag) ? html : `<body>${html}`);
  const found = findFirst(document, (el) =>
    ["html", "head", "body"].includes(tag)
      ? el.tagName === tag
      : !["html", "head", "body"].includes(el.tagName),
  );
  if (found === null) return null;
  return { tag: found.tagName, attrs: new Map(found.attrs.map((a) => [a.name, a.value])) };
}

function findFirst(node: Node, test: (el: Element) => boolean): Element | null {
  if (isElement(node) && test(node)) return node;
  if (!("childNodes" in node)) return null;
  for (const child of node.childNodes) {
    const found = findFirst(child, test);
    if (found !== null) return found;
  }
  return null;
}

/**
 * The element at `ancestry` (axe's full path, e.g. "html > body > main:nth-child(2) > img") in
 * this HTML, if it agrees with `snippet`; its 1-based line and column.
 */
export function locateInHtml(
  html: string,
  ancestry: string,
  snippet: string,
): { line: number; column: number; confidence: "exact" | "heuristic" } | null {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const parts = ancestry.split(" > ");
  let current: Node = document;
  for (const part of parts) {
    const want = step(part);
    if (want === null || !("childNodes" in current)) return null;
    const children: Element[] = current.childNodes.filter(isElement);
    const next: Element | undefined =
      want.nth === null ? children.find((c) => c.tagName === want.tag) : children[want.nth - 1];
    if (next === undefined || next.tagName !== want.tag) return null;
    current = next;
  }
  if (!isElement(current) || current.sourceCodeLocation == null) return null;
  const seen = snippetAttributes(snippet);
  if (seen === null || seen.tag !== current.tagName) return null;
  const source = new Map(current.attrs.map((a) => [a.name, a.value]));
  for (const name of STABLE) {
    if (source.get(name) !== seen.attrs.get(name)) return null;
  }
  const anchored =
    // <html>, <head> and <body> exist once per document: the path alone names them.
    ["html", "head", "body"].includes(current.tagName) ||
    STABLE.some((name) => source.has(name)) ||
    sameText(current, snippet);
  return {
    line: current.sourceCodeLocation.startLine,
    column: current.sourceCodeLocation.startCol,
    confidence: anchored ? "exact" : "heuristic",
  };
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

function textOf(node: Node): string {
  if (node.nodeName === "#text" && "value" in node) return String(node.value);
  if (!("childNodes" in node)) return "";
  return node.childNodes.map(textOf).join("");
}

/** The snippet's text (axe may cut it short with "...") is the element's text in the file. */
function sameText(element: Element, snippet: string): boolean {
  const seen = squash(snippet.replace(/<[^>]*>/g, " "))
    .replace(/(\.\.\.|…)$/, "")
    .trim();
  return seen !== "" && squash(textOf(element)).startsWith(seen);
}

/** The static site's files, read only from inside its folder, parsed once each per scan. */
export class StaticSite {
  readonly #dir: string;
  readonly #root: string;
  readonly #files = new Map<string, Promise<string | null>>();

  /** `root`: what locations are relative to (the project root, or the static folder itself). */
  constructor(dir: string, root?: string) {
    this.#dir = resolve(dir);
    this.#root = resolve(root ?? dir);
  }

  async locate(
    pageUrl: string,
    ancestry: string,
    snippet: string,
  ): Promise<{ at: SourceLocation; confidence: "exact" | "heuristic" } | null> {
    let path: string;
    try {
      path = decodeURIComponent(new URL(pageUrl).pathname);
    } catch {
      return null; // a malformed %-escape: no file to name
    }
    if (path.endsWith("/")) path += "index.html";
    const file = resolve(this.#dir, `.${path}`);
    const html = await this.#read(file);
    if (html === null) return null;
    const found = locateInHtml(html, ancestry, snippet);
    if (found === null) return null;
    const { confidence, line, column } = found;
    return {
      at: { file: relative(this.#root, file).split(sep).join("/"), line, column },
      confidence,
    };
  }

  #read(file: string): Promise<string | null> {
    let text = this.#files.get(file);
    if (text === undefined) {
      text = (async () => {
        const [dir, real] = await Promise.all([
          realpath(this.#dir).catch(() => this.#dir),
          realpath(file).catch(() => null),
        ]);
        if (real === null || !real.startsWith(dir + sep) || !/\.html?$/i.test(real)) return null;
        return readFile(real, "utf8").catch(() => null);
      })();
      this.#files.set(file, text);
    }
    return text;
  }
}
