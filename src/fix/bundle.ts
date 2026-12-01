/**
 * Evidence bundles: one folder per verified fix in `.remedia11y/fixes/NN-<rule>/`, everything
 * `remedia11y pr` needs to open a pull request a reviewer can trust:
 *   fix.patch    the edit, against the project as it was scanned;
 *   meta.json    what was wrong, where, how it was verified (see BundleMeta);
 *   before.png   the fixed element in the issue's own state, before the fix…
 *   after.png    …and after it (absent when nothing visible changes, e.g. a lang attribute);
 *   body.md      the pull request text (written by pr-text.ts).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { fixLocation } from "../group.ts";
import { formatLocation } from "../model.ts";
import { prBody } from "../pr/text.ts";
import { evidenceImages } from "./evidence.ts";
import type { FixOutcome } from "./model.ts";

export const BUNDLE_VERSION = 1;

const Meta = z.strictObject({
  version: z.literal(BUNDLE_VERSION),
  fingerprint: z.string().regex(/^[\w:.-]+$/),
  ruleId: z.string().regex(/^[\w-]+$/),
  help: z.string(),
  helpUrl: z.string(),
  impact: z.string().nullable(),
  wcag: z.array(z.string()),
  level: z.string().nullable(),
  bestPractice: z.boolean(),
  codemod: z.string(),
  description: z.string(),
  /** Absolute path of the project root the patch is relative to. */
  root: z.string(),
  files: z.array(z.string()).min(1),
  /** "file:line[:col]" of the fix, when mapped. */
  source: z.string().nullable(),
  /** Paths of the pages the issue was on (up to 10) and how many there were. */
  pages: z.array(z.string()),
  pageCount: z.int(),
  occurrences: z.int(),
  /** The element as the scan saw it (axe selector and HTML, clipped). Untrusted page content. */
  target: z.string(),
  html: z.string(),
  /** The state the pictures show. */
  shown: z.strictObject({ page: z.string(), state: z.string() }).nullable(),
  images: z.boolean(),
  /** Page states the verifier checked, and what it noted (untrusted: quotes the page). */
  checked: z.int(),
  notes: z.array(z.string()),
  draft: z.strictObject({ text: z.string(), reason: z.string(), model: z.string() }).nullable(),
});

export type BundleMeta = z.infer<typeof Meta>;

type Verified = Extract<FixOutcome, { kind: "verified" }>;

const pathOf = (url: string) => {
  const u = new URL(url);
  return `${u.pathname}${u.search}`;
};

export function metaOf(fix: Verified, root: string, images: boolean): BundleMeta {
  const { issue } = fix;
  const first = issue.occurrences[0];
  const at = fixLocation(issue.source);
  const pages = [...new Set(issue.occurrences.map((o) => pathOf(o.pageUrl)))];
  return {
    version: BUNDLE_VERSION,
    fingerprint: issue.fingerprint,
    ruleId: issue.ruleId,
    help: issue.help,
    helpUrl: issue.helpUrl,
    impact: issue.impact,
    wcag: [...issue.wcag.criteria],
    level: issue.wcag.level,
    bestPractice: issue.wcag.bestPractice,
    codemod: fix.proposal.codemod,
    description: fix.proposal.description,
    root,
    files: [...new Set(fix.proposal.edits.map((e) => e.file))],
    source: at === null ? null : formatLocation(at),
    pages: pages.slice(0, 10),
    pageCount: pages.length,
    occurrences: issue.occurrences.length,
    target: (first?.target.join(" ") ?? "").slice(0, 300),
    html: (first?.html ?? "").slice(0, 1000),
    shown:
      fix.evidence === undefined
        ? null
        : { page: pathOf(fix.evidence.page), state: fix.evidence.state },
    images,
    checked: fix.checked,
    notes: fix.notes.slice(0, 20).map((n) => n.slice(0, 300)),
    draft: fix.draft ?? null,
  };
}

/** Write one bundle folder; returns its path. */
export function writeBundle(dir: string, name: string, fix: Verified, root: string): string {
  const folder = join(dir, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "fix.patch"), fix.patch);
  let images: { before: Buffer; after: Buffer } | null = null;
  if (fix.evidence !== undefined) {
    try {
      images = evidenceImages(fix.evidence);
    } catch {
      images = null; // a picture is a nice-to-have; the fix was verified without it
    }
  }
  if (images !== null) {
    writeFileSync(join(folder, "before.png"), images.before);
    writeFileSync(join(folder, "after.png"), images.after);
  }
  const meta = metaOf(fix, root, images !== null);
  writeFileSync(join(folder, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  // The PR text, with the pictures linked next to it (remedia11y pr links them on GitHub).
  const local = images === null ? null : { before: "before.png", after: "after.png" };
  writeFileSync(join(folder, "body.md"), prBody(meta, local));
  return folder;
}

export interface Bundle {
  folder: string;
  name: string;
  meta: BundleMeta;
  patch: string;
  before: Buffer | null;
  after: Buffer | null;
  body: string | null;
}

export class BundleError extends Error {
  override name = "BundleError";
}

/** Read every bundle in `.remedia11y/fixes`, in order; a broken one is an error, not skipped. */
export function readBundles(dir: string): Bundle[] {
  if (!existsSync(dir)) return [];
  const out: Bundle[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{2,}-[\w-]+$/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = join(dir, entry.name);
    const read = (file: string) =>
      existsSync(join(folder, file)) ? readFileSync(join(folder, file)) : null;
    let meta: BundleMeta;
    try {
      meta = Meta.parse(JSON.parse(readFileSync(join(folder, "meta.json"), "utf8")));
    } catch (error) {
      throw new BundleError(`${folder}/meta.json is not a remedia11y bundle: ${String(error)}`);
    }
    const patch = read("fix.patch");
    if (patch === null) throw new BundleError(`${folder} has no fix.patch`);
    const before = meta.images ? read("before.png") : null;
    const after = meta.images ? read("after.png") : null;
    out.push({
      folder,
      name: entry.name,
      meta,
      patch: patch.toString("utf8"),
      before,
      after,
      body: read("body.md")?.toString("utf8") ?? null,
    });
  }
  return out;
}
