/** Run axe-core on a Playwright page and turn its results into Findings. */
import AxeBuilder from "@axe-core/playwright";
import type { AxeResults, CrossTreeSelector } from "axe-core";
import type { Page } from "playwright";
import { type Finding, type Impact, parseWcagTags } from "../model.ts";

/** WCAG 2.0, 2.1 and 2.2 success criteria at levels A and AA. No best-practice rules (yet). */
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

/**
 * axe ships "target-size" (WCAG 2.2 SC 2.5.8, its only 2.2 A/AA rule) disabled, and withTags()
 * does not switch disabled rules on. It has to be enabled by name.
 */
export const ENABLED_RULES = ["target-size"];

/**
 * axe's run options. runOnly is set here, not with AxeBuilder.withTags(): .options() replaces the
 * whole options object, so withTags() followed by options() silently ran every rule, best-practice
 * ones included (found in phase 7, when coverage was compared with a real run).
 */
export function axeOptions() {
  return {
    ancestry: true,
    runOnly: { type: "tag" as const, values: AXE_TAGS },
    rules: Object.fromEntries(ENABLED_RULES.map((id) => [id, { enabled: true }])),
  };
}

/** What axe did across a scan, beyond its violations (for the reports' coverage). */
export interface AxeLog {
  /** Rules that examined at least one element (passed, failed or could not decide). */
  applicable: Set<string>;
  /** Rule → elements axe could not decide ("needs review"). */
  needsReview: Map<string, number>;
}

export interface PageContext {
  pageUrl: string;
  state: string;
}

/** axe selectors: one entry per iframe hop; an entry that is itself an array is a shadow-DOM path. */
export function flattenSelector(selector: readonly CrossTreeSelector[]): string[] {
  return selector.map((hop) => (typeof hop === "string" ? hop : hop.join(" >>> ")));
}

export function normaliseAxe(results: AxeResults, ctx: PageContext): Finding[] {
  const findings: Finding[] = [];
  for (const rule of results.violations) {
    const wcag = parseWcagTags(rule.tags);
    for (const node of rule.nodes) {
      findings.push({
        ruleId: rule.id,
        impact: (node.impact ?? rule.impact ?? null) as Impact | null,
        wcag,
        help: rule.help,
        helpUrl: rule.helpUrl,
        pageUrl: ctx.pageUrl,
        state: ctx.state,
        target: flattenSelector(node.target),
        ancestry: flattenSelector(node.ancestry ?? node.target),
        html: node.html,
        summary: node.failureSummary ?? "",
      });
    }
  }
  return findings;
}

/**
 * Scan the page as it is right now (whatever state it is in).
 * The page must come from browser.newContext(): AxeBuilder opens a helper page in that context.
 */
export async function runAxe(page: Page, ctx: PageContext, log?: AxeLog): Promise<Finding[]> {
  const results = await new AxeBuilder({ page }).options(axeOptions()).analyze();
  if (log !== undefined) {
    for (const rule of [...results.passes, ...results.violations, ...results.incomplete]) {
      log.applicable.add(rule.id);
    }
    for (const rule of results.incomplete) {
      log.needsReview.set(rule.id, (log.needsReview.get(rule.id) ?? 0) + rule.nodes.length);
    }
  }
  return normaliseAxe(results, ctx);
}
