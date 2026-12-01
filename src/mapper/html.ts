/**
 * Static sites: map a finding to the line of the HTML file the page was served from.
 *
 * With `source.static` set, a page's URL path names its file (`/product.html`, `/` → index.html).
 * parse5 parses that file exactly as a browser would, and keeps each element's position in the
 * text. The finding's structural path (axe's `ancestry`) is walked through that tree.
 *
 * A script may have changed the page since it loaded, so the path can land on a different element.
 * The match is accepted only when the element's stable attributes (id, class, src, href, name,
 * type, for) are the same as in the finding's markup; otherwise there is no mapping at all rather
 * than a wrong one.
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
): { line: number; column: number } | null {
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
  return {
    line: current.sourceCodeLocation.startLine,
    column: current.sourceCodeLocation.startCol,
  };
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

  async locate(pageUrl: string, ancestry: string, snippet: string): Promise<SourceLocation | null> {
    let path = decodeURIComponent(new URL(pageUrl).pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = resolve(this.#dir, `.${path}`);
    const html = await this.#read(file);
    if (html === null) return null;
    const at = locateInHtml(html, ancestry, snippet);
    if (at === null) return null;
    return { file: relative(this.#root, file).split(sep).join("/"), ...at };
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
