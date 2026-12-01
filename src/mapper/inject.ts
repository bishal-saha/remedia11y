/**
 * The build-time half of source mapping: give every host JSX element (<img>, <button>, <my-widget>)
 * an attribute that says where it is written, `data-r11y-src="components/Card.tsx:8:7"`.
 *
 * At scan time the attribute is in the DOM, so a finding's element tells us its own source line
 * without any React internals. Components (<Button>), fragments and member tags (<motion.div>) are
 * left alone: an attribute on a component is just a prop, and the component may ignore it or pass
 * it to the wrong element.
 *
 * Only the attribute text is inserted (magic-string); nothing else in the file moves, and the
 * returned source map lets the bundler point errors at the original code.
 */
import { relative, sep } from "node:path";
import { parse } from "@babel/parser";
import MagicString, { type SourceMap } from "magic-string";

export const SOURCE_ATTRIBUTE = "data-r11y-src";

export interface InjectResult {
  code: string;
  /** null when nothing was changed. */
  map: SourceMap | null;
  /** How many elements got the attribute. */
  count: number;
}

/** The parts of a Babel AST node this file looks at. */
interface AstNode {
  type: string;
  end?: number | null;
  loc?: { start: { line: number; column: number } } | null;
  name?: AstNode | string;
  attributes?: AstNode[];
  [key: string]: unknown;
}

/** Lower-case first letter (or a dash) = an HTML/SVG/custom element, as React decides it. */
export function isHostTag(name: string): boolean {
  return /^[a-z]/.test(name) || name.includes("-");
}

/**
 * Add the attribute to every host element in a JSX/TSX file.
 * `file` is the absolute path; `root` the project directory the location is relative to.
 * Code that does not parse is returned unchanged: the bundler will report the real error.
 */
export function injectSourceAttributes(code: string, file: string, root: string): InjectResult {
  const unchanged = { code, map: null, count: 0 };
  let program: unknown;
  try {
    program = parse(code, {
      sourceType: "module",
      plugins: /\.tsx$/.test(file) ? ["jsx", "typescript"] : ["jsx"],
    }).program;
  } catch {
    return unchanged;
  }
  const where = relative(root, file).split(sep).join("/");
  const out = new MagicString(code);
  let count = 0;

  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const node = value as AstNode;
    if (node.type === "JSXOpeningElement") {
      const name = node.name as AstNode;
      const tag = typeof name.name === "string" ? name.name : "";
      const already = (node.attributes ?? []).some(
        (a) => a.type === "JSXAttribute" && (a.name as AstNode).name === SOURCE_ATTRIBUTE,
      );
      if (name.type === "JSXIdentifier" && isHostTag(tag) && !already && name.end && node.loc) {
        const { line, column } = node.loc.start;
        // A JSX expression, not a string literal: no escaping rules to get wrong.
        const value = JSON.stringify(`${where}:${line}:${column + 1}`);
        out.appendLeft(name.end, ` ${SOURCE_ATTRIBUTE}={${value}}`);
        count++;
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "loc" && child !== null && typeof child === "object") stack.push(child);
    }
  }

  if (count === 0) return unchanged;
  return {
    code: out.toString(),
    map: out.generateMap({ source: file, includeContent: true, hires: true }),
    count,
  };
}
