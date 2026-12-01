/**
 * Last resort: search the project's files for the element's markup.
 *
 * Used only when nothing better mapped a finding and a project root is known. Clues from the
 * element's HTML, weighted by how unusual they are: its id (3), its text (2), each hand-written
 * class (1). The line with the highest score wins, and only when it wins clearly (no tie) and
 * scores at least 2. The answer is always `heuristic`: shown in reports, never fixed automatically.
 */
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { looksGenerated } from "../group.ts";
import type { SourceLocation } from "../model.ts";
import { snippetAttributes } from "./html.ts";

export interface Clue {
  text: string;
  weight: number;
}

export interface SourceLine {
  file: string;
  line: number;
  text: string;
}

/** What to look for, from the element's outer HTML. */
export function cluesFrom(html: string): Clue[] {
  const clues: Clue[] = [];
  const first = snippetAttributes(html);
  const id = first?.attrs.get("id");
  if (id && !looksGenerated(id)) clues.push({ text: id, weight: 3 });
  const text = html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length >= 6 && text.length <= 80 && !text.endsWith("…")) clues.push({ text, weight: 2 });
  for (const name of (first?.attrs.get("class") ?? "").split(/\s+/)) {
    if (name.length >= 3 && !looksGenerated(name)) clues.push({ text: name, weight: 1 });
  }
  return clues;
}

/** A clue counts once per line, as a whole word (so "card" does not match "cardigan"). */
function matcher(clue: string): RegExp {
  const escaped = clue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w-])${escaped}($|[^\\w-])`);
}

/**
 * The single best line for these clues, or null when nothing scores at least 2 or the top score
 * is shared by two lines (a guess between two places is no guess).
 */
export function bestLine(lines: readonly SourceLine[], clues: readonly Clue[]): SourceLine | null {
  let best: SourceLine | null = null;
  let bestScore = 0;
  let tied = false;
  // Compile each clue once: this loop runs over every line of the project.
  const compiled = clues.map((clue) => ({ test: matcher(clue.text), weight: clue.weight }));
  for (const line of lines) {
    let score = 0;
    for (const clue of compiled) if (clue.test.test(line.text)) score += clue.weight;
    if (score > bestScore) {
      best = line;
      bestScore = score;
      tied = false;
    } else if (score === bestScore && score > 0) {
      tied = true;
    }
  }
  return best !== null && bestScore >= 2 && !tied ? best : null;
}

const SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", "coverage", ".remedia11y"]);
const SOURCE = /\.(tsx|jsx|ts|js|html|htm|vue|svelte|astro)$/i;
const MAX_FILES = 5_000;
const MAX_BYTES = 1024 * 1024;
/** All files together: a huge repository is searched only in part, never exhausts memory. */
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

/** The project's source lines, loaded once per scan, only from inside the root. */
export class SourceSearch {
  readonly #root: string;
  #lines: Promise<SourceLine[]> | undefined;

  constructor(root: string) {
    this.#root = resolve(root);
  }

  async find(html: string): Promise<SourceLocation | null> {
    const clues = cluesFrom(html);
    if (clues.length === 0) return null;
    // A failed load is not cached: the next finding tries again.
    this.#lines ??= this.#load().catch(() => {
      this.#lines = undefined;
      return [];
    });
    const hit = bestLine(await this.#lines, clues);
    return hit === null ? null : { file: hit.file, line: hit.line, column: 0 };
  }

  async #load(): Promise<SourceLine[]> {
    const root = await realpath(this.#root).catch(() => this.#root);
    const lines: SourceLine[] = [];
    let files = 0;
    let bytes = 0;
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (files >= MAX_FILES || bytes >= MAX_TOTAL_BYTES) return;
        // Symbolic links are not followed: they could lead outside the project.
        if (entry.isSymbolicLink() || SKIP.has(entry.name)) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile() && SOURCE.test(entry.name)) {
          // One unreadable or vanished file is skipped, not fatal.
          const size = await stat(path).then(
            (s) => s.size,
            () => Number.POSITIVE_INFINITY,
          );
          if (size > MAX_BYTES) continue;
          const text = await readFile(path, "utf8").catch(() => null);
          if (text === null) continue;
          files++;
          bytes += size;
          const file = relative(root, path).split(sep).join("/");
          for (const [i, line] of text.split("\n").entries()) {
            lines.push({ file, line: i + 1, text: line });
          }
        }
      }
    };
    await walk(root);
    return lines;
  }
}
