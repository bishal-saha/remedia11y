/**
 * The CI baseline: the accessibility issues a project already knows about, committed next to its
 * code, so CI fails only on what a change makes worse.
 *
 * Every entry is in one of four states after a scan:
 * - known: still there (matched by fingerprint, or by loose fingerprint in the same file when the
 *   line moved);
 * - stale: gone although the scan did look where it was. The entry must be removed, otherwise the
 *   issue could come back unnoticed (design §11.5);
 * - not checked: none of the places it was seen were scanned this time (a smaller crawl, a page or
 *   menu that failed to open). Not reaching a page is not a fix;
 * and every issue not matched by an entry is new.
 *
 * Pages are stored as paths ("/shop?page=2"), not full URLs: CI serves the app on another host or
 * port than the laptop that wrote the baseline.
 */
import { z } from "zod";
import type { PageRecord, ScanResult } from "../crawl/crawler.ts";
import { fixLocation, type Issue } from "../group.ts";

export const BASELINE_VERSION = 1;
/** Places kept per entry: enough to know where to look, small enough to keep diffs readable. */
export const MAX_PLACES = 25;

const Place = z.strictObject({ page: z.string().startsWith("/"), state: z.string().min(1) });

const Entry = z.strictObject({
  fingerprint: z.string().min(1),
  looseFingerprint: z.string().min(1),
  ruleId: z.string().min(1),
  impact: z.enum(["minor", "moderate", "serious", "critical"]).nullable(),
  wcag: z.array(z.string()),
  /** "file:line" where the fix goes, when the scan mapped it to source. */
  source: z.string().nullable(),
  places: z.array(Place).min(1),
  /** What the element is, for people reading the file (axe's selector). */
  target: z.string(),
  /** A person's note ("accepted until the redesign"); kept when the baseline is updated. */
  note: z.string().optional(),
});

const BaselineSchema = z.strictObject({
  version: z.literal(BASELINE_VERSION),
  tool: z.string(),
  url: z.string(),
  entries: z.array(Entry),
});

export type BaselineEntry = z.infer<typeof Entry>;
export type Baseline = z.infer<typeof BaselineSchema>;
export type Place = z.infer<typeof Place>;

export interface Comparison {
  new: Issue[];
  known: { issue: Issue; entry: BaselineEntry }[];
  stale: BaselineEntry[];
  notChecked: BaselineEntry[];
}

export class BaselineError extends Error {
  override name = "BaselineError";
}

/** "http://localhost:3000/shop?page=2#top" → "/shop?page=2". */
export function pathOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

function sourceOf(issue: Issue): string | null {
  const at = fixLocation(issue.source);
  return at === null ? null : `${at.file}:${at.line}`;
}

function placesOf(issue: Issue): Place[] {
  const seen = new Map<string, Place>();
  for (const o of issue.occurrences) {
    const place = { page: pathOf(o.pageUrl), state: o.state };
    seen.set(`${place.page}\n${place.state}`, place);
  }
  return [...seen.values()].sort(byPlace).slice(0, MAX_PLACES);
}

const byPlace = (a: Place, b: Place) =>
  a.page === b.page ? a.state.localeCompare(b.state) : a.page.localeCompare(b.page);

export function entryOf(issue: Issue): BaselineEntry {
  return {
    fingerprint: issue.fingerprint,
    looseFingerprint: issue.looseFingerprint,
    ruleId: issue.ruleId,
    impact: issue.impact,
    wcag: [...issue.wcag.criteria],
    source: sourceOf(issue),
    places: placesOf(issue),
    target: issue.occurrences[0]?.target.join(" ") ?? "",
  };
}

const byEntry = (a: BaselineEntry, b: BaselineEntry) =>
  a.ruleId === b.ruleId
    ? a.fingerprint.localeCompare(b.fingerprint)
    : a.ruleId.localeCompare(b.ruleId);

export function createBaseline(issues: readonly Issue[], url: string, tool: string): Baseline {
  return {
    version: BASELINE_VERSION,
    tool,
    url,
    entries: issues.map(entryOf).sort(byEntry),
  };
}

/** Stable text: sorted entries, two-space JSON, trailing newline, so diffs stay small. */
export function serialiseBaseline(baseline: Baseline): string {
  return `${JSON.stringify({ ...baseline, entries: [...baseline.entries].sort(byEntry) }, null, 2)}\n`;
}

export function parseBaseline(text: string, file = "baseline"): Baseline {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new BaselineError(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  const parsed = BaselineSchema.safeParse(data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new BaselineError(
      `${file} is not a remedia11y baseline: ${first?.path.join(".") || "(top)"}: ${first?.message ?? "invalid"}`,
    );
  }
  return parsed.data;
}

/**
 * Was this entry looked for in this scan? Yes when at least one of its places (page + state) was
 * scanned without error. A page that was not reached, a menu that did not open, or a state whose
 * checks failed or did not finish (the keyboard walk hit its limit) says nothing about whether
 * the issue is fixed.
 */
export function wasChecked(
  entry: BaselineEntry,
  pages: readonly PageRecord[],
  /** Rules and checks that ran in this scan (when recorded): an entry whose rule did not run was not looked for. */
  ran?: ReadonlySet<string>,
): boolean {
  if (ran !== undefined && !ran.has(entry.ruleId)) return false;
  const scanned = new Map<string, PageRecord>();
  for (const page of pages) if (page.status === "scanned") scanned.set(pathOf(page.url), page);
  return entry.places.some((place) => {
    const page = scanned.get(place.page);
    if (page === undefined || !page.states.includes(place.state)) return false;
    return !page.stateErrors.some((e) => e.startsWith(`${place.state}: `));
  });
}

export function compareBaseline(
  baseline: Baseline,
  issues: readonly Issue[],
  scan: Pick<ScanResult, "pages" | "coverage">,
): Comparison {
  const unclaimed = new Set(baseline.entries);
  const known: Comparison["known"] = [];
  const rest: Issue[] = [];
  // 1. Same fingerprint: the same issue at the same place.
  const byPrint = new Map<string, BaselineEntry[]>();
  for (const entry of baseline.entries) {
    byPrint.set(entry.fingerprint, [...(byPrint.get(entry.fingerprint) ?? []), entry]);
  }
  for (const issue of issues) {
    const entry = byPrint.get(issue.fingerprint)?.find((e) => unclaimed.has(e));
    if (entry === undefined) rest.push(issue);
    else {
      unclaimed.delete(entry);
      known.push({ issue, entry });
    }
  }
  // 2. Same loose fingerprint and rule: the line moved. Same file, nearest line; an entry or issue
  //    without a location matches any. Different files are different issues.
  const fresh: Issue[] = [];
  for (const issue of rest) {
    const entry = nearestEntry(issue, [...unclaimed]);
    if (entry === undefined) fresh.push(issue);
    else {
      unclaimed.delete(entry);
      known.push({ issue, entry });
    }
  }
  // A rule that no longer runs (a check switched off, a best-practice rule from before axe was
  // limited to WCAG tags) cannot make its entries stale.
  const ran = scan.coverage === undefined ? undefined : new Set(scan.coverage.ran);
  const stale: BaselineEntry[] = [];
  const notChecked: BaselineEntry[] = [];
  for (const entry of baseline.entries) {
    if (!unclaimed.has(entry)) continue;
    (wasChecked(entry, scan.pages, ran) ? stale : notChecked).push(entry);
  }
  return { new: fresh, known, stale, notChecked };
}

function nearestEntry(issue: Issue, entries: BaselineEntry[]): BaselineEntry | undefined {
  const here = sourceOf(issue);
  let best: BaselineEntry | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    if (entry.looseFingerprint !== issue.looseFingerprint || entry.ruleId !== issue.ruleId)
      continue;
    let distance: number;
    if (here === null || entry.source === null) distance = 1e6;
    else {
      const [fileA, lineA] = splitSource(here);
      const [fileB, lineB] = splitSource(entry.source);
      if (fileA !== fileB) continue;
      distance = Math.abs(lineA - lineB);
    }
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    }
  }
  return best;
}

function splitSource(source: string): [string, number] {
  const at = source.lastIndexOf(":");
  return [source.slice(0, at), Number(source.slice(at + 1))];
}

/**
 * The baseline after accepting this scan: stale entries dropped, new issues added, known entries
 * refreshed (their line may have moved) with their notes kept, not-checked entries kept as they
 * were (nothing was learnt about them).
 */
export function updateBaseline(
  baseline: Baseline,
  comparison: Comparison,
  url: string,
  tool: string,
): Baseline {
  const entries: BaselineEntry[] = [
    ...comparison.known.map(({ issue, entry }) => ({
      ...entryOf(issue),
      ...(entry.note === undefined ? {} : { note: entry.note }),
    })),
    ...comparison.notChecked,
    ...comparison.new.map(entryOf),
  ];
  return { ...baseline, tool, url, entries: entries.sort(byEntry) };
}
