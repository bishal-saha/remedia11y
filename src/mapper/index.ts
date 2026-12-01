/**
 * Map findings to source, trying each method in order of certainty. Runs inside a page state,
 * while the elements still exist.
 *
 * 1. Attribute (map.ts): the dev loader's data-r11y-src on the element → exact. With a project
 *    root, the claim is checked against the code: that file must have a <tag> starting at that
 *    line and column, or the location is only a guess.
 * 2. HTML (html.ts), for static sites (`source.static`): the element's line in the served file.
 * 3. Stack (fiber.ts + stack.ts), when a project root is configured: React's creation stacks,
 *    source-mapped. Adds the owner chain (call sites) to every finding, and finds the element's
 *    own line when the loader is not installed:
 *    - the element's frame is a project line with exactly one <tag> on it → exact;
 *    - the frame is positively a library file (node_modules) and a project call site is known
 *      → call-site;
 *    - anything less certain (no map, several <tag>s on the line, no <tag> at all) → heuristic.
 * 4. Search (search.ts), when nothing else worked and a root is known: the one line that best
 *    matches the element's id, text and classes → heuristic (report only).
 *
 * Phase 4 edits `exact` and `call-site` locations automatically, so every rule here prefers a
 * guess labelled as one over a confident wrong answer. A method that fails (a bad map, an
 * unreadable file) leaves the findings as they were; mapping never fails a page.
 */
import type { Page } from "playwright";
import type { Finding, OwnerLocation, SourceLocation, SourceMapping } from "../model.ts";
import { type FiberInfo, readFibers } from "./fiber.ts";
import { StaticSite } from "./html.ts";
import { ProjectFiles } from "./jsx-at.ts";
import { mapByAttribute } from "./map.ts";
import { SourceSearch } from "./search.ts";
import { creationFrame, Symbolicator } from "./stack.ts";

/** One per scan, so maps and files are loaded once. */
export interface MappingContext {
  /** The stack method and attribute checks (need a project root). */
  stack?: { symbolicator: Symbolicator; files: ProjectFiles };
  /** The HTML method (needs the static site's folder). */
  html?: StaticSite;
  /** The search fallback (needs a project root). */
  search?: SourceSearch;
}

type StackContext = NonNullable<MappingContext["stack"]>;

export function mappingContext(
  source: { root?: string | undefined; static?: string | undefined },
  siteUrl: string,
): MappingContext | undefined {
  const { root } = source;
  const context: MappingContext = {};
  if (root !== undefined) {
    context.stack = {
      symbolicator: new Symbolicator({ root, origin: siteUrl }),
      files: new ProjectFiles(root),
    };
    context.search = new SourceSearch(root);
  }
  if (source.static !== undefined) context.html = new StaticSite(source.static, root);
  return context.stack === undefined && context.html === undefined ? undefined : context;
}

/** Run one method; if it throws, keep what we had. */
async function guarded(
  findings: Finding[],
  method: (findings: Finding[]) => Promise<Finding[]>,
): Promise<Finding[]> {
  try {
    return await method(findings);
  } catch {
    return findings;
  }
}

export async function mapSources(
  page: Page,
  findings: readonly Finding[],
  context?: MappingContext,
): Promise<Finding[]> {
  if (findings.length === 0) return [];
  let mapped = await guarded([...findings], (f) => mapByAttribute(page, f));
  const { stack, html, search } = context ?? {};
  if (stack !== undefined) mapped = await guarded(mapped, (f) => verifyAttributes(f, stack));
  if (html !== undefined) mapped = await guarded(mapped, (f) => mapByHtml(f, html));
  if (stack !== undefined) mapped = await guarded(mapped, (f) => mapByStack(page, f, stack));
  if (search !== undefined) mapped = await guarded(mapped, (f) => mapBySearch(f, search));
  return mapped;
}

/** The tag of the finding's element, from its markup ("<img src…>" → "img"). */
const tagOf = (finding: Finding) => /^\s*<([a-zA-Z][\w-]*)/.exec(finding.html)?.[1]?.toLowerCase();

/** The file really has a <tag> starting at host's line and column. */
async function writtenThere(files: ProjectFiles, host: SourceLocation, tag: string | undefined) {
  if (tag === undefined) return false;
  const elements = await files.elementsAt(host.file, host.line);
  return elements.some((e) => e.name === tag && e.column === host.column);
}

/**
 * The attribute comes from the page: confirm it before trusting it as exact. A path relative to a
 * different base (a monorepo, a config elsewhere) or an edited file fails the check.
 */
async function verifyAttributes(findings: Finding[], stack: StackContext): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const finding of findings) {
    const source = finding.source;
    if (source?.method !== "attribute" || source.confidence !== "exact" || source.host === null) {
      out.push(finding);
      continue;
    }
    const ok = await writtenThere(stack.files, source.host, tagOf(finding));
    out.push(ok ? finding : { ...finding, source: { ...source, confidence: "heuristic" } });
  }
  return out;
}

async function mapByHtml(findings: Finding[], site: StaticSite): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const finding of findings) {
    const ancestry = finding.ancestry[0];
    if (finding.source?.confidence === "exact" || finding.ancestry.length !== 1 || !ancestry) {
      out.push(finding);
      continue;
    }
    // Shadow-DOM paths (" >>> ") are not in the served file.
    const found = ancestry.includes(" >>> ")
      ? null
      : await site.locate(finding.pageUrl, ancestry, finding.html);
    out.push(
      found === null
        ? finding
        : {
            ...finding,
            source: { confidence: found.confidence, method: "html", host: found.at, owners: [] },
          },
    );
  }
  return out;
}

async function mapByStack(
  page: Page,
  findings: Finding[],
  stack: StackContext,
): Promise<Finding[]> {
  const fibers = await readFibers(
    page,
    findings.map((f) =>
      f.source === undefined || f.source.method === "attribute" || f.source.method === "ancestor"
        ? f.target
        : null,
    ),
  );
  const out: Finding[] = [];
  for (const [i, finding] of findings.entries()) {
    const info = fibers[i];
    let source = finding.source;
    try {
      if (info) source = await fromStack(info, finding.source, stack);
    } catch {
      // keep what we had for this finding
    }
    out.push(source === undefined ? finding : { ...finding, source });
  }
  return out;
}

async function fromStack(
  info: FiberInfo,
  current: SourceMapping | undefined,
  context: StackContext,
): Promise<SourceMapping | undefined> {
  const owners = await ownerLocations(info, context);
  if (current?.confidence === "exact") return { ...current, owners };

  const frame = creationFrame(info.stack);
  const resolved =
    frame === null ? ({ kind: "unknown" } as const) : await context.symbolicator.resolve(frame);
  if (resolved.kind === "project") {
    const { at } = resolved;
    const sameTag = (await context.files.elementsAt(at.file, at.line)).filter(
      (e) => e.name === info.tag,
    );
    const only = sameTag.length === 1 ? sameTag[0] : undefined;
    return only === undefined
      ? // Several <tag>s on that line, or none written as <tag> (createElement, a variable tag):
        // the line is right but which element is not certain.
        { confidence: "heuristic", method: "stack", host: { ...at, column: 0 }, owners }
      : { confidence: "exact", method: "stack", host: { ...at, column: only.column }, owners };
  }
  if (resolved.kind === "external" && owners.length > 0) {
    return { confidence: "call-site", method: "stack", host: null, owners };
  }
  // No usable answer for the element itself: keep the earlier guess, now with call sites.
  if (current !== undefined) return { ...current, owners };
  return owners.length > 0
    ? { confidence: "heuristic", method: "stack", host: null, owners }
    : undefined;
}

/**
 * Each owner's call site, project files only, innermost first. The line must really use the
 * component: an element with its name, or the line's only component element (names can differ,
 * e.g. next/link's `LinkComponent` is written <Link>). Otherwise the owner is left out.
 */
async function ownerLocations(info: FiberInfo, context: StackContext): Promise<OwnerLocation[]> {
  const out: OwnerLocation[] = [];
  for (const owner of info.owners) {
    const frame = creationFrame(owner.stack);
    if (frame === null) continue;
    const at = await context.symbolicator.locate(frame);
    if (at === null) continue;
    const elements = await context.files.elementsAt(at.file, at.line);
    const components = elements.filter((e) => /^[A-Z]|\./.test(e.name));
    const element =
      elements.find((e) => e.name === owner.name) ??
      (components.length === 1 ? components[0] : undefined);
    if (element === undefined) continue;
    out.push({ component: owner.name, at: { ...at, column: element.column } });
  }
  return out;
}

async function mapBySearch(findings: Finding[], search: SourceSearch): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const finding of findings) {
    const host = finding.source === undefined ? await search.find(finding.html) : null;
    out.push(
      host === null
        ? finding
        : { ...finding, source: { confidence: "heuristic", method: "search", host, owners: [] } },
    );
  }
  return out;
}
