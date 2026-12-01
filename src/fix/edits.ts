/**
 * Changing project files safely.
 *
 * - `applyEdits` and `unifiedDiff` are pure: text in, text out.
 * - `Workspace` writes files for the verifier and always knows how to put them back: before the
 *   first write to a file it keeps the exact original bytes, in memory and in
 *   `<stateDir>/backup/` with a manifest, and restores them on `restore`, on process exit and on
 *   Ctrl+C. A run that crashed leaves the manifest; the next run restores those files first (if
 *   nobody has changed them since).
 * - Only files inside the project root are written, never a file with uncommitted changes in git
 *   (unless allowDirty), never a file whose bytes are not plain UTF-8 text.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { TextEdit } from "./model.ts";

export class EditError extends Error {
  override name = "EditError";
}

/** Apply non-overlapping edits to one text. */
export function applyEdits(text: string, edits: readonly Omit<TextEdit, "file">[]): string {
  // By start; at the same start an insertion (empty range) goes before a replacement.
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let at = 0;
  for (const edit of sorted) {
    if (edit.start < at || edit.end < edit.start || edit.end > text.length) {
      throw new EditError(`overlapping or out-of-range edit at ${edit.start}-${edit.end}`);
    }
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/** A file's lines, and whether the last one ends without a newline. */
function linesOf(text: string): { lines: string[]; noEol: boolean } {
  if (text === "") return { lines: [], noEol: false };
  const noEol = !text.endsWith("\n");
  return { lines: (noEol ? text : text.slice(0, -1)).split("\n"), noEol };
}

const NO_EOL = "\\ No newline at end of file";

/**
 * A unified diff with one hunk around the changed lines (3 lines of context), in the form
 * `git apply` and `patch` accept: lines counted without the empty string after the last newline,
 * "\ No newline at end of file" where needed, and an empty side numbered from the line before it.
 */
export function unifiedDiff(file: string, before: string, after: string): string {
  if (before === after) return "";
  const A = linesOf(before);
  const B = linesOf(after);
  const a = A.lines;
  const b = B.lines;
  // A last line without a newline is a different line from the same text with one.
  const key = (lines: string[], noEol: boolean, i: number) =>
    noEol && i === lines.length - 1 ? `${lines[i]}\u0000` : lines[i];
  const same = (i: number, j: number) => key(a, A.noEol, i) === key(b, B.noEol, j);
  let first = 0;
  while (first < a.length && first < b.length && same(first, first)) first++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= first && endB >= first && same(endA, endB)) {
    endA--;
    endB--;
  }
  const from = Math.max(0, first - 3);
  const toA = Math.min(a.length - 1, endA + 3);
  const toB = Math.min(b.length - 1, endB + 3);
  const countA = toA - from + 1;
  const countB = toB - from + 1;
  const start = (count: number) => (count === 0 ? from : from + 1);
  const lines = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${start(countA)},${countA} +${start(countB)},${countB} @@`,
  ];
  const push = (prefix: string, text: string, last: boolean) => {
    lines.push(`${prefix}${text}`);
    if (last) lines.push(NO_EOL);
  };
  const lastA = (i: number) => A.noEol && i === a.length - 1;
  const lastB = (i: number) => B.noEol && i === b.length - 1;
  for (let i = from; i < first; i++) push(" ", a[i] as string, false);
  for (let i = first; i <= endA; i++) push("-", a[i] as string, lastA(i));
  for (let i = first; i <= endB; i++) push("+", b[i] as string, lastB(i));
  for (let i = endA + 1; i <= toA; i++) push(" ", a[i] as string, lastA(i));
  return `${lines.join("\n")}\n`;
}

interface Backup {
  /** Absolute path. */
  path: string;
  original: Buffer;
  /** sha256 of what we wrote last, to know whether someone changed the file after us. */
  written: string;
}

const sha = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

export interface WorkspaceOptions {
  root: string;
  /** Where backups and the manifest live (e.g. ".remedia11y"). */
  stateDir: string;
  allowDirty?: boolean;
}

export class Workspace {
  readonly root: string;
  readonly #dir: string;
  readonly #allowDirty: boolean;
  readonly #backups = new Map<string, Backup>();
  readonly #onExit = () => this.restoreAll();
  readonly #onSignal = (signal: NodeJS.Signals) => {
    this.restoreAll();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };

  constructor(options: WorkspaceOptions) {
    this.root = realpathSync(resolve(options.root));
    // One backup folder per project: a run on another project never touches this one's backups.
    this.#dir = resolve(options.stateDir, "backup", sha(this.root).slice(0, 16));
    this.#allowDirty = options.allowDirty ?? false;
    process.on("exit", this.#onExit);
    process.on("SIGINT", this.#onSignal);
    process.on("SIGTERM", this.#onSignal);
  }

  /** Stop watching for exit (after restoreAll or when the caller keeps the edits). */
  close(): void {
    process.off("exit", this.#onExit);
    process.off("SIGINT", this.#onSignal);
    process.off("SIGTERM", this.#onSignal);
  }

  /** Absolute path of a project file, refusing anything outside the root. */
  path(file: string): string {
    const path = resolve(this.root, file);
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!real.startsWith(this.root + sep)) throw new EditError(`${file} is outside the project`);
    return real;
  }

  read(file: string): string {
    const path = this.path(file);
    return this.#backups.get(path)?.original.toString("utf8") ?? readFileSync(path, "utf8");
  }

  /**
   * Apply edits to one file (all edits must name it); returns the before and after text.
   * `expected`: the text the edits were computed from. If the file holds anything else now (the
   * developer saved it meanwhile, or an earlier edit is still in it), the offsets would land in
   * the wrong place, so nothing is written.
   */
  edit(
    file: string,
    edits: readonly TextEdit[],
    expected?: string,
  ): { before: string; after: string } {
    const path = this.path(file);
    const current = readFileSync(path);
    const text = current.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(current)) {
      throw new EditError(`${file} is not plain UTF-8 text`);
    }
    if (expected !== undefined && text !== expected) {
      throw new EditError(`${file} changed while remedia11y was working on it`);
    }
    const previous = this.#backups.get(path);
    if (previous !== undefined && sha(current) !== previous.written) {
      throw new EditError(`${file} was changed by someone else during the run`);
    }
    if (!this.#backups.has(path)) {
      if (!this.#allowDirty && this.#dirty(path)) {
        throw new EditError(`${file} has uncommitted changes (commit them, or use --allow-dirty)`);
      }
      this.#backups.set(path, { path, original: current, written: "" });
    }
    const after = applyEdits(text, edits);
    const backup = this.#backups.get(path) as Backup;
    backup.written = sha(after);
    this.#saveManifest();
    writeFileSync(path, after);
    return { before: text, after };
  }

  /**
   * Put one file back exactly as it was before the first edit, if it still holds what we wrote.
   * If someone saved it since, their version stays and the backup is kept (recover() reports it).
   */
  restore(file: string): void {
    const path = this.path(file);
    const backup = this.#backups.get(path);
    if (backup === undefined) return;
    this.#restoreOne(backup);
    this.#saveManifest();
  }

  /** Put every edited file back. Safe to call more than once (also runs on exit). */
  restoreAll(): void {
    for (const backup of [...this.#backups.values()]) this.#restoreOne(backup);
    this.#saveManifest();
  }

  /** Files left as the developer saved them during the run (their backups are kept). */
  get untouched(): string[] {
    return [...this.#kept].map((p) => relative(this.root, p).split(sep).join("/"));
  }

  readonly #kept = new Set<string>();

  #restoreOne(backup: Backup): void {
    const now = existsSync(backup.path) ? sha(readFileSync(backup.path)) : "";
    if (now === backup.written) {
      writeFileSync(backup.path, backup.original);
      this.#backups.delete(backup.path);
    } else {
      // Not ours any more: never overwrite someone's save. Keep the backup for them.
      this.#kept.add(backup.path);
      this.#backups.delete(backup.path);
      this.#keepForLater(backup);
    }
  }

  /** Backups recover() could not restore, kept in the manifest until a person deals with them. */
  readonly #leftover: { path: string; backup: string; written: string }[] = [];

  #keepForLater(backup: Backup): void {
    mkdirSync(this.#dir, { recursive: true });
    const copy = join(this.#dir, sha(backup.path));
    if (!existsSync(copy)) writeFileSync(copy, backup.original);
    this.#leftover.push({ path: backup.path, backup: copy, written: backup.written });
  }

  /** Keep every edit as it is now (`--apply`): forget the backups. */
  keepAll(): void {
    this.#backups.clear();
    this.#saveManifest();
  }

  /**
   * After a crash: restore files a previous run left edited, if they still hold exactly what
   * that run wrote. Returns the project-relative paths restored and those left alone.
   */
  recover(): { restored: string[]; changedSince: string[] } {
    const manifest = join(this.#dir, "manifest.json");
    const out = { restored: [] as string[], changedSince: [] as string[] };
    if (!existsSync(manifest)) return out;
    const entries = JSON.parse(readFileSync(manifest, "utf8")) as {
      path: string;
      backup: string;
      written: string;
    }[];
    for (const entry of entries) {
      // The manifest is a file in the working folder: a repository could plant one. Trust an
      // entry only if its file is inside the project and its backup is exactly the copy this
      // class would have written for that path.
      let path: string;
      try {
        path = this.path(relative(this.root, String(entry.path)));
      } catch {
        continue;
      }
      if (path !== entry.path || entry.backup !== join(this.#dir, sha(path))) continue;
      const rel = relative(this.root, path).split(sep).join("/");
      if (existsSync(path) && sha(readFileSync(path)) === entry.written) {
        writeFileSync(path, readFileSync(entry.backup));
        out.restored.push(rel);
      } else {
        // Someone changed it since: leave their file, keep our copy of the original.
        out.changedSince.push(rel);
        this.#leftover.push({ path, backup: entry.backup, written: entry.written });
      }
    }
    this.#saveManifest();
    return out;
  }

  #saveManifest(): void {
    if (this.#backups.size === 0 && this.#leftover.length === 0) {
      rmSync(this.#dir, { recursive: true, force: true });
      return;
    }
    mkdirSync(this.#dir, { recursive: true });
    const live = [...this.#backups.values()].map((b) => {
      const copy = join(this.#dir, sha(b.path));
      if (!existsSync(copy)) writeFileSync(copy, b.original);
      return { path: b.path, backup: copy, written: b.written };
    });
    const entries = [...live, ...this.#leftover.filter((l) => !this.#backups.has(l.path))];
    writeFileSync(join(this.#dir, "manifest.json"), JSON.stringify(entries, null, 2));
  }

  #dirty(path: string): boolean {
    try {
      const out = execFileSync("git", ["status", "--porcelain", "--", path], {
        cwd: dirname(path),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      return out.trim() !== "";
    } catch {
      return false; // not a git repository: nothing to protect beyond the backups
    }
  }
}
