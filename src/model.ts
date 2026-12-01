/**
 * The data every later stage shares: one axe result node becomes one Finding;
 * findings with the same root cause are grouped into one Issue (see group.ts).
 */

export type Impact = "minor" | "moderate" | "serious" | "critical";
export type WcagLevel = "A" | "AA" | "AAA";
export type WcagVersion = "2.0" | "2.1" | "2.2";

export interface WcagInfo {
  /** Success criteria such as "1.1.1" or "2.5.8". */
  criteria: string[];
  level: WcagLevel | null;
  version: WcagVersion | null;
  /** EN 301 549 clauses such as "9.1.1.1" (only where axe tags them). */
  en301549: string[];
  /** axe best-practice rule: useful, but not a WCAG failure. */
  bestPractice: boolean;
}

export interface Finding {
  ruleId: string;
  impact: Impact | null;
  wcag: WcagInfo;
  help: string;
  helpUrl: string;
  /** Normalised URL of the page the finding was seen on. */
  pageUrl: string;
  /** "default", "toggle: <name>" or "journey: <name>". */
  state: string;
  /** axe's shortest unique selector; one entry per iframe hop, shadow-DOM hops joined by " >>> ". */
  target: string[];
  /** Full structural path ("html > body > main:nth-child(2) > img"), same hop rules; used for grouping. */
  ancestry: string[];
  /** Outer HTML snippet of the element, as axe reports it. */
  html: string;
  /** axe's explanation of what is wrong with this element. */
  summary: string;
  /** Where in the project's source the element comes from (phase 3); absent when unknown. */
  source?: SourceMapping;
}

/** A place in a project file. `file` is relative to the project root, with "/" separators. */
export interface SourceLocation {
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based; 0 when only the line is known. */
  column: number;
}

/**
 * How sure the mapping is, which decides what may be fixed automatically (phase 4):
 * - exact: the JSX/HTML element that rendered the failing element itself.
 * - call-site: the element itself is in a library, but where the project uses it is known.
 * - heuristic: a guess (an enclosing element, or a text search). Report only, never auto-fix.
 */
export type MappingConfidence = "exact" | "call-site" | "heuristic";

export type MappingMethod = "attribute" | "stack" | "html" | "ancestor" | "search";

export interface OwnerLocation {
  /** Component name ("ProductCard"). */
  component: string;
  /** Where that component was used (its JSX call site). */
  at: SourceLocation;
}

export interface SourceMapping {
  confidence: MappingConfidence;
  method: MappingMethod;
  /** The element's own JSX or HTML (null when only call sites are known). */
  host: SourceLocation | null;
  /** Components that rendered it, innermost first, project files only. */
  owners: OwnerLocation[];
}

export function formatLocation(location: SourceLocation): string {
  return location.column > 0
    ? `${location.file}:${location.line}:${location.column}`
    : `${location.file}:${location.line}`;
}

const IMPACT_RANK: Record<Impact, number> = { minor: 1, moderate: 2, serious: 3, critical: 4 };

export function impactRank(impact: Impact | null): number {
  return impact === null ? 0 : IMPACT_RANK[impact];
}

export function maxImpact(impacts: readonly (Impact | null)[]): Impact | null {
  let best: Impact | null = null;
  for (const impact of impacts) {
    if (impactRank(impact) > impactRank(best)) best = impact;
  }
  return best;
}

// Level tags: wcag2a, wcag2aa, wcag2aaa, wcag21a, wcag21aa, wcag22aa ...
const LEVEL_TAG = /^wcag2(\d?)(a{1,3})$/;
// Criterion tags: wcag111, wcag1410, wcag2411 (principle, guideline, then 1-2 digit criterion).
const CRITERION_TAG = /^wcag(\d)(\d)(\d{1,2})$/;
const EN_CLAUSE_TAG = /^EN-(\d+(?:\.\d+)+)$/;

const LEVELS: WcagLevel[] = ["A", "AA", "AAA"];
const VERSIONS: WcagVersion[] = ["2.0", "2.1", "2.2"];

export function parseWcagTags(tags: readonly string[]): WcagInfo {
  const criteria: string[] = [];
  const en301549: string[] = [];
  let level: WcagLevel | null = null;
  let version: WcagVersion | null = null;

  for (const tag of tags) {
    const levelMatch = LEVEL_TAG.exec(tag);
    if (levelMatch) {
      const tagLevel = levelMatch[2]?.toUpperCase() as WcagLevel;
      const tagVersion = `2.${levelMatch[1] || "0"}` as WcagVersion;
      if (level === null || LEVELS.indexOf(tagLevel) > LEVELS.indexOf(level)) level = tagLevel;
      if (version === null || VERSIONS.indexOf(tagVersion) > VERSIONS.indexOf(version)) {
        version = tagVersion;
      }
      continue;
    }
    const criterion = CRITERION_TAG.exec(tag);
    if (criterion) {
      criteria.push(`${criterion[1]}.${criterion[2]}.${Number(criterion[3])}`);
      continue;
    }
    const clause = EN_CLAUSE_TAG.exec(tag);
    if (clause?.[1]) en301549.push(clause[1]);
  }

  return { criteria, level, version, en301549, bestPractice: tags.includes("best-practice") };
}
