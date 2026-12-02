/**
 * `remedia11y fix`: scan, then for every issue with a codemod, edit → verify → restore.
 *
 * Every proposal is tried alone, against "before" captures of the original project: the issue's
 * own states, and the default state of every scanned page (a stylesheet or a shared component
 * reaches pages the issue is not on). An edit stays only if every one of those states passes the
 * verifier. The project is restored after each try.
 *
 * Dry run (default): the project ends exactly as it started; verified edits are written as
 * patches. With apply: the verified edits are applied together, every state is checked once more
 * with all of them in place, and they stay only if that passes too.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type Browser, chromium, type Page } from "playwright";
import type { ScanConfig } from "../config.ts";
import { crawl, type ScanResult } from "../crawl/crawler.ts";
import { groupFindings, type Issue } from "../group.ts";
import { collectContext } from "../llm/context.ts";
import { displayText, kindFor, rejectDraft, type TextDrafter } from "../llm/drafter.ts";
import { namePlacement } from "../llm/name-source.ts";
import { Symbolicator } from "../mapper/stack.ts";
import type { Finding } from "../model.ts";
import { writeBundle } from "./bundle.ts";
import { contrastColor, focusVisibleSelector, reflowMaxWidth } from "./codemods/css.ts";
import { addLang, type CodemodResult, divToButton } from "./codemods/markup.ts";
import { writeName } from "./codemods/text.ts";
import { type CssContext, locateDeclaration } from "./css.ts";
import { applyEdits, unifiedDiff, Workspace } from "./edits.ts";
import type { Evidence } from "./evidence.ts";
import type { FixOutcome, FixProposal, TextEdit } from "./model.ts";
import { captureState, type StateCapture, withState } from "./replay.ts";
import { riskyContext, triage } from "./triage.ts";
import { compareStates, fixedIn, stillThere, type Verdict } from "./verify.ts";

export interface FixOptions {
  apply: boolean;
  allowDirty?: boolean;
  /** Only issues of these rules. */
  rules?: string[];
  /** Where backups and patches go. */
  stateDir: string;
  log?: (message: string) => void;
  /** Reuse a browser (tests). */
  browser?: Browser;
  /** Draft the words for "needs text" issues (phase 5). Without it, they stay "needs text". */
  drafter?: TextDrafter;
  /** Stop drafting once this much has been spent (US$). */
  maxCostUsd?: number;
}

export interface FixRun {
  scan: ScanResult;
  outcomes: FixOutcome[];
  /** With apply: whether the verified fixes passed together and were kept. */
  applied: boolean;
  /** Files of the combined patch (dry run) or changed (apply), project-relative. */
  files: string[];
  patchDir: string | null;
  /** When a drafter was used: which model, how many calls, what they cost. */
  llm?: { model: string; calls: number; costUsd: number };
}

interface StateKey {
  pageUrl: string;
  state: string;
}

const keyOf = (s: StateKey) => `${s.state}\n${s.pageUrl}`;

export async function runFix(config: ScanConfig, options: FixOptions): Promise<FixRun> {
  const root = config.source.root ?? config.source.static;
  if (root === undefined) {
    throw new Error(
      "remedia11y fix needs the source: --source <dir> or source.static in the config",
    );
  }
  const log = options.log ?? (() => {});
  const workspace = new Workspace({
    root,
    stateDir: options.stateDir,
    allowDirty: options.allowDirty ?? false,
  });
  const recovered = workspace.recover();
  if (recovered.restored.length > 0)
    log(`restored after an earlier crash: ${recovered.restored.join(", ")}`);
  const browser = options.browser ?? (await chromium.launch());
  // Dev servers need a moment to rebuild after a file changes; a static server does not.
  const settleMs = config.fix.settleMs ?? (config.source.root !== undefined ? 1_500 : 0);

  try {
    log("scanning");
    const scan = await crawl(config, { browser });
    const issues = groupFindings(scan.findings).filter(
      (i) => options.rules === undefined || options.rules.includes(i.ruleId),
    );
    const site = new Site(config, browser, scan, workspace, settleMs);
    if (options.drafter !== undefined) {
      site.drafting = {
        drafter: options.drafter,
        maxCostUsd: options.maxCostUsd ?? 1,
        costUsd: 0,
        calls: 0,
      };
    }
    const outcomes: FixOutcome[] = [];
    for (const issue of issues) {
      log(`${issue.ruleId}: ${issue.occurrences[0]?.pageUrl ?? ""}`);
      outcomes.push(await fixOne(issue, site));
      await site.restore();
    }
    // Two fixes may edit the same text (two issues with the same CSS rule): keep one copy of an
    // identical edit, and reject a later fix whose edits overlap an earlier one's differently.
    resolveConflicts(outcomes);
    const verified = outcomes.filter((o) => o.kind === "verified");
    const files = [...new Set(verified.flatMap((o) => o.proposal.edits.map((e) => e.file)))];

    if (!options.apply) {
      const patchDir = writePatches(options.stateDir, verified, workspace);
      return { scan, outcomes, applied: false, files, patchDir, ...llmSummary(site) };
    }
    // Bundles from an earlier dry run describe edits that are now being applied (or rejected):
    // remove them so remedia11y pr cannot push them later.
    rmSync(resolve(options.stateDir, "fixes"), { recursive: true, force: true });
    const applied = await applyTogether(verified, site, workspace, log);
    if (applied) workspace.keepAll();
    else workspace.restoreAll();
    return {
      scan,
      outcomes,
      applied,
      files: applied ? files : [],
      patchDir: null,
      ...llmSummary(site),
    };
  } finally {
    workspace.restoreAll();
    workspace.close();
    if (options.browser === undefined) await browser.close();
  }
}

/** The live site and the project, as the fixer needs them. */
class Site {
  readonly #before = new Map<string, StateCapture>();
  readonly symbolicator: Symbolicator | undefined;
  readonly #origin: string;
  readonly #staticDir: string | undefined;

  readonly config: ScanConfig;
  readonly browser: Browser;
  readonly scan: ScanResult;
  readonly workspace: Workspace;
  readonly settleMs: number;
  /** The drafter and its running spend, when drafting is on. */
  drafting: Drafting | undefined;

  constructor(
    config: ScanConfig,
    browser: Browser,
    scan: ScanResult,
    workspace: Workspace,
    settleMs: number,
  ) {
    this.config = config;
    this.browser = browser;
    this.scan = scan;
    this.workspace = workspace;
    this.settleMs = settleMs;
    this.#origin = new URL(scan.startUrl).origin;
    this.#staticDir =
      config.source.static === undefined ? undefined : resolve(config.source.static);
    this.symbolicator =
      config.source.root === undefined
        ? undefined
        : new Symbolicator({ root: config.source.root, origin: scan.startUrl });
  }

  /** States to check for a fix: the issue's own, plus every scanned page's default state. */
  statesFor(issue: Issue): StateKey[] {
    const out = new Map<string, StateKey>();
    for (const o of issue.occurrences) out.set(keyOf(o), { pageUrl: o.pageUrl, state: o.state });
    for (const page of this.scan.pages) {
      if (page.status === "scanned")
        out.set(keyOf({ pageUrl: page.url, state: "default" }), {
          pageUrl: page.url,
          state: "default",
        });
    }
    return [...out.values()];
  }

  async before(key: StateKey, selectors: readonly string[]): Promise<StateCapture> {
    const cacheKey = `${keyOf(key)}\n${selectors.join(",")}`;
    let capture = this.#before.get(cacheKey);
    if (capture === undefined) {
      capture = await captureState(this.browser, this.config, key.pageUrl, key.state, selectors);
      this.#before.set(cacheKey, capture);
    }
    return capture;
  }

  /** After an edit: capture again, waiting for a dev server while the fix is not visible yet. */
  async after(
    key: StateKey,
    selectors: readonly string[],
    before: StateCapture,
    fixed: Readonly<Record<string, number>>,
  ): Promise<StateCapture> {
    let capture: StateCapture | undefined;
    for (let attempt = 0; attempt < (this.settleMs > 0 ? 6 : 1); attempt++) {
      if (this.settleMs > 0) await sleep(this.settleMs);
      capture = await captureState(this.browser, this.config, key.pageUrl, key.state, selectors);
      if (!stillThere(before.findings, capture.findings, fixed)) break;
    }
    return capture as StateCapture;
  }

  /** Put the project back, and give a dev server time to serve the original again. */
  async restore(): Promise<void> {
    this.workspace.restoreAll();
    if (this.settleMs > 0) await sleep(this.settleMs);
  }

  css(): CssContext {
    const staticDir = this.#staticDir;
    const root = this.workspace.root;
    return {
      staticFile: (url) => {
        if (staticDir === undefined) return null;
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          return null;
        }
        if (parsed.origin !== this.#origin) return null;
        let path: string;
        try {
          path = decodeURIComponent(parsed.pathname);
        } catch {
          return null;
        }
        const file = resolve(staticDir, `.${path}`);
        const rel = relative(root, file);
        return rel.startsWith("..") ? null : rel.split(sep).join("/");
      },
      read: (file) => this.workspace.read(file),
      ...(this.symbolicator === undefined ? {} : { symbolicator: this.symbolicator }),
    };
  }

  /** The language most scanned pages declare. */
  async siteLang(): Promise<string | null> {
    const seen = new Map<string, number>();
    for (const page of this.scan.pages.filter((p) => p.status === "scanned")) {
      const lang = await withState(this.browser, this.config, page.url, "default", (p) =>
        p.evaluate(() => document.documentElement.lang.trim()),
      ).catch(() => "");
      if (lang) seen.set(lang, (seen.get(lang) ?? 0) + 1);
    }
    return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  }
}

async function fixOne(issue: Issue, site: Site): Promise<FixOutcome> {
  const decision = triage(issue);
  if (decision.kind === "needs-text" && site.drafting !== undefined && kindFor(issue.ruleId)) {
    return draftOne(issue, site, site.drafting);
  }
  if (decision.kind !== "codemod") return { issue, ...decision };
  const first = issue.occurrences[0] as Finding;
  const selector = first.target.length === 1 ? (first.target[0] ?? "") : "";
  if (selector === "" || selector.includes(" >>> ")) {
    return { issue, kind: "needs-person", reason: "the element is in an iframe or shadow DOM" };
  }

  let result: CodemodResult;
  try {
    // The risk gate looks at every place the element appears (up to 5): a shared component may
    // sit inside a menu or a grid on another page.
    const places = new Map<string, Finding>();
    for (const o of issue.occurrences) places.set(`${o.pageUrl}\n${o.state}`, o);
    for (const o of [...places.values()].slice(1, 5)) {
      const target = o.target.length === 1 ? (o.target[0] ?? "") : "";
      if (target === "") continue;
      const risk = await withState(site.browser, site.config, o.pageUrl, o.state, (page) =>
        riskOf(page, target),
      );
      if (risk !== null) return { issue, kind: "needs-person", reason: `risk gate: ${risk}` };
    }
    result = await withState(
      site.browser,
      site.config,
      first.pageUrl,
      first.state,
      async (page) => {
        const risk = await riskOf(page, selector);
        if (risk !== null) return { reason: `risk gate: ${risk}` };
        return propose(decision.codemod, issue, first, selector, page, site);
      },
    );
  } catch (error) {
    return { issue, kind: "needs-person", reason: `could not reopen the page: ${String(error)}` };
  }
  if ("reason" in result) return { issue, kind: "needs-person", reason: result.reason };

  const reasons: string[] = [];
  for (const proposal of result.proposals) {
    const verdict = await tryProposal(issue, proposal, site, first);
    if (verdict.ok) {
      const patch = patchOf(proposal.edits, site.workspace);
      return {
        kind: "verified",
        issue,
        proposal,
        patch,
        notes: verdict.notes,
        checked: verdict.checked ?? 0,
        ...(verdict.evidence === undefined ? {} : { evidence: verdict.evidence }),
      };
    }
    reasons.push(`${proposal.codemod}: ${verdict.reasons.join("; ")}`);
  }
  const last = result.proposals.at(-1) as FixProposal;
  return { kind: "rejected", issue, proposal: last, reasons };
}

async function riskOf(page: Page, selector: string): Promise<string | null> {
  const chain = await page.evaluate((selector) => {
    const out: { role: string; draggable: boolean; editable: boolean; live: boolean }[] = [];
    for (let el = document.querySelector(selector); el; el = el.parentElement) {
      out.push({
        role: (el.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? "",
        draggable: el.getAttribute("draggable") === "true",
        editable: (el as HTMLElement).isContentEditable,
        live: el.hasAttribute("aria-live") && el.getAttribute("aria-live") !== "off",
      });
    }
    return out;
  }, selector);
  return riskyContext(chain);
}

async function propose(
  codemod: string,
  issue: Issue,
  first: Finding,
  selector: string,
  page: Page,
  site: Site,
): Promise<CodemodResult> {
  const host = issue.source?.host;
  if (codemod === "add-lang" || codemod === "div-to-button") {
    if (!host) return { reason: "no exact source location" };
    const text = site.workspace.read(host.file);
    if (codemod === "div-to-button") return divToButton(text, host);
    const lang = site.config.fix.lang ?? (await site.siteLang());
    if (lang === null) return { reason: "no page declares a language: set fix.lang in the config" };
    return addLang(text, host, lang);
  }
  const css = site.css();
  if (codemod === "contrast-color") {
    const found = await locateDeclaration(page, selector, "color", css);
    return "reason" in found ? found : contrastColor(found.found, first.summary);
  }
  if (codemod === "focus-visible-selector") {
    const found = await locateDeclaration(page, selector, "outline", css, [
      "focus",
      "focus-visible",
    ]);
    return "reason" in found
      ? found
      : focusVisibleSelector(found.found, site.workspace.read(found.found.file));
  }
  if (codemod === "reflow-max-width") {
    const found = await locateDeclaration(page, selector, "width", css);
    if ("reason" in found) return found;
    const extra = await page.evaluate((selector) => {
      const el = document.querySelector(selector);
      if (el === null) return 0;
      const s = getComputedStyle(el);
      if (s.boxSizing === "border-box") return 0;
      const px = (v: string) => Number.parseFloat(v) || 0;
      return (
        px(s.paddingLeft) + px(s.paddingRight) + px(s.borderLeftWidth) + px(s.borderRightWidth)
      );
    }, selector);
    return reflowMaxWidth(found.found, site.workspace.read(found.found.file), Math.ceil(extra));
  }
  return { reason: `unknown codemod ${codemod}` };
}

/** The elements a proposal may change on screen: its own regions, or the issue's elements. */
function regionSelectors(issue: Issue, proposal: FixProposal, page: string): string[] {
  if (proposal.allow.pixels === "none") return [];
  if (proposal.regions !== undefined) return proposal.regions;
  return issue.occurrences
    .filter((o) => o.pageUrl === page && o.target.length === 1)
    .map((o) => o.target[0] as string);
}

/** A proposal's verdict, with what a reviewer will want to see when it passed. */
type Tried = Verdict & { evidence?: Evidence; checked?: number };

async function tryProposal(
  issue: Issue,
  proposal: FixProposal,
  site: Site,
  first: Finding,
  /** The fixed element's text after the fix, when the fix gives it one (a drafted name). */
  newText?: string,
): Promise<Tried> {
  const states = site.statesFor(issue);
  const befores = new Map<string, StateCapture>();
  try {
    for (const key of states) {
      befores.set(
        keyOf(key),
        await site.before(key, regionSelectors(issue, proposal, key.pageUrl)),
      );
    }
  } catch (error) {
    return {
      ok: false,
      reasons: [`could not capture the page before the fix: ${String(error)}`],
      notes: [],
    };
  }
  try {
    // An edit the workspace refuses (uncommitted changes, not UTF-8, changed meanwhile) rejects
    // this proposal only; the run goes on with the next issue.
    for (const [file, edits] of byFile(proposal.edits)) site.workspace.edit(file, edits);
  } catch (error) {
    await site.restore();
    return {
      ok: false,
      reasons: [error instanceof Error ? error.message : String(error)],
      notes: [],
    };
  }
  try {
    const notes: string[] = [];
    let evidence: Evidence | undefined;
    const text = newText ?? textOf(first.html);
    for (const key of states) {
      const before = befores.get(keyOf(key)) as StateCapture;
      const fixed = fixedIn(
        issue.occurrences.filter((o) => o.pageUrl === key.pageUrl && o.state === key.state),
      );
      const target = { fixed, ruleId: issue.ruleId, text };
      const after = await site.after(
        key,
        regionSelectors(issue, proposal, key.pageUrl),
        before,
        fixed,
      );
      const verdict = compareStates(
        before,
        after,
        target,
        proposal.allow,
        proposal.relayout?.includes(key.state) ?? false,
      );
      if (!verdict.ok) {
        return {
          ok: false,
          reasons: verdict.reasons.map((r) => `${shortState(key)}: ${r}`),
          notes,
        };
      }
      notes.push(...verdict.notes.map((n) => `${shortState(key)}: ${n}`));
      if (evidence === undefined && key.pageUrl === first.pageUrl && key.state === first.state) {
        evidence = {
          page: key.pageUrl,
          state: key.state,
          before: before.shot,
          after: after.shot,
          boxes: before.boxes,
        };
      }
    }
    return {
      ok: true,
      reasons: [],
      notes,
      checked: states.length,
      ...(evidence === undefined ? {} : { evidence }),
    };
  } catch (error) {
    return {
      ok: false,
      reasons: [`could not capture the page after the fix: ${String(error)}`],
      notes: [],
    };
  } finally {
    await site.restore();
  }
}

/** Visible text of an HTML snippet. */
function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const shortState = (key: StateKey) =>
  `${new URL(key.pageUrl).pathname}${key.state === "default" ? "" : ` [${key.state}]`}`;

function byFile(edits: readonly TextEdit[]): Map<string, TextEdit[]> {
  const out = new Map<string, TextEdit[]>();
  for (const edit of edits) out.set(edit.file, [...(out.get(edit.file) ?? []), edit]);
  return out;
}

function patchOf(edits: readonly TextEdit[], workspace: Workspace): string {
  return [...byFile(edits)]
    .map(([file, list]) => {
      const before = workspace.read(file);
      return unifiedDiff(file, before, applyEdits(before, list));
    })
    .join("");
}

function writePatches(
  stateDir: string,
  verified: FixOutcome[],
  workspace: Workspace,
): string | null {
  const fixes = verified.filter(
    (o): o is Extract<FixOutcome, { kind: "verified" }> => o.kind === "verified",
  );
  const dir = resolve(stateDir, "fixes");
  // Only this run's patches: an old one left next to them would be mistaken for current.
  rmSync(dir, { recursive: true, force: true });
  if (fixes.length === 0) return null;
  mkdirSync(dir, { recursive: true });
  for (const [i, fix] of fixes.entries()) {
    const name = `${String(i + 1).padStart(2, "0")}-${fix.issue.ruleId}`;
    writeFileSync(join(dir, `${name}.patch`), fix.patch);
    // The same fix as an evidence bundle (patch, pictures, what was verified) for remedia11y pr.
    writeBundle(dir, name, fix, resolve(workspace.root));
  }
  // All of them together, as one patch per file (edits in one file combined).
  writeFileSync(join(dir, "all.patch"), patchOf(combinedEdits(fixes), workspace));
  return dir;
}

/**
 * Two fixes that edit the same text: identical edits are kept once; a later fix whose edits
 * overlap an earlier one's differently is rejected (it was verified alone, not together).
 */
function resolveConflicts(outcomes: FixOutcome[]): void {
  const taken = new Map<string, TextEdit[]>();
  const same = (a: TextEdit, b: TextEdit) =>
    a.start === b.start && a.end === b.end && a.text === b.text;
  // Overlap, counting an insertion at the edge of another edit as touching it.
  const overlaps = (a: TextEdit, b: TextEdit) =>
    a.start < b.end + (b.start === b.end ? 1 : 0) && b.start < a.end + (a.start === a.end ? 1 : 0);
  for (const [i, outcome] of outcomes.entries()) {
    if (outcome.kind !== "verified") continue;
    const clash = outcome.proposal.edits.find((edit) =>
      (taken.get(edit.file) ?? []).some((t) => overlaps(edit, t) && !same(edit, t)),
    );
    if (clash !== undefined) {
      outcomes[i] = {
        kind: "rejected",
        issue: outcome.issue,
        proposal: outcome.proposal,
        reasons: [
          `its edit in ${clash.file} overlaps an earlier fix: apply that one, then run again`,
        ],
      };
      continue;
    }
    for (const edit of outcome.proposal.edits) {
      const list = taken.get(edit.file) ?? [];
      if (!list.some((t) => same(t, edit))) list.push(edit);
      taken.set(edit.file, list);
    }
  }
}

/** Every verified fix's edits, identical ones once. */
function combinedEdits(fixes: readonly Extract<FixOutcome, { kind: "verified" }>[]): TextEdit[] {
  const out: TextEdit[] = [];
  for (const edit of fixes.flatMap((f) => f.proposal.edits)) {
    const dup = out.some(
      (o) =>
        o.file === edit.file &&
        o.start === edit.start &&
        o.end === edit.end &&
        o.text === edit.text,
    );
    if (!dup) out.push(edit);
  }
  return out;
}

/**
 * Apply every verified fix at once and run the full verifier again on every affected state, with
 * all of them in place: the union of their allowed regions and texts, nothing else.
 */
async function applyTogether(
  verified: FixOutcome[],
  site: Site,
  workspace: Workspace,
  log: (message: string) => void,
): Promise<boolean> {
  const fixes = verified.filter(
    (o): o is Extract<FixOutcome, { kind: "verified" }> => o.kind === "verified",
  );
  if (fixes.length === 0) return false;
  log(`applying ${fixes.length} verified fixes together`);
  const states = new Map<string, StateKey>();
  for (const fix of fixes) for (const key of site.statesFor(fix.issue)) states.set(keyOf(key), key);
  const regions = (page: string) => [
    ...new Set(fixes.flatMap((f) => regionSelectors(f.issue, f.proposal, page))),
  ];
  const allow = {
    pixels: fixes.some((f) => f.proposal.allow.pixels === "element") ? "element" : "none",
    // Drafted names are paired with their lines first (target.names in compareStates); what is
    // left must be about the element-allowed fixes, or nothing.
    tree: fixes.some((f) => f.proposal.allow.tree === "element")
      ? "element"
      : fixes.some((f) => f.proposal.allow.tree === "name")
        ? "name"
        : "none",
  } as const;
  const befores = new Map<string, StateCapture>();
  for (const [k, key] of states) befores.set(k, await site.before(key, regions(key.pageUrl)));
  try {
    for (const [file, edits] of byFile(combinedEdits(fixes))) workspace.edit(file, edits);
  } catch (error) {
    log(`could not apply them together: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  const texts = fixes
    .filter((f) => f.draft === undefined)
    .map((f) => textOf(f.issue.occurrences[0]?.html ?? ""));
  const names = fixes.flatMap((f) => (f.draft ? [f.draft.text] : []));
  for (const [k, key] of states) {
    const before = befores.get(k) as StateCapture;
    const fixed = fixedIn(
      fixes.flatMap((f) =>
        f.issue.occurrences.filter((o) => o.pageUrl === key.pageUrl && o.state === key.state),
      ),
    );
    const target = { fixed, ruleId: "the fixed issues", text: texts, names };
    const after = await site.after(key, regions(key.pageUrl), before, fixed);
    const relayout = fixes.some((f) => f.proposal.relayout?.includes(key.state) ?? false);
    const verdict = compareStates(before, after, target, allow, relayout);
    if (!verdict.ok) {
      log(
        `together they fail on ${shortState(key)} (${verdict.reasons.join("; ")}): nothing applied`,
      );
      return false;
    }
  }
  return true;
}

interface Drafting {
  drafter: TextDrafter;
  maxCostUsd: number;
  costUsd: number;
  calls: number;
}

function llmSummary(site: Site): { llm?: { model: string; calls: number; costUsd: number } } {
  const d = site.drafting;
  return d === undefined
    ? {}
    : { llm: { model: d.drafter.model, calls: d.calls, costUsd: d.costUsd } };
}

/**
 * An issue that needs words: find where the words go, ask the drafter once, check the draft,
 * write it with a codemod and verify it like any fix. Every way out without a verified edit is an
 * honest outcome with its reason; nothing is ever written that the verifier did not pass.
 */
async function draftOne(issue: Issue, site: Site, drafting: Drafting): Promise<FixOutcome> {
  const kind = kindFor(issue.ruleId);
  const host = issue.source?.host;
  if (kind === null)
    return { issue, kind: "needs-person", reason: `no drafting for ${issue.ruleId}` };
  if (issue.source?.confidence !== "exact" || !host) {
    return {
      issue,
      kind: "not-mapped",
      reason: "the element's own source line is not known for certain",
    };
  }
  const owners = issue.source.owners;
  // One draft describes one element: an issue that groups several elements written separately
  // (two <img> on one line) needs one text each.
  const hosts = new Set(
    issue.occurrences.map((o) =>
      o.source?.host ? `${o.source.host.file}:${o.source.host.line}:${o.source.host.column}` : "",
    ),
  );
  if (hosts.size > 1) {
    return {
      issue,
      kind: "needs-text",
      reason: `it covers ${hosts.size} elements written separately on one line: each needs its own words`,
    };
  }
  // One line of code that renders different things (a list, a template fed with data): one text
  // written there would be shown for all of them. Only identical copies may share a draft.
  if (new Set(issue.occurrences.map((o) => o.html)).size > 1) {
    return {
      issue,
      kind: "needs-person",
      reason:
        "this line renders different content in different places (a list or template): the words must come from the data",
    };
  }
  const first = issue.occurrences[0] as Finding;
  const selector = first.target.length === 1 ? (first.target[0] ?? "") : "";
  if (selector === "" || selector.includes(" >>> ")) {
    return { issue, kind: "needs-person", reason: "the element is in an iframe or shadow DOM" };
  }
  let placement: ReturnType<typeof namePlacement>;
  try {
    placement = namePlacement(host, owners, kind, (file) => site.workspace.read(file));
  } catch (error) {
    return { issue, kind: "needs-person", reason: `cannot read the source: ${String(error)}` };
  }
  if ("reason" in placement) return { issue, kind: "needs-person", reason: placement.reason };
  if (drafting.costUsd >= drafting.maxCostUsd) {
    return {
      issue,
      kind: "needs-text",
      reason: `the drafting budget (US$${drafting.maxCostUsd.toFixed(2)}) is used up`,
    };
  }

  let request: Awaited<ReturnType<typeof collectContext>>;
  try {
    request = await withState(
      site.browser,
      site.config,
      first.pageUrl,
      first.state,
      async (page) => {
        const risk = await riskOf(page, selector);
        if (risk !== null) throw new Error(`risk gate: ${risk}`);
        const callSite = placement.where === "call-site" ? owners[0]?.at : undefined;
        return collectContext(page, selector, first, kind, {
          host,
          ...(callSite === undefined ? {} : { callSite }),
          read: (file) => site.workspace.read(file),
        });
      },
    );
  } catch (error) {
    return {
      issue,
      kind: "needs-person",
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  const result = await drafting.drafter.draft(request);
  drafting.calls++;
  drafting.costUsd += result.costUsd;
  if (result.draft === undefined) {
    return { issue, kind: "needs-text", reason: `no draft: ${result.failed ?? "unknown"}` };
  }
  const draft = result.draft;
  const problem = rejectDraft(draft, request);
  if (problem !== null) {
    return {
      issue,
      kind: "needs-text",
      reason: `draft "${displayText(draft.text, 80)}" not used: ${problem}`,
    };
  }
  if (draft.decorative) {
    return {
      issue,
      kind: "needs-person",
      reason: `the draft says the image is decorative (alt=""): ${displayText(draft.reason)} A person must confirm that.`,
    };
  }
  const summary = { alt: "Alt text", name: "Accessible name", label: "Label" }[kind];
  const words = draft.text.trim();
  const proposed = writeName(placement, words, `${summary} (draft, review the words)`);
  if ("reason" in proposed) return { issue, kind: "needs-person", reason: proposed.reason };
  const proposal = proposed.proposals[0] as FixProposal;
  const verdict = await tryProposal(issue, proposal, site, first, words);
  if (!verdict.ok) return { kind: "rejected", issue, proposal, reasons: verdict.reasons };
  return {
    kind: "verified",
    issue,
    proposal,
    patch: patchOf(proposal.edits, site.workspace),
    notes: verdict.notes,
    checked: verdict.checked ?? 0,
    ...(verdict.evidence === undefined ? {} : { evidence: verdict.evidence }),
    draft: { text: words, reason: displayText(draft.reason), model: drafting.drafter.model },
  };
}
