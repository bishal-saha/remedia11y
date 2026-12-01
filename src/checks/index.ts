/**
 * Run remedia11y's own checks on a page in its current state (after axe, which only reads the DOM;
 * these press keys and change focus, so they go last).
 */
import type { Page } from "playwright";
import type { Finding } from "../model.ts";
import { inspectFocus } from "./focus.ts";
import { checkReachable, checkTrap } from "./keyboard.ts";
import type { CheckContext } from "./rules.ts";
import { walk } from "./tab-walk.ts";

export { checkReflow, REFLOW_VIEWPORT } from "./reflow.ts";
export { CUSTOM_RULES } from "./rules.ts";

export interface CheckSwitches {
  keyboard: boolean;
  focusVisible: boolean;
  focusNotObscured: boolean;
  reflow: boolean;
}

export interface CheckOptions {
  checks: CheckSwitches;
  /** Most Tab presses per state; a walk that needs more is "unfinished" (no 2.1.1 verdict). */
  maxTabStops: number;
  /** Date.now() value after which the walk stops pressing keys. */
  deadline?: number;
}

export interface CustomCheckResult {
  findings: Finding[];
  /** Set when the walk could not finish: its findings are partial (the scan is incomplete). */
  unfinished?: string;
}

/** Keyboard and focus checks: one tab walk, focus checks at every stop, keyboard checks after. */
export async function runCustomChecks(
  page: Page,
  ctx: CheckContext,
  options: CheckOptions,
): Promise<CustomCheckResult> {
  const { checks } = options;
  if (!checks.keyboard && !checks.focusVisible && !checks.focusNotObscured) return { findings: [] };
  const findings: Finding[] = [];
  const walked = await walk(
    page,
    options.maxTabStops,
    async (stop) => {
      findings.push(...(await inspectFocus(page, stop, ctx, checks)));
    },
    options.deadline,
  );
  if (checks.keyboard) {
    // Reachability first: it only reads the page. The trap check presses keys to try to escape.
    findings.push(...(await checkReachable(page, walked, ctx)));
    findings.push(...(await checkTrap(page, walked, ctx)));
  }
  if (walked.analysis.kind !== "unfinished") return { findings };
  const why =
    walked.presses >= options.maxTabStops
      ? `the limit of ${options.maxTabStops} Tab presses (maxTabStops)`
      : "its time limit";
  return {
    findings,
    unfinished: `keyboard walk stopped at ${why} after ${walked.analysis.stops.length} stops`,
  };
}
