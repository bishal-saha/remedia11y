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
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { loadConfig } from "../src/config.ts";
import { renderFixReport } from "../src/fix/report.ts";
import { runFix } from "../src/fix/runner.ts";
import { serveStatic } from "../test/helpers/static-server.ts";

const ROOT = resolve(import.meta.dirname, "..");
export const MARKER = ".remedia11y-fixed-demo";

/**
 * Why `out` may not be used (it is deleted and replaced), or null. Never inside the repository: a
 * typo like `--out .` would delete it, and an untracked folder there makes every edit
 * "uncommitted". Never over a non-empty folder this tool did not make.
 */
export function outProblem(out: string, root: string): string | null {
  const inRepo = relative(root, out);
  if (inRepo === "" || (!inRepo.startsWith("..") && !isAbsolute(inRepo))) {
    return `--out must be outside the repository: ${out}`;
  }
  if (existsSync(out) && !statSync(out).isDirectory()) return `${out} is a file, not a folder`;
  if (existsSync(out) && readdirSync(out).length > 0 && !existsSync(join(out, MARKER))) {
    return `${out} exists and was not made by fixed-demo; choose an empty or new folder`;
  }
  return null;
}

function option(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const port = Number(option(argv, "--port") ?? 4174);
  const given = option(argv, "--out");
  const out = given === undefined ? mkdtempSync(join(tmpdir(), "kestrel-fixed-")) : resolve(given);
  const problem = outProblem(out, ROOT);
  if (problem !== null) {
    console.error(problem);
    return 2;
  }
  rmSync(out, { recursive: true, force: true });
  cpSync(join(ROOT, "demo/kestrel-shop"), out, { recursive: true });
  writeFileSync(join(out, MARKER), "made by tools/fixed-demo.ts; safe to delete\n");

  // Fix against a temporary server on a free port, then serve the result on the fixed port.
  const scratch = await serveStatic(out);
  let drafter: import("../src/llm/drafter.ts").TextDrafter | undefined;
  let applied = false;
  try {
    const config = loadConfig(join(out, "remedia11y.config.json"), { url: scratch.url });
    if (argv.includes("--llm")) {
      const { ClaudeDrafter } = await import("../src/llm/claude.ts");
      drafter = new ClaudeDrafter(config.llm.model === undefined ? {} : { model: config.llm.model });
    }
    const run = await runFix(config, {
      apply: true,
      stateDir: join(out, ".remedia11y"),
      log: (m) => console.error(m),
      ...(drafter === undefined ? {} : { drafter, maxCostUsd: config.llm.maxCostUsd }),
    });
    applied = run.applied;
    process.stdout.write(renderFixReport(run, true));
  } finally {
    await scratch.close();
  }
  if (!applied) {
    // Serving the unchanged copy would test the broken shop as if it were fixed.
    console.error("The verified fixes did not pass together (or there were none); nothing to test.");
    return 1;
  }
  const server = await serveStatic(out, port);
  console.log(`\nFixed Kestrel shop: ${server.url}  (files in ${out}; Ctrl-C to stop)`);
  console.log("Now follow docs/screen-reader-test.md.");
  await new Promise<void>((done) => process.once("SIGINT", () => done()));
  await server.close();
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
