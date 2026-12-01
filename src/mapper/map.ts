/**
 * Scan-time half of source mapping: find each finding's element in the live page and read where
 * it was written.
 *
 * Method A (this file): the data-r11y-src attribute the dev loader added.
 * - On the element itself → `exact`: this JSX element rendered it.
 * - Only on an ancestor → `heuristic`: the nearest enclosing JSX we know of. Often right, never
 *   certain (the element may come from a library component inside it), so report only.
 * Later methods (stack, html, search) fill in what this one cannot.
 */
import type { Page } from "playwright";
import type { Finding, SourceLocation, SourceMapping } from "../model.ts";
import { SOURCE_ATTRIBUTE } from "./inject.ts";

/** "components/Card.tsx:8:7" → location; anything else → null (the value comes from the page). */
export function parseSourceAttribute(value: string | null): SourceLocation | null {
  if (value === null) return null;
  const match = /^([^\0:]+):(\d{1,7}):(\d{1,7})$/.exec(value);
  if (match === null) return null;
  const [, file, line, column] = match as unknown as [string, string, string, string];
  // Relative, "/"-separated, no way up: a backslash could be a Windows "..\\".
  if (file.startsWith("/") || file.includes("\\") || file.split("/").includes("..")) return null;
  return { file, line: Number(line), column: Number(column) };
}

/** What the page tells us about one finding's element. */
interface ElementSource {
  /** The element was found from the finding's target. */
  found: boolean;
  own: string | null;
  ancestor: string | null;
}

/**
 * Add `source` to every finding whose element can be found and carries (or sits inside) a
 * data-r11y-src attribute. Findings are returned in the same order; ones already mapped are kept.
 */
export async function mapByAttribute(page: Page, findings: readonly Finding[]): Promise<Finding[]> {
  const pending = findings.map((f) => (f.source === undefined ? f.target : null));
  if (pending.every((t) => t === null)) return [...findings];
  const sources: (ElementSource | null)[] = await page.evaluate(
    ({ targets, attribute }) => {
      /** axe-style target: one entry per iframe hop (not followed), shadow hops joined by >>>. */
      const resolve = (target: string[]): Element | null => {
        if (target.length !== 1) return null;
        let scope: Document | ShadowRoot = document;
        let el: Element | null = null;
        for (const part of (target[0] ?? "").split(" >>> ")) {
          try {
            el = scope.querySelector(part);
          } catch {
            return null;
          }
          if (el === null) return null;
          if (el.shadowRoot) scope = el.shadowRoot;
        }
        return el;
      };
      return targets.map((target) => {
        if (target === null) return null;
        const el = resolve(target);
        if (el === null) return { found: false, own: null, ancestor: null };
        return {
          found: true,
          own: el.getAttribute(attribute),
          ancestor: el.parentElement?.closest(`[${attribute}]`)?.getAttribute(attribute) ?? null,
        };
      });
    },
    { targets: pending, attribute: SOURCE_ATTRIBUTE },
  );

  return findings.map((finding, i) => {
    const seen = sources[i];
    if (seen === null || seen === undefined || !seen.found) return finding;
    const own = parseSourceAttribute(seen.own);
    const ancestor = parseSourceAttribute(seen.ancestor);
    let source: SourceMapping | undefined;
    if (own !== null) source = { confidence: "exact", method: "attribute", host: own, owners: [] };
    else if (ancestor !== null) {
      source = { confidence: "heuristic", method: "ancestor", host: ancestor, owners: [] };
    }
    return source === undefined ? finding : { ...finding, source };
  });
}
