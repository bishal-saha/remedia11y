/**
 * Find, in a source file, the element a mapping points at, with the text ranges a codemod edits.
 * JSX through @babel/parser, HTML through parse5: both give exact offsets, so edits touch nothing
 * else in the file.
 */
import { parse as parseJs } from "@babel/parser";
import { type DefaultTreeAdapterMap, parse as parseHtml } from "parse5";

/** Offset of a 1-based line and column in a text. */
export function offsetOf(text: string, line: number, column: number): number {
  let offset = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf("\n", offset);
    if (next === -1) return -1;
    offset = next + 1;
  }
  return offset + column - 1;
}

export interface AttributeRange {
  name: string;
  /** Literal value, or null for an expression (`{…}`) or no value. */
  value: string | null;
  /** For `name={identifier}`: the identifier (JSX only). */
  identifier?: string;
  start: number;
  end: number;
}

/** One element as found in a file: the ranges of its tag names and attributes. */
export interface ElementRanges {
  kind: "jsx" | "html";
  tag: string;
  /** Range of the tag name in the opening tag. */
  openName: { start: number; end: number };
  /** Range of the tag name in the closing tag (null when self-closing / void). */
  closeName: { start: number; end: number } | null;
  /** End of the opening tag's attributes: where a new attribute goes (before ">" or "/>"). */
  attributesEnd: number;
  attributes: AttributeRange[];
  /** JSX `{...props}`: attributes we cannot see, so a codemod cannot know what is set. */
  hasSpread: boolean;
}

export const isHtmlFile = (file: string) => /\.html?$/i.test(file);
export const isJsxFile = (file: string) => /\.[jt]sx$/i.test(file);

interface AstNode {
  type: string;
  start?: number | null;
  end?: number | null;
  [key: string]: unknown;
}

/** The JSX element whose opening "<" is at `offset`. */
export function jsxElementAt(code: string, file: string, offset: number): ElementRanges | null {
  let program: unknown;
  try {
    program = parseJs(code, {
      sourceType: "module",
      plugins: /\.tsx$/i.test(file) ? ["jsx", "typescript"] : ["jsx"],
    }).program;
  } catch {
    return null;
  }
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const node = value as AstNode;
    if (node.type === "JSXElement") {
      const open = node.openingElement as AstNode;
      if (open.start === offset) {
        const name = open.name as AstNode;
        if (name.type !== "JSXIdentifier") return null;
        const close = node.closingElement as AstNode | null;
        const closeName = close ? (close.name as AstNode) : null;
        const attributes: AttributeRange[] = [];
        let hasSpread = false;
        for (const attr of (open.attributes as AstNode[]) ?? []) {
          if (attr.type === "JSXSpreadAttribute") hasSpread = true;
          if (attr.type !== "JSXAttribute") continue;
          const attrName = attr.name as AstNode;
          const attrValue = attr.value as AstNode | null;
          const expression =
            attrValue?.type === "JSXExpressionContainer" ? (attrValue.expression as AstNode) : null;
          attributes.push({
            name: String(attrName.name),
            value: attrValue?.type === "StringLiteral" ? String(attrValue.value) : null,
            ...(expression?.type === "Identifier" ? { identifier: String(expression.name) } : {}),
            start: attr.start as number,
            end: attr.end as number,
          });
        }
        const selfClosing = Boolean(open.selfClosing);
        return {
          kind: "jsx",
          tag: String(name.name),
          openName: { start: name.start as number, end: name.end as number },
          closeName: closeName
            ? { start: closeName.start as number, end: closeName.end as number }
            : null,
          // Before "/>" or ">": scan back over whitespace from the end of the opening tag.
          attributesEnd: trimBack(code, (open.end as number) - (selfClosing ? 2 : 1)),
          attributes,
          hasSpread,
        };
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "loc" && child !== null && typeof child === "object") stack.push(child);
    }
  }
  return null;
}

function trimBack(text: string, at: number): number {
  let i = at;
  while (i > 0 && /\s/.test(text[i - 1] ?? "")) i--;
  return i;
}

type HtmlNode = DefaultTreeAdapterMap["node"];

/** The HTML element whose start tag begins at `offset`. */
export function htmlElementAt(html: string, offset: number): ElementRanges | null {
  const document = parseHtml(html, { sourceCodeLocationInfo: true });
  const stack: HtmlNode[] = [...document.childNodes];
  while (stack.length > 0) {
    const node = stack.pop() as HtmlNode;
    if (!("tagName" in node)) continue;
    const location = node.sourceCodeLocation;
    if (location?.startTag && location.startTag.startOffset === offset) {
      const tag = node.tagName;
      const start = location.startTag.startOffset + 1;
      const attributes: AttributeRange[] = node.attrs.map((a: { name: string; value: string }) => {
        const at = location.attrs?.[a.name];
        return {
          name: a.name,
          value: a.value,
          start: at?.startOffset ?? -1,
          end: at?.endOffset ?? -1,
        };
      });
      const tagEnd = location.startTag.endOffset;
      const selfClosing = html.slice(tagEnd - 2, tagEnd) === "/>";
      return {
        kind: "html",
        tag,
        openName: { start, end: start + tag.length },
        closeName: location.endTag
          ? {
              start: location.endTag.startOffset + 2,
              end: location.endTag.startOffset + 2 + tag.length,
            }
          : null,
        attributesEnd: trimBack(html, tagEnd - (selfClosing ? 2 : 1)),
        attributes: attributes.filter((a) => a.start >= 0),
        hasSpread: false,
      };
    }
    if ("childNodes" in node) stack.push(...node.childNodes);
    const content = (node as { content?: { childNodes: HtmlNode[] } }).content;
    if (content) stack.push(...content.childNodes);
  }
  return null;
}

/** The element a host location names, in whichever language the file is. */
export function elementAt(
  text: string,
  file: string,
  line: number,
  column: number,
): ElementRanges | null {
  const offset = offsetOf(text, line, column);
  if (offset < 0) return null;
  if (isHtmlFile(file)) return htmlElementAt(text, offset);
  if (isJsxFile(file)) return jsxElementAt(text, file, offset);
  return null;
}

/** Range to delete for an attribute, including the whitespace before it. */
export function attributeRemoval(
  text: string,
  attr: AttributeRange,
): { start: number; end: number } {
  return { start: trimBack(text, attr.start), end: attr.end };
}

/**
 * The props a component destructures, for the function that contains `offset`:
 * `function Card({ name, alt })` → ["name", "alt"]. null when it is not destructured (or no
 * function contains it): then an identifier cannot be told apart from a local variable.
 */
export function enclosingProps(code: string, file: string, offset: number): string[] | null {
  return enclosingComponent(code, file, offset)?.props ?? null;
}

/**
 * The innermost function containing `offset`: its name (function Card / const Card = () =>) and
 * the props it destructures. null when it does not destructure its first parameter.
 */
export function enclosingComponent(
  code: string,
  file: string,
  offset: number,
): { name: string | null; props: string[] } | null {
  let program: unknown;
  try {
    program = parseJs(code, {
      sourceType: "module",
      plugins: /\.tsx$/i.test(file) ? ["jsx", "typescript"] : ["jsx"],
    }).program;
  } catch {
    return null;
  }
  let best: AstNode | null = null;
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      stack.push(...value);
      continue;
    }
    const node = value as AstNode;
    const isFunction = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(
      node.type,
    );
    if (isFunction && (node.start ?? 0) <= offset && offset < (node.end ?? 0)) {
      // Innermost wins: a later (deeper) match has a later start.
      if (best === null || (node.start ?? 0) >= (best.start ?? 0)) best = node;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "loc" && child !== null && typeof child === "object") stack.push(child);
    }
  }
  const param = (best?.params as AstNode[] | undefined)?.[0];
  if (best === null || param?.type !== "ObjectPattern") return null;
  const props = (param.properties as AstNode[])
    .filter((p) => p.type === "ObjectProperty")
    .map((p) => (p.key as AstNode).name)
    .filter((name): name is string => typeof name === "string");
  // function Card() {} has its own id; const Card = () => {} is named by the declarator.
  let name = ((best.id as AstNode | null)?.name as string | undefined) ?? null;
  if (name === null) {
    const stack2: unknown[] = [program];
    while (stack2.length > 0 && name === null) {
      const value = stack2.pop();
      if (value === null || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        stack2.push(...value);
        continue;
      }
      const node = value as AstNode;
      if (node.type === "VariableDeclarator" && node.init === best) {
        name = ((node.id as AstNode).name as string | undefined) ?? null;
      }
      for (const [key, child] of Object.entries(node)) {
        if (key !== "loc" && child !== null && typeof child === "object") stack2.push(child);
      }
    }
  }
  return { name, props };
}
