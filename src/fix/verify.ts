/**
 * The verifier: compare one page state before and after a fix, and say whether the fix may stay.
 *
 * All four must hold:
 * 1. The issue is gone: its findings in the state drop by exactly the occurrences being fixed
 *    (identity = rule + structural path, see findingKey).
 * 2. Nothing new: no other finding appears, and none becomes more frequent.
 * 3. The accessibility tree changed only as allowed: not at all, or (for "element") only in
 *    lines that name the fixed element (its text), e.g. `- generic: Save` → `- button "Save"`.
 * 4. The screen changed only as allowed: no pixel outside the allowed boxes (the fixed elements,
 *    measured before the fix, plus 3 px), compared with pixelmatch (anti-aliasing ignored).
 *    A fix that moves anything else (a button that grew and pushed its neighbours) is rejected.
 */
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { normaliseSelector } from "../group.ts";
import type { Finding } from "../model.ts";
import type { Allowance } from "./model.ts";
import type { Box, StateCapture } from "./replay.ts";

export interface Verdict {
  ok: boolean;
  /** Why it was rejected (empty when ok). */
  reasons: string[];
  /** What changed within the allowance, for the reviewer. */
  notes: string[];
}

export interface VerifyTarget {
  /**
   * For this state: findingKey → how many of those findings the fix is meant to remove (the
   * issue's occurrences here). Other findings with the same key (a copy of the markup on another
   * line) are counted, not mistaken for the issue.
   */
  fixed: Readonly<Record<string, number>>;
  ruleId: string;
  /** The fixed elements' visible text (for the tree check). */
  text: string | readonly string[];
  /**
   * Names drafted onto elements (several fixes checked together): a line that only gained one of
   * these is paired with the line it came from, whatever the tree allowance.
   */
  names?: readonly string[];
}

const list = (value: string | readonly string[]) =>
  typeof value === "string" ? [value] : [...value];

const MARGIN = 3;

/**
 * A finding's identity for before/after comparison: its rule and structural path (positions
 * stripped). Not the markup: a fix that adds aria-label to an element must not make that element's
 * other, unchanged problems look new.
 */
export function findingKey(f: Finding): string {
  return `${f.ruleId}|${f.ancestry.map(normaliseSelector).join(" >>> ")}`;
}

/** How many occurrences of `issue` each state holds, keyed for VerifyTarget.fixed. */
export function fixedIn(occurrences: readonly Finding[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of occurrences) out[findingKey(o)] = (out[findingKey(o)] ?? 0) + 1;
  return out;
}

/** The fix has not (yet) removed what it should: some fixed key is above its expected count. */
export function stillThere(
  before: readonly Finding[],
  after: readonly Finding[],
  fixed: Readonly<Record<string, number>>,
): boolean {
  const was = counts(before);
  const now = counts(after);
  return Object.entries(fixed).some(
    ([key, n]) => (now.get(key)?.n ?? 0) > Math.max(0, (was.get(key)?.n ?? 0) - n),
  );
}

function counts(findings: readonly Finding[]): Map<string, { n: number; label: string }> {
  const out = new Map<string, { n: number; label: string }>();
  for (const f of findings) {
    const key = findingKey(f);
    const entry = out.get(key);
    if (entry) entry.n++;
    else out.set(key, { n: 1, label: `${f.ruleId} on ${f.target.join(" ")}` });
  }
  return out;
}

/** Lines only in a, and lines only in b (as multisets). */
export function lineDiff(a: string, b: string): { removed: string[]; added: string[] } {
  const left = a.split("\n");
  const right = b.split("\n");
  const pool = new Map<string, number>();
  for (const line of right) pool.set(line, (pool.get(line) ?? 0) + 1);
  const removed: string[] = [];
  for (const line of left) {
    const n = pool.get(line) ?? 0;
    if (n > 0) pool.set(line, n - 1);
    else removed.push(line);
  }
  const added: string[] = [];
  for (const [line, n] of pool) for (let i = 0; i < n; i++) added.push(line);
  return { removed, added };
}

/** Changed pixels outside the boxes (and inside, for the notes). Different sizes → all changed. */
export function pixelChanges(
  before: Buffer,
  after: Buffer,
  boxes: readonly Box[],
): { outside: number; inside: number; sizeChanged: boolean } {
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  if (a.width !== b.width || a.height !== b.height) {
    return { outside: a.width * a.height, inside: 0, sizeChanged: true };
  }
  const mask = new Uint8Array(a.width * a.height);
  for (const box of boxes) {
    const x0 = Math.max(0, Math.floor(box.x - MARGIN));
    const y0 = Math.max(0, Math.floor(box.y - MARGIN));
    const x1 = Math.min(a.width, Math.ceil(box.x + box.width + MARGIN));
    const y1 = Math.min(a.height, Math.ceil(box.y + box.height + MARGIN));
    for (let y = y0; y < y1; y++) mask.fill(1, y * a.width + x0, y * a.width + x1);
  }
  const total = pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 });
  const outside =
    boxes.length === 0
      ? total
      : pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1, ignoreMask: mask });
  return { outside, inside: total - outside, sizeChanged: false };
}

export function compareStates(
  before: StateCapture,
  after: StateCapture,
  target: VerifyTarget,
  allow: { pixels: Allowance; tree: Allowance },
  /** The fix is meant to change this state's layout: skip the screen comparison. */
  relayout = false,
): Verdict {
  const reasons: string[] = [];
  const notes: string[] = [];

  // 1 and 2: findings.
  const was = counts(before.findings);
  const now = counts(after.findings);
  if (stillThere(before.findings, after.findings, target.fixed)) {
    reasons.push(`the issue is still there (${target.ruleId})`);
  }
  for (const [key, { n, label }] of now) {
    if ((target.fixed[key] ?? 0) > 0) continue;
    const old = was.get(key)?.n ?? 0;
    if (n > old) reasons.push(`new problem: ${label}${old > 0 ? ` (${old} → ${n})` : ""}`);
  }

  // 3: accessibility tree. A changed line counts as "about the element" only when it names the
  // element's whole text ("- button \"Save\"", "- text: Save"), not when the text merely occurs in
  // it ("Add" in "Add to cart"). And the element must still be there afterwards.
  let { removed, added } = lineDiff(before.aria, after.aria);
  // A line that only gained a drafted name (several fixes checked together) is explained: pair
  // it with the removed line it came from.
  const drafted = target.names ?? [];
  if (drafted.length > 0) {
    const pool = [...removed];
    const keep: string[] = [];
    for (const line of added) {
      const name = drafted.find((d) => line.includes(` "${d}"`));
      const plain = name === undefined ? null : line.replace(` "${name}"`, "");
      const at = plain === null ? -1 : pool.indexOf(plain);
      if (at >= 0) pool.splice(at, 1);
      else keep.push(line);
    }
    removed = pool;
    added = keep;
  }
  const changed = [...removed, ...added];
  if (changed.length > 0) {
    const texts = list(target.text)
      .map((t) => t.trim())
      .filter(Boolean);
    const aboutElement = (line: string) =>
      texts.some((t) => line.includes(`"${t}"`) || line.trimEnd().endsWith(`: ${t}`));
    const stillThere = !removed.some(aboutElement) || added.some(aboutElement);
    if (allow.tree === "name") {
      // Take the drafted name out of every added line: what is left must be exactly the removed
      // lines. Then the only change is that the element now has that name.
      const strip = (line: string) => texts.reduce((l, t) => l.replace(` "${t}"`, ""), line);
      const named = added.every((line) => texts.some((t) => line.includes(`"${t}"`)));
      const rest = lineDiff(removed.join("\n"), added.map(strip).join("\n"));
      if (!named || rest.removed.length > 0 || rest.added.length > 0) {
        reasons.push(
          `the accessibility tree changed beyond the new name: ${[...removed, ...added][0]?.trim() ?? ""}`,
        );
      } else {
        notes.push(`tree: ${added.map((l) => l.trim()).join(" | ")}`);
      }
    } else if (allow.tree === "none" || !changed.every(aboutElement)) {
      const sample = changed.find((line) => !aboutElement(line)) ?? changed[0] ?? "";
      reasons.push(`the accessibility tree changed elsewhere: ${sample.trim()}`);
    } else if (!stillThere) {
      reasons.push("the fixed element is gone from the accessibility tree");
    } else {
      notes.push(
        `tree: ${removed.map((l) => l.trim()).join(" | ")} → ${added.map((l) => l.trim()).join(" | ")}`,
      );
    }
  }

  // 4: pixels.
  if (relayout) {
    notes.push("layout changed as intended (screen not compared in this state)");
    return { ok: reasons.length === 0, reasons, notes };
  }
  const boxes = allow.pixels === "element" ? before.boxes : [];
  const pixels = pixelChanges(before.shot, after.shot, boxes);
  if (pixels.sizeChanged) reasons.push("the page changed size");
  else if (pixels.outside > 0) {
    reasons.push(`${pixels.outside} pixels changed outside the fixed element`);
  }
  if (pixels.inside > 0) notes.push(`${pixels.inside} pixels changed inside the fixed element`);

  return { ok: reasons.length === 0, reasons, notes };
}
