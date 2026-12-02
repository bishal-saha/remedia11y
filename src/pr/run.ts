/**
 * `remedia11y pr`: one pull request per verified fix, from the bundles `remedia11y fix` wrote.
 *
 * Dry run (default): check that every fix applies to the remote's base branch and say what would
 * be opened. Nothing is committed, pushed or sent.
 * --push: commit each fix on the base in a throwaway worktree, push it to its own
 * `remedia11y/<rule>-<id>` branch, and open (or update) its pull request.
 *
 * A rerun updates the same PRs. A PR someone closed is not reopened; a branch someone added
 * commits to is left alone.
 */
import { relative, sep } from "node:path";
import { type Bundle, readBundles } from "../fix/bundle.ts";
import { printable } from "../report.ts";
import { type Forge, ForgeError } from "./forge.ts";
import {
  commitEvidence,
  commitPatch,
  defaultBranch,
  EVIDENCE_BRANCH,
  fetchBranch,
  isOurs,
  pushBranch,
  repoRoot,
  sameCommit,
} from "./git.ts";
import {
  branchName,
  commitMessage,
  editedByPerson,
  type Images,
  LABELS,
  parseMarker,
  prBody,
  prTitle,
  stampedBody,
} from "./text.ts";

export interface PrOptions {
  fixesDir: string;
  remote: string;
  base?: string;
  push: boolean;
  /** Put before/after pictures in the PRs (needs the evidence branch). */
  images: boolean;
  /** Only these bundles (folder names like "01-color-contrast"). */
  only?: readonly string[];
  /** Needed with push. */
  forge?: Forge;
  log?: (message: string) => void;
}

export type PrStatus = "would-open" | "opened" | "updated" | "unchanged" | "skipped";

export interface PrResult {
  bundle: string;
  branch: string;
  title: string;
  fingerprint: string;
  status: PrStatus;
  reason?: string;
  url?: string;
}

export interface PrRun {
  base: string;
  results: PrResult[];
  /** Set when the run stopped early (rate limit): the rest were not tried. */
  stopped?: string;
}

export class PrError extends Error {
  override name = "PrError";
}

/** The short id in a branch name doubles as the evidence folder name. */
const idOf = (branch: string) => branch.slice(branch.lastIndexOf("-") + 1);

export async function runPr(options: PrOptions): Promise<PrRun> {
  const log = options.log ?? (() => {});
  let bundles = readBundles(options.fixesDir);
  if (options.only !== undefined) {
    const unknown = options.only.filter((name) => !bundles.some((b) => b.name === name));
    if (unknown.length > 0) throw new PrError(`no such fix: ${unknown.join(", ")}`);
    bundles = bundles.filter((b) => options.only?.includes(b.name));
  }
  if (bundles.length === 0) {
    throw new PrError(
      `no verified fixes in ${options.fixesDir}; run "remedia11y fix" first (without --apply)`,
    );
  }
  const first = bundles[0] as Bundle;
  const root = repoRoot(first.meta.root);
  for (const bundle of bundles) {
    if (repoRoot(bundle.meta.root) !== root) {
      throw new PrError("the fixes belong to different git repositories; run pr in each");
    }
  }
  if (options.push && options.forge === undefined) {
    throw new PrError("--push needs a GitHub remote and a token (GITHUB_TOKEN or GH_TOKEN)");
  }
  const base = options.base ?? defaultBranch(root, options.remote);
  const baseSha = fetchBranch(root, options.remote, base);
  if (baseSha === null) throw new PrError(`the remote has no branch ${base}`);
  log(`base: ${options.remote}/${base} at ${baseSha.slice(0, 10)}`);

  const pictures =
    options.push && options.images ? await pushEvidence(bundles, root, options) : null;

  const results: PrResult[] = [];
  let stopped: string | undefined;
  for (const bundle of bundles) {
    const { meta } = bundle;
    const branch = branchName(meta);
    const result: PrResult = {
      bundle: bundle.name,
      branch,
      title: prTitle(meta),
      fingerprint: meta.fingerprint,
      status: "skipped",
    };
    results.push(result);
    const directory = relative(root, meta.root).split(sep).join("/");
    const made = commitPatch({
      root,
      baseSha,
      patch: bundle.patch,
      directory,
      message: commitMessage(meta),
      fingerprint: meta.fingerprint,
      commit: options.push,
    });
    if (!made.ok) {
      result.reason = made.reason;
      continue;
    }
    if (!options.push) {
      result.status = "would-open";
      continue;
    }
    const forge = options.forge as Forge;
    try {
      const existing = await forge.findPr(branch);
      if (existing?.state === "closed") {
        result.reason = `its pull request was closed (${existing.url}); not reopening it`;
        result.url = existing.url;
        continue;
      }
      const tip = fetchBranch(root, options.remote, branch);
      const marker = existing === null ? null : parseMarker(existing.body);
      if (tip !== null) {
        // Ours = exactly the commit our PR says we pushed (an amended or added commit is not),
        // or, with no PR to ask, one commit of ours on the base.
        const ours =
          marker?.commit != null
            ? tip === marker.commit
            : isOurs(root, tip, baseSha, meta.fingerprint);
        if (!ours) {
          result.reason = `the branch ${branch} has commits remedia11y did not make; left alone`;
          if (existing !== null) result.url = existing.url;
          continue;
        }
      }
      if (existing !== null && editedByPerson(existing)) {
        result.reason =
          "a person edited the pull request's title or text; left alone (close it to have remedia11y start over)";
        result.url = existing.url;
        continue;
      }
      const codeChanged = tip === null || !sameCommit(root, tip, made.sha);
      if (codeChanged) pushBranch(root, options.remote, branch, made.sha, tip);
      const pushed = codeChanged ? made.sha : (tip as string);

      const images = pictures?.get(bundle.name) ?? null;
      const title = prTitle(meta);
      const body = stampedBody(title, prBody(meta, images), pushed, meta.fingerprint);
      if (existing === null) {
        const pr = await forge.createPr({ title, body, head: branch, base });
        result.status = "opened";
        result.url = pr.url;
        try {
          await forge.addLabels(pr.number, LABELS);
        } catch (error) {
          log(`could not label ${pr.url}: ${(error as Error).message}`);
        }
      } else {
        result.url = existing.url;
        const same = existing.title === title && existing.body.replace(/\r\n/g, "\n") === body;
        if (same) result.status = "unchanged";
        else {
          await forge.updatePr(existing.number, { title, body });
          result.status = "updated";
        }
      }
      log(`${result.status}: ${result.url}`);
    } catch (error) {
      result.reason = (error as Error).message;
      if (error instanceof ForgeError && error.rateLimited) {
        stopped = `${forge.name} rate limit reached; run again later to do the rest`;
        break;
      }
    }
  }
  return { base, results, ...(stopped === undefined ? {} : { stopped }) };
}

/**
 * Put every bundle's pictures on the evidence branch in one commit and return their links. A
 * failure here is not fatal: the PRs are opened without pictures.
 */
async function pushEvidence(
  bundles: readonly Bundle[],
  root: string,
  options: PrOptions,
): Promise<Map<string, Images>> {
  const out = new Map<string, Images>();
  const files = new Map<string, Buffer>();
  for (const bundle of bundles) {
    if (bundle.before === null || bundle.after === null) continue;
    const id = idOf(branchName(bundle.meta));
    files.set(`${id}/before.png`, bundle.before);
    files.set(`${id}/after.png`, bundle.after);
  }
  if (files.size === 0) return out;
  try {
    const parent = fetchBranch(root, options.remote, EVIDENCE_BRANCH);
    const sha = commitEvidence(root, parent, files, "remedia11y: before/after pictures for PRs");
    pushBranch(root, options.remote, EVIDENCE_BRANCH, sha, parent);
    const forge = options.forge as Forge;
    for (const bundle of bundles) {
      if (bundle.before === null || bundle.after === null) continue;
      const id = idOf(branchName(bundle.meta));
      out.set(bundle.name, {
        before: forge.imageUrl(sha, `${id}/before.png`),
        after: forge.imageUrl(sha, `${id}/after.png`),
      });
    }
  } catch (error) {
    options.log?.(`pictures not published (PRs go without them): ${(error as Error).message}`);
    out.clear();
  }
  return out;
}

export function renderPrReport(run: PrRun, push: boolean): string {
  const lines = [`Base: ${run.base}`, ""];
  const label: Record<PrStatus, string> = {
    "would-open": "would open",
    opened: "opened",
    updated: "updated",
    unchanged: "unchanged",
    skipped: "skipped",
  };
  for (const r of run.results) {
    lines.push(`  ${label[r.status].padEnd(11)} ${r.bundle.padEnd(28)} ${r.branch}`);
    lines.push(`      ${r.title}`);
    if (r.url !== undefined) lines.push(`      ${r.url}`);
    if (r.reason !== undefined) lines.push(`      ${r.reason}`);
  }
  if (run.stopped !== undefined) lines.push("", `Stopped early: ${run.stopped}`);
  if (!push && run.results.some((r) => r.status === "would-open")) {
    lines.push(
      "",
      "Nothing was pushed. Read each PR text in .remedia11y/fixes/*/body.md, then run with --push.",
    );
  }
  return `${lines.map(printable).join("\n")}\n`;
}
