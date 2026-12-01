/**
 * Find the JSX element that starts on a given line of a project file, to turn "line 9" (what a
 * source-mapped stack frame gives) into "line 9, column 7, and it really is a JSX element".
 *
 * Files are read only from inside the project root, once each per scan.
 */
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { parse } from "@babel/parser";

export interface JsxElementAt {
  /** 1-based column of the "<". */
  column: number;
  /** Tag as written: "img", "Button", "motion.div". */
  name: string;
}

interface AstNode {
  type: string;
  loc?: { start: { line: number; column: number } } | null;
  [key: string]: unknown;
}

function nameOf(node: AstNode | undefined): string {
  if (node === undefined) return "";
  if (node.type === "JSXIdentifier") return String(node.name);
  if (node.type === "JSXMemberExpression") {
    return `${nameOf(node.object as AstNode)}.${nameOf(node.property as AstNode)}`;
  }
  if (node.type === "JSXNamespacedName") {
    return `${nameOf(node.namespace as AstNode)}:${nameOf(node.name as AstNode)}`;
  }
  return "";
}

/** Every JSX opening element in the code, in document order. Null when it does not parse. */
export function jsxElements(
  code: string,
  file: string,
): (JsxElementAt & { line: number })[] | null {
  let program: unknown;
  try {
    program = parse(code, {
      sourceType: "module",
      plugins: /\.tsx$/.test(file) ? ["jsx", "typescript"] : ["jsx"],
      errorRecovery: true,
    }).program;
  } catch {
    return null;
  }
  const out: (JsxElementAt & { line: number })[] = [];
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const node = value as AstNode;
    if (node.type === "JSXOpeningElement" && node.loc) {
      out.push({
        line: node.loc.start.line,
        column: node.loc.start.column + 1,
        name: nameOf(node.name as AstNode),
      });
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "loc" && child !== null && typeof child === "object") stack.push(child);
    }
  }
  return out.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** The project's source files, read lazily and only from inside the root. */
export class ProjectFiles {
  readonly #root: string;
  readonly #cache = new Map<string, Promise<(JsxElementAt & { line: number })[] | null>>();
  #realRoot: Promise<string> | undefined;

  constructor(root: string) {
    this.#root = resolve(root);
  }

  /**
   * The JSX element starting on `line` of `file` (project-relative). With `name`, an element of
   * that name wins over others on the same line. Null when the line has no JSX element.
   */
  async elementAt(file: string, line: number, name?: string): Promise<JsxElementAt | null> {
    const elements = await this.#elements(file);
    if (elements === null) return null;
    const onLine = elements.filter((e) => e.line === line);
    const match =
      (name === undefined ? undefined : onLine.find((e) => e.name === name)) ?? onLine[0];
    return match === undefined ? null : { column: match.column, name: match.name };
  }

  /** Every JSX element starting on `line` of `file`, in order (empty when none or unreadable). */
  async elementsAt(file: string, line: number): Promise<JsxElementAt[]> {
    const elements = await this.#elements(file);
    return (elements ?? [])
      .filter((e) => e.line === line)
      .map((e) => ({ column: e.column, name: e.name }));
  }

  #elements(file: string) {
    let found = this.#cache.get(file);
    if (found === undefined) {
      found = this.#read(file).then((code) => (code === null ? null : jsxElements(code, file)));
      this.#cache.set(file, found);
    }
    return found;
  }

  async #read(file: string): Promise<string | null> {
    this.#realRoot ??= realpath(this.#root).catch(() => this.#root);
    const root = await this.#realRoot;
    const path = await realpath(resolve(this.#root, file)).catch(() => null);
    if (path === null || !path.startsWith(root + sep)) return null;
    return readFile(path, "utf8").catch(() => null);
  }
}
