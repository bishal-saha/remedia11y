/**
 * The Kestrel demo shop with every verified fix applied, served for a manual screen-reader pass
 * (docs/screen-reader-test.md). Works on a copy; the demo in the repository is never edited.
 *
 *   node tools/fixed-demo.ts                 # copy, fix (codemods), serve on http://127.0.0.1:4174/
 *   node tools/fixed-demo.ts --llm           # also draft alt text, names and labels (API key, costs money)
 *   node tools/fixed-demo.ts --port 4300 --out /tmp/kestrel-fixed
 *
 * It prints what was fixed and what is still open (and why), so the tester knows which problems
 * are expected to remain.
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig } from "../src/config.ts";
import { renderFixReport } from "../src/fix/report.ts";
import { runFix } from "../src/fix/runner.ts";
import { serveStatic } from "../test/helpers/static-server.ts";

const ROOT = resolve(import.meta.dirname, "..");

function option(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const port = Number(option(argv, "--port") ?? 4174);
  const out = option(argv, "--out") ?? mkdtempSync(join(tmpdir(), "kestrel-fixed-"));
  rmSync(out, { recursive: true, force: true });
  cpSync(join(ROOT, "demo/kestrel-shop"), out, { recursive: true });

  // Fix against a temporary server on a free port, then serve the result on the fixed port.
  const scratch = await serveStatic(out);
  let drafter: import("../src/llm/drafter.ts").TextDrafter | undefined;
  if (argv.includes("--llm")) {
    const { ClaudeDrafter } = await import("../src/llm/claude.ts");
    drafter = new ClaudeDrafter();
  }
  try {
    const config = loadConfig(join(out, "remedia11y.config.json"), { url: scratch.url });
    const run = await runFix(config, {
      apply: true,
      stateDir: join(out, ".remedia11y"),
      log: (m) => console.error(m),
      ...(drafter === undefined ? {} : { drafter }),
    });
    process.stdout.write(renderFixReport(run, true));
    if (!run.applied) {
      console.error("The verified fixes did not pass together; the copy is unchanged.");
    }
  } finally {
    await scratch.close();
  }
  const server = await serveStatic(out, port);
  console.log(`\nFixed Kestrel shop: ${server.url}  (files in ${out}; Ctrl-C to stop)`);
  console.log("Now follow docs/screen-reader-test.md.");
  await new Promise<void>((done) => process.once("SIGINT", () => done()));
  await server.close();
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
