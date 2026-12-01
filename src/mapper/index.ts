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
 */
import type { Page } from "playwright";
import type { Finding, OwnerLocation, SourceMapping } from "../model.ts";
import { type FiberInfo, readFibers } from "./fiber.ts";
import { ProjectFiles } from "./jsx-at.ts";
import { mapByAttribute } from "./map.ts";
import { creationFrame, Symbolicator } from "./stack.ts";

/** What the stack method needs; one per scan, so maps and files are loaded once. */
export interface MappingContext {
  symbolicator: Symbolicator;
  files: ProjectFiles;
}

export function mappingContext(root: string, siteUrl: string): MappingContext {
  return {
    symbolicator: new Symbolicator({ root, origin: siteUrl }),
    files: new ProjectFiles(root),
  };
}

export async function mapSources(
  page: Page,
  findings: readonly Finding[],
  context?: MappingContext,
): Promise<Finding[]> {
  if (findings.length === 0) return [];
  const byAttribute = await mapByAttribute(page, findings);
  if (context === undefined) return byAttribute;
  const fibers = await readFibers(
    page,
    byAttribute.map((f) =>
      f.source === undefined || f.source.method === "attribute" || f.source.method === "ancestor"
        ? f.target
        : null,
    ),
  );
  const out: Finding[] = [];
  for (const [i, finding] of byAttribute.entries()) {
    const info = fibers[i];
    const source = info ? await fromStack(info, finding.source, context) : finding.source;
    out.push(source === undefined ? finding : { ...finding, source });
  }
  return out;
}

async function fromStack(
  info: FiberInfo,
  current: SourceMapping | undefined,
  context: MappingContext,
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
async function ownerLocations(info: FiberInfo, context: MappingContext): Promise<OwnerLocation[]> {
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
