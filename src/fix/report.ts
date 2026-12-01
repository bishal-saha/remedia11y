/** What `remedia11y fix` prints. */
import { displayText } from "../llm/drafter.ts";
import { printable } from "../report.ts";
import type { FixRun } from "./runner.ts";

const LABEL: Record<string, string> = {
  verified: "fixed + verified",
  rejected: "rejected",
  "needs-text": "needs text",
  "needs-person": "needs a person",
  "not-mapped": "not mapped",
};

export function renderFixReport(run: FixRun, apply: boolean): string {
  const lines: string[] = [];
  const counts = new Map<string, number>();
  for (const outcome of run.outcomes) counts.set(outcome.kind, (counts.get(outcome.kind) ?? 0) + 1);
  lines.push(
    `Issues: ${run.outcomes.length} · ${[...counts]
      .map(([kind, n]) => `${LABEL[kind] ?? kind} ${n}`)
      .join(" · ")}`,
    "",
  );
  for (const o of run.outcomes) {
    const where = o.issue.occurrences[0];
    const page = where ? new URL(where.pageUrl).pathname : "";
    lines.push(`  ${(LABEL[o.kind] ?? o.kind).padEnd(16)} ${o.issue.ruleId.padEnd(24)} ${page}`);
    if (o.kind === "verified") {
      lines.push(`      ${o.proposal.description}`);
      if (o.draft) {
        lines.push(
          `      ! drafted by ${o.draft.model}: review the words before shipping. ${displayText(o.draft.reason)}`,
        );
      }
      for (const note of o.notes.slice(0, 3)) lines.push(`      · ${note}`);
    } else if (o.kind === "rejected") {
      for (const reason of o.reasons) lines.push(`      ✗ ${reason}`);
    } else {
      lines.push(`      ${o.reason}`);
    }
  }
  lines.push("");
  if (run.llm) {
    lines.push(
      `Drafting: ${run.llm.calls} call${run.llm.calls === 1 ? "" : "s"} to ${run.llm.model}, US$${run.llm.costUsd.toFixed(4)}.`,
    );
  }
  if (apply) {
    lines.push(
      run.applied
        ? `Applied: ${run.files.join(", ")} (all verified fixes together; review with git diff).`
        : "Nothing applied: the verified fixes did not pass together, or there were none.",
    );
  } else {
    lines.push(
      run.patchDir === null
        ? "No verified fixes. Your files are unchanged."
        : `Your files are unchanged. Verified fixes as patches: ${run.patchDir} (all.patch has them all; --apply writes them).`,
    );
  }
  return `${lines.map(printable).join("\n")}\n`;
}
