/**
 * Stack frames → project source lines.
 *
 * React 19 dev builds keep, on each rendered element, the JavaScript stack captured where its JSX
 * ran (`_debugStack`). Those frames point into bundled chunks: client chunks served by the dev
 * server, and for Server Components, server chunks on disk (`about://React/Server/file:///…`).
 * Source maps turn them back into project files. Lines come back right; columns do not (they
 * point at the compiled jsx() call), so columns are found later by parsing the file (jsx-at.ts).
 *
 * Safety: frames come from the page under test, so they are untrusted. Maps are fetched only from
 * the scanned site's origin and read from disk only inside the project root, and only files that
 * resolve inside the project (not node_modules) count as project files.
 */
import { readFile, realpath, stat } from "node:fs/promises";
import { SourceMap } from "node:module";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SourceLocation } from "../model.ts";

export type Resolved =
  | { kind: "project"; at: SourceLocation }
  | { kind: "external" }
  | { kind: "unknown" };

export interface Frame {
  fn: string;
  url: string;
  line: number;
  column: number;
}

const FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;

/** One V8 stack line → frame. React's server frames lose their `about://React/<env>/` wrapper. */
export function parseFrame(text: string): Frame | null {
  const match = FRAME.exec(text);
  if (match === null) return null;
  const [, fn = "", rawUrl = "", line = "0", column = "0"] = match;
  const url = rawUrl.replace(/^about:\/\/React\/[^/]+\//, "").replace(/\?\d+$/, "");
  return { fn, url, line: Number(line), column: Number(column) };
}

/** Frames inside React's JSX helpers: the component frame is the first one after them. */
const JSX_HELPERS = /(^|\.)(jsxDEV|jsxs?|createElement|fakeJSXCallSite)$/;

/**
 * The frame of the component whose JSX created the element: skip the "Error" line and React's
 * jsx helpers, take the next frame.
 */
export function creationFrame(stack: string): Frame | null {
  for (const line of stack.split("\n").slice(1)) {
    const frame = parseFrame(line);
    if (frame === null) continue;
    if (JSX_HELPERS.test(frame.fn)) continue;
    return frame;
  }
  return null;
}

const MAX_BYTES = 20 * 1024 * 1024;
/** A dev server that never answers must not stall the scan. */
const FETCH_TIMEOUT_MS = 10_000;
/** Maps kept per scan (oldest dropped first). */
const MAX_MAPS = 200;

export interface SymbolicatorOptions {
  /** Project directory: files outside it are not project files and are never read. */
  root: string;
  /** The scanned site's origin: the only place maps are fetched from. */
  origin: string;
}

/** Resolves frames to project locations; caches every map it loads (one per scan). */
export class Symbolicator {
  readonly #root: string;
  readonly #origin: string;
  readonly #maps = new Map<string, Promise<SourceMap | null>>();
  #realRoot: Promise<string> | undefined;

  constructor(options: SymbolicatorOptions) {
    this.#root = resolve(options.root);
    this.#origin = new URL(options.origin).origin;
  }

  /**
   * Where a frame came from:
   * - project: a project file and line;
   * - external: the map says it is a file outside the project (a library in node_modules);
   * - unknown: no map, or the map has nothing for this position. Not the same as "external": an
   *   unknown frame may well be the project's own code, so it must never be treated as a library.
   */
  async resolve(frame: Frame): Promise<Resolved> {
    const map = await this.#mapFor(frame.url);
    if (map === null) return { kind: "unknown" };
    const origin = map.findOrigin(frame.line, frame.column);
    if (!("fileName" in origin) || typeof origin.fileName !== "string") return { kind: "unknown" };
    const file = this.projectFile(origin.fileName, frame.url);
    return file === null
      ? { kind: "external" }
      : // Stack callers ignore the column (it points at the compiled jsx() call); CSS callers use it.
        { kind: "project", at: { file, line: origin.lineNumber, column: origin.columnNumber } };
  }

  /** The project file and line a frame came from, or null. */
  async locate(frame: Frame): Promise<SourceLocation | null> {
    const resolved = await this.resolve(frame);
    return resolved.kind === "project" ? resolved.at : null;
  }

  /**
   * A map's source name → project-relative path, or null when it is not a project file.
   * Names come as file:// URLs (Next), turbopack:///[project]/… (Turbopack client maps), or paths
   * relative to the chunk URL (Vite, where a URL path is a path from the project root).
   */
  projectFile(name: string, chunkUrl: string): string | null {
    let path: string | null = null;
    if (name.startsWith("turbopack:///[project]/")) {
      path = resolve(this.#root, name.slice("turbopack:///[project]/".length));
    } else {
      let url: URL;
      try {
        url = new URL(name, chunkUrl);
      } catch {
        return null;
      }
      if (url.protocol === "file:") path = fileURLToPath(url);
      else if (
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.origin === this.#origin
      ) {
        let pathname: string;
        try {
          pathname = decodeURIComponent(url.pathname);
        } catch {
          return null;
        }
        path = pathname.startsWith("/@fs/")
          ? pathname.slice(4)
          : resolve(this.#root, `.${pathname}`);
      }
    }
    if (path === null) return null;
    const rel = relative(this.#root, path);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
    const parts = rel.split(sep);
    if (parts.includes("node_modules") || parts[0] === ".next") return null;
    return parts.join("/");
  }

  #mapFor(url: string): Promise<SourceMap | null> {
    let map = this.#maps.get(url);
    if (map === undefined) {
      map = this.#load(url).catch(() => null);
      if (this.#maps.size >= MAX_MAPS) {
        const oldest = this.#maps.keys().next().value;
        if (oldest !== undefined) this.#maps.delete(oldest);
      }
      this.#maps.set(url, map);
    }
    return map;
  }

  async #load(chunkUrl: string): Promise<SourceMap | null> {
    const code = await this.#read(chunkUrl);
    if (code === null) return null;
    // The map comment: "//#" form in JavaScript, "/*# … */" form in CSS. (Not written out
    // literally here: tools would read it as this file's own source map.)
    const comment = /(?:\/\/|\/\*)[#@] sourceMappingURL=([^\s*]+)\s*(?:\*\/)?$/.exec(
      code.trimEnd(),
    )?.[1];
    let json: string | null = null;
    if (comment?.startsWith("data:")) {
      const comma = comment.indexOf(",");
      const body = comment.slice(comma + 1);
      json = comment.slice(0, comma).endsWith(";base64")
        ? Buffer.from(body, "base64").toString("utf8")
        : decodeURIComponent(body);
    } else {
      const mapUrl = new URL(
        comment ?? `${new URL(chunkUrl).pathname.split("/").pop()}.map`,
        chunkUrl,
      ).href;
      json = await this.#read(mapUrl);
    }
    return json === null ? null : new SourceMap(JSON.parse(json));
  }

  /** Text of a URL this scan may read: same-origin http(s), or a file inside the project root. */
  async #read(href: string): Promise<string | null> {
    const url = new URL(href);
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (url.origin !== this.#origin) return null;
      const response = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok || response.body === null) return null;
      if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) return null;
      // Read at most MAX_BYTES, whatever the server says about the length.
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > MAX_BYTES) {
          await response.body.cancel().catch(() => {});
          return null;
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString("utf8");
    }
    if (url.protocol !== "file:") return null;
    const path = await realpath(fileURLToPath(url)).catch(() => null);
    this.#realRoot ??= realpath(this.#root).catch(() => this.#root);
    const root = await this.#realRoot;
    if (path === null || !(path === root || path.startsWith(root + sep))) return null;
    if ((await stat(path)).size > MAX_BYTES) return null;
    return readFile(path, "utf8");
  }
}

/** Exported for tests: a file path as the URL form stack frames use. */
export const fileUrl = (path: string) => pathToFileURL(path).href;
