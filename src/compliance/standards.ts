/**
 * The standards a report can be written against, and which success criteria each one requires.
 *
 * EN 301 549 clause 9 (web content) numbers its requirements after WCAG: clause 9.x.y.z is WCAG
 * criterion x.y.z, for the Level A and AA criteria of the WCAG version that edition follows:
 * - V3.2.1 (2021) follows WCAG 2.1: 50 requirements;
 * - V4.1.1 (2026) follows WCAG 2.2: 55 requirements (4.1.1 Parsing removed, six new ones).
 * Numbers of other criteria that fall between two requirements of the same guideline appear in
 * the standard as "Void" placeholders, so the numbering stays aligned with WCAG.
 *
 * Legal status is deliberately not modelled: a report names the edition and never says
 * "harmonised" or "presumption of conformity" (see design §11.5).
 */
import { CRITERIA, type Criterion, type Level, type WcagVersion } from "./criteria.ts";

export type StandardId = "wcag22" | "en301549-v4" | "en301549-v3";

export interface Standard {
  id: StandardId;
  /** "WCAG 2.2 Level AA", "EN 301 549 V4.1.1 (clause 9, web)". */
  name: string;
  short: string;
  wcag: WcagVersion;
  /** EN 301 549 editions number their requirements as clauses. */
  clauses: boolean;
  /** One sentence on what the edition is, for the report header. */
  about: string;
}

export const STANDARDS: Record<StandardId, Standard> = {
  wcag22: {
    id: "wcag22",
    name: "WCAG 2.2 Level AA",
    short: "WCAG 2.2",
    wcag: "2.2",
    clauses: false,
    about: "W3C Web Content Accessibility Guidelines 2.2, success criteria at Level A and AA.",
  },
  "en301549-v4": {
    id: "en301549-v4",
    name: "EN 301 549 V4.1.1, clause 9 (web)",
    short: "EN 301 549 V4.1.1",
    wcag: "2.2",
    clauses: true,
    about:
      "ETSI EN 301 549 V4.1.1 (2026-09); its clause 9 follows WCAG 2.2 Level A and AA. Not cited in the Official Journal under the European Accessibility Act at the time of writing.",
  },
  "en301549-v3": {
    id: "en301549-v3",
    name: "EN 301 549 V3.2.1, clause 9 (web)",
    short: "EN 301 549 V3.2.1",
    wcag: "2.1",
    clauses: true,
    about:
      "ETSI EN 301 549 V3.2.1 (2021-03); its clause 9 follows WCAG 2.1 Level A and AA. The edition referenced for the public sector under the Web Accessibility Directive.",
  },
};

const REQUIRED: readonly Level[] = ["A", "AA"];

export function isStandardId(value: string): value is StandardId {
  return Object.hasOwn(STANDARDS, value);
}

/** The criteria a standard requires, in WCAG order. */
export function requirementsOf(id: StandardId): Criterion[] {
  const { wcag } = STANDARDS[id];
  return CRITERIA.filter((c) => c.versions.includes(wcag) && REQUIRED.includes(c.level));
}

/** "9.1.1.1" for 1.1.1 in an EN 301 549 edition that requires it; null otherwise. */
export function clauseFor(criterion: string, id: StandardId): string | null {
  if (!STANDARDS[id].clauses) return null;
  return requirementsOf(id).some((c) => c.num === criterion) ? `9.${criterion}` : null;
}

const parts = (num: string) => num.split(".").map(Number) as [number, number, number];
const byNumber = (a: string, b: string) => {
  const [a1, a2, a3] = parts(a);
  const [b1, b2, b3] = parts(b);
  return a1 - b1 || a2 - b2 || a3 - b3;
};

/**
 * The "Void" placeholder clauses of an EN 301 549 edition: every other WCAG criterion number that
 * lies below the highest requirement of its guideline (1.4.6–1.4.9 sit between 1.4.5 and 1.4.10).
 */
export function voidClauses(id: StandardId): string[] {
  if (!STANDARDS[id].clauses) return [];
  const required = new Set(requirementsOf(id).map((c) => c.num));
  const highest = new Map<string, number>();
  for (const num of required) {
    const [p, g, n] = parts(num);
    const key = `${p}.${g}`;
    highest.set(key, Math.max(highest.get(key) ?? 0, n));
  }
  return CRITERIA.map((c) => c.num)
    .filter((num) => {
      if (required.has(num)) return false;
      const [p, g, n] = parts(num);
      return n < (highest.get(`${p}.${g}`) ?? 0);
    })
    .sort(byNumber)
    .map((num) => `9.${num}`);
}

export function criterion(num: string): Criterion | undefined {
  return CRITERIA.find((c) => c.num === num);
}
