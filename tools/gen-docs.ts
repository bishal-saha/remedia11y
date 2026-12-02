/**
 * Generate docs/cli.md from the command line's own help text, so the reference can never drift
 * from the code (test/unit/docs.test.ts fails when it does).
 *
 *   node tools/gen-docs.ts          # rewrite docs/cli.md
 */
import { writeFileSync } from "node:fs";
import { buildProgram } from "../src/cli.ts";

export function cliReference(): string {
  const program = buildProgram(() => {});
  // A fixed width: the help must not depend on the terminal the generator runs in.
  for (const command of [program, ...program.commands]) command.configureHelp({ helpWidth: 100 });
  const out = [
    "# Command-line reference",
    "",
    "Generated from `remedia11y --help` by `node tools/gen-docs.ts`; do not edit by hand.",
    "",
    "Exit codes: `0` no issues · `1` issues found (`ci`: new issues or stale baseline entries; `pr`: some fixes skipped) · `2` scan incomplete (`ci`: some pages or states could not be scanned; `pr`: stopped by a rate limit) · `3` bad arguments, configuration or setup.",
    "",
    "```text",
    program.helpInformation().trimEnd(),
    "```",
  ];
  for (const command of program.commands) {
    out.push("", `## remedia11y ${command.name()}`, "", command.description(), "", "```text", command.helpInformation().trimEnd(), "```");
  }
  return `${out.join("\n")}\n`;
}

if (import.meta.main) {
  writeFileSync(new URL("../docs/cli.md", import.meta.url), cliReference());
  console.log("wrote docs/cli.md");
}
