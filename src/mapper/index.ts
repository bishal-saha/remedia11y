/**
 * Map findings to source, trying each method in order of certainty. Runs inside a page state,
 * while the elements still exist.
 *
 * 1. Attribute (map.ts): the dev loader's data-r11y-src on the element → exact. No setup beyond
 *    the loader, no React internals.
 * 2. Stack (fiber.ts + stack.ts), when a project root is configured: React's creation stacks,
 *    source-mapped. Adds the owner chain (call sites) to every finding, and finds the element's
 *    own line when the loader is not installed:
 *    - the element's JSX is in the project and a JSX element starts on that line → exact;
 *    - the element comes from a library (node_modules) but a project call site is known → call-site;
 *    - a project line without a JSX element on it → heuristic.
 * 3. HTML (html.ts), for static sites (`source.static`): the element's line in the served file.
 * 4. Search (search.ts), when nothing else worked and a root is known: the one line that best
 *    matches the element's id, text and classes → heuristic (report only).
 */
import type { Page } from "playwright";
import type { Finding, OwnerLocation, SourceMapping } from "../model.ts";
import { type FiberInfo, readFibers } from "./fiber.ts";
import { StaticSite } from "./html.ts";
import { ProjectFiles } from "./jsx-at.ts";
import { mapByAttribute } from "./map.ts";
import { SourceSearch } from "./search.ts";
import { creationFrame, Symbolicator } from "./stack.ts";

/** One per scan, so maps and files are loaded once. */
export interface MappingContext {
  /** The stack method (needs a project root). */
  stack?: { symbolicator: Symbolicator; files: ProjectFiles };
  /** The HTML method (needs the static site's folder). */
  html?: StaticSite;
  /** The search fallback (needs a project root). */
  search?: SourceSearch;
}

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

export async function mapSources(
  page: Page,
  findings: readonly Finding[],
  context?: MappingContext,
): Promise<Finding[]> {
  if (findings.length === 0) return [];
  let mapped = await mapByAttribute(page, findings);
  if (context?.html !== undefined) mapped = await mapByHtml(mapped, context.html);
  if (context?.stack !== undefined) mapped = await mapByStack(page, mapped, context.stack);
  if (context?.search !== undefined) mapped = await mapBySearch(mapped, context.search);
  return mapped;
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
    const source = info ? await fromStack(info, finding.source, stack) : finding.source;
    out.push(source === undefined ? finding : { ...finding, source });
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

async function mapByHtml(findings: Finding[], site: StaticSite): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const finding of findings) {
    const ancestry = finding.ancestry[0];
    if (finding.source?.confidence === "exact" || finding.ancestry.length !== 1 || !ancestry) {
      out.push(finding);
      continue;
    }
    // Shadow-DOM paths (" >>> ") are not in the served file.
    const host = ancestry.includes(" >>> ")
      ? null
      : await site.locate(finding.pageUrl, ancestry, finding.html);
    out.push(
      host === null
        ? finding
        : { ...finding, source: { confidence: "exact", method: "html", host, owners: [] } },
    );
  }
  return out;
}

type StackContext = NonNullable<MappingContext["stack"]>;

async function fromStack(
  info: FiberInfo,
  current: SourceMapping | undefined,
  context: StackContext,
): Promise<SourceMapping | undefined> {
  const owners = await ownerLocations(info, context);
  if (current?.confidence === "exact") return { ...current, owners };

  const frame = creationFrame(info.stack);
  const line = frame === null ? null : await context.symbolicator.locate(frame);
  if (line !== null) {
    const element = await context.files.elementAt(line.file, line.line);
    return element === null
      ? { confidence: "heuristic", method: "stack", host: line, owners }
      : {
          confidence: "exact",
          method: "stack",
          host: { ...line, column: element.column },
          owners,
        };
  }
  if (owners.length > 0) return { confidence: "call-site", method: "stack", host: null, owners };
  return current === undefined ? undefined : { ...current, owners };
}

/** Each owner's call site, project files only, innermost first; columns from the JSX itself. */
async function ownerLocations(info: FiberInfo, context: StackContext): Promise<OwnerLocation[]> {
  const out: OwnerLocation[] = [];
  for (const owner of info.owners) {
    const frame = creationFrame(owner.stack);
    if (frame === null) continue;
    const at = await context.symbolicator.locate(frame);
    if (at === null) continue;
    const element = await context.files.elementAt(at.file, at.line, owner.name);
    out.push({ component: owner.name, at: { ...at, column: element?.column ?? 0 } });
  }
  return out;
}
