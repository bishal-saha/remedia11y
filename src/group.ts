/**
 * Group findings that share a root cause into one Issue.
 *
 * The same broken footer link on five pages is one thing to fix, in one source file, so it is one
 * issue with five occurrences. Two different images without alt text are two issues, even on the
 * same page. The fingerprint must therefore ignore what varies between copies of the same markup
 * (list positions, generated ids, text, attribute values like aria-label) and keep what tells
 * different markup apart (structure, tag, attribute names, stable classes).
 */
import { createHash } from "node:crypto";
import {
  type Finding,
  type Impact,
  impactRank,
  maxImpact,
  type SourceLocation,
  type SourceMapping,
  type WcagInfo,
} from "./model.ts";

export interface Issue {
  /** Identity of the issue: structure + markup + (when known for sure) the source line to fix. */
  fingerprint: string;
  /** The same without the source line: lets the register follow an issue when lines move. */
  looseFingerprint: string;
  /** Where to fix it, from the first occurrence (absent when not mapped). */
  source?: SourceMapping;
  ruleId: string;
  impact: Impact | null;
  wcag: WcagInfo;
  help: string;
  helpUrl: string;
  occurrences: Finding[];
  /** Number of distinct pages the issue appears on. */
  pages: number;
}

/**
 * A class or id that looks machine-made, so it changes between builds or renders:
 * long digit runs (radix-123), React useId values (:r17:), hex hashes (a1b2c3d4e5) and
 * CSS-in-JS / CSS-module suffixes (css-1x2y3z, Button_primary__3xYz1).
 */
export function looksGenerated(token: string): boolean {
  if (/\d{3,}/.test(token) || token.includes(":")) return true;
  if (/^[a-f0-9]{8,}$/i.test(token)) return true;
  const suffix = /[-_]([a-z0-9]{5,})$/i.exec(token)?.[1];
  return suffix !== undefined && /\d/.test(suffix);
}

/** "html > body > main:nth-child(2) > li:nth-child(1) > button" → "html > body > main > li > button". */
export function normaliseSelector(selector: string): string {
  return selector
    .replace(/:nth-(child|of-type)\(\d+\)/g, "")
    .replace(/#([\w-]+)/g, (whole, id: string) => (looksGenerated(id) ? "" : whole))
    .replace(/\.([\w-]+)/g, (whole, cls: string) => (looksGenerated(cls) ? "" : whole))
    .replace(/\s+/g, " ")
    .trim();
}

/** Attributes whose values describe what the element *is*; every other value is dropped. */
const KEPT_VALUES = new Set(["type", "role", "class", "name"]);

/** The opening tag's shape: tag + sorted attribute names, values only for KEPT_VALUES. No text. */
export function htmlSkeleton(html: string): string {
  const open = /^<\s*([a-z][\w-]*)([^>]*)>/i.exec(html.trim());
  if (!open) return "";
  const tag = (open[1] ?? "").toLowerCase();
  const attrs: string[] = [];
  for (const match of (open[2] ?? "").matchAll(
    /([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g,
  )) {
    const name = (match[1] ?? "").toLowerCase();
    let value = (match[2] ?? "").replace(/^["']|["']$/g, "");
    if (!KEPT_VALUES.has(name)) value = "";
    else if (name === "class") {
      value = value
        .split(/\s+/)
        .filter((c) => c && !looksGenerated(c))
        .sort()
        .join(" ");
    }
    attrs.push(value ? `${name}=${value}` : name);
  }
  return `<${tag} ${attrs.sort().join(" ")}>`.replace(" >", ">");
}

/**
 * The one source line a fix would change, when the mapping is sure of it: the element's own line
 * (exact) or, for an element inside a library component, the project's call site (call-site).
 * Heuristic guesses never change an issue's identity.
 */
export function fixLocation(source: SourceMapping | undefined): SourceLocation | null {
  if (source === undefined) return null;
  if (source.confidence === "exact") return source.host;
  if (source.confidence === "call-site") return source.owners[0]?.at ?? null;
  return null;
}

/** Phase 1's fingerprint: rule, structural path without positions, markup skeleton. */
export function looseFingerprint(finding: Finding): string {
  const parts = [
    finding.ruleId,
    finding.ancestry.map(normaliseSelector).join(" >>> "),
    htmlSkeleton(finding.html),
  ];
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
}

/**
 * The loose fingerprint plus file:line of the fix location. Two hand-written look-alikes on
 * different lines become two issues; every copy a template line renders stays one. Columns are
 * left out: they are the least stable part and add nothing a line does not.
 */
export function fingerprint(finding: Finding): string {
  return withLocation(looseFingerprint(finding), fixLocation(finding.source));
}

function withLocation(loose: string, at: SourceLocation | null): string {
  if (at === null) return loose;
  return createHash("sha256").update(`${loose}\n${at.file}:${at.line}`).digest("hex").slice(0, 16);
}

/**
 * Group by the loose fingerprint first, then split a group only when its occurrences name two or
 * more different fix lines. Occurrences that could not be mapped (a map that failed to load on
 * one page) join the group's one known line instead of becoming a separate issue; only when the
 * group has several lines do they stay apart, since it is then unknown which they belong to.
 */
export function groupFindings(findings: readonly Finding[]): Issue[] {
  const byLoose = new Map<string, Finding[]>();
  for (const finding of findings) {
    const key = looseFingerprint(finding);
    const list = byLoose.get(key);
    if (list) list.push(finding);
    else byLoose.set(key, [finding]);
  }
  const byPrint = new Map<string, { loose: string; occurrences: Finding[] }>();
  const add = (print: string, loose: string, finding: Finding) => {
    const group = byPrint.get(print);
    if (group) group.occurrences.push(finding);
    else byPrint.set(print, { loose, occurrences: [finding] });
  };
  for (const [loose, group] of byLoose) {
    const lines = new Map<string, SourceLocation>();
    for (const f of group) {
      const at = fixLocation(f.source);
      if (at !== null) lines.set(`${at.file}:${at.line}`, at);
    }
    const only = lines.size === 1 ? ([...lines.values()][0] ?? null) : null;
    for (const f of group) {
      add(withLocation(loose, lines.size > 1 ? fixLocation(f.source) : only), loose, f);
    }
  }
  const issues: Issue[] = [];
  for (const [print, { loose, occurrences }] of byPrint) {
    const first =
      occurrences.find((o) => fixLocation(o.source) !== null) ?? (occurrences[0] as Finding);
    issues.push({
      fingerprint: print,
      looseFingerprint: loose,
      ...(first.source === undefined ? {} : { source: first.source }),
      ruleId: first.ruleId,
      impact: maxImpact(occurrences.map((o) => o.impact)),
      wcag: first.wcag,
      help: first.help,
      helpUrl: first.helpUrl,
      occurrences,
      pages: new Set(occurrences.map((o) => o.pageUrl)).size,
    });
  }
  return issues.sort(
    (a, b) =>
      impactRank(b.impact) - impactRank(a.impact) ||
      b.occurrences.length - a.occurrences.length ||
      a.ruleId.localeCompare(b.ruleId) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );
}
