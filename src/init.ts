/**
 * `remedia11y init [dir]`: look at a project and print how to set up source mapping for it.
 * It only reads file names; it never edits the project (changing a config is the user's call).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

export type ProjectKind = "next" | "vite" | "static" | "unknown";

const NEXT = ["next.config.ts", "next.config.mjs", "next.config.js", "next.config.cjs"];
const VITE = ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"];

export function detectProject(dir: string): { kind: ProjectKind; file: string | null } {
  const first = (names: string[]) => names.find((name) => existsSync(join(dir, name))) ?? null;
  const next = first(NEXT);
  if (next !== null) return { kind: "next", file: next };
  const vite = first(VITE);
  if (vite !== null) return { kind: "vite", file: vite };
  if (existsSync(join(dir, "index.html"))) return { kind: "static", file: "index.html" };
  return { kind: "unknown", file: null };
}

export function initInstructions(dir: string): string {
  const { kind, file } = detectProject(dir);
  const scan = (url: string) => `     remedia11y scan ${url} --source ${dir}`;
  switch (kind) {
    case "next":
      return [
        `Next.js app (${file}). To map every finding to the line that renders it:`,
        "",
        "  1. npm install -D remedia11y",
        `  2. In ${file}, wrap your config:`,
        '       import { withRemedia11y } from "remedia11y/next";',
        "       export default withRemedia11y(nextConfig);",
        "     It adds a loader to `next dev` only; `next build` is not touched.",
        "  3. Run `next dev`, then:",
        scan("http://localhost:3000/"),
        "",
        "Without step 2, --source still maps through React's dev stacks (no loader needed).",
      ].join("\n");
    case "vite":
      return [
        `Vite app (${file}). To map every finding to the line that renders it:`,
        "",
        "  1. npm install -D remedia11y",
        `  2. In ${file}, add the plugin before React's:`,
        '       import { remedia11y } from "remedia11y/vite";',
        "       plugins: [remedia11y(), react()]",
        "     It runs on the dev server only; `vite build` is not touched.",
        "  3. Run `vite`, then:",
        scan("http://localhost:5173/"),
        "",
        "Without step 2, --source still maps through React's dev stacks (no loader needed).",
      ].join("\n");
    case "static":
      return [
        "Static site (index.html). Serve this folder, and tell remedia11y where its files are,",
        "in remedia11y.config.json:",
        "",
        '  { "url": "http://localhost:8080/", "source": { "static": "." } }',
      ].join("\n");
    default:
      return [
        `No Next.js, Vite or static site found in ${dir}.`,
        "remedia11y can still scan the running site; with --source <dir> it maps what it can",
        "through React's dev stacks, or guesses from the code (marked as guesses).",
      ].join("\n");
  }
}
