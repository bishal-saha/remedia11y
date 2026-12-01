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

/** A unified diff with one hunk around the changed lines (3 lines of context). */
export function unifiedDiff(file: string, before: string, after: string): string {
  if (before === after) return "";
  const a = before.split("\n");
  const b = after.split("\n");
  let first = 0;
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= first && endB >= first && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const from = Math.max(0, first - 3);
  const toA = Math.min(a.length - 1, endA + 3);
  const toB = Math.min(b.length - 1, endB + 3);
  const lines = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -${from + 1},${toA - from + 1} +${from + 1},${toB - from + 1} @@`,
  ];
  for (let i = from; i < first; i++) lines.push(` ${a[i]}`);
  for (let i = first; i <= endA; i++) lines.push(`-${a[i]}`);
  for (let i = first; i <= endB; i++) lines.push(`+${b[i]}`);
  for (let i = endA + 1; i <= toA; i++) lines.push(` ${a[i]}`);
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
    this.#dir = resolve(options.stateDir, "backup");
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

  /** Apply edits to one file (all edits must name it); returns the before and after text. */
  edit(file: string, edits: readonly TextEdit[]): { before: string; after: string } {
    const path = this.path(file);
    const current = readFileSync(path);
    const text = current.toString("utf8");
    if (!Buffer.from(text, "utf8").equals(current)) {
      throw new EditError(`${file} is not plain UTF-8 text`);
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

  /** Put one file back exactly as it was before the first edit. */
  restore(file: string): void {
    const path = this.path(file);
    const backup = this.#backups.get(path);
    if (backup === undefined) return;
    writeFileSync(path, backup.original);
    this.#backups.delete(path);
    this.#saveManifest();
  }

  /** Put every edited file back. Safe to call more than once (also runs on exit). */
  restoreAll(): void {
    for (const backup of this.#backups.values()) writeFileSync(backup.path, backup.original);
    this.#backups.clear();
    this.#saveManifest();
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
        out.changedSince.push(rel);
      }
    }
    rmSync(this.#dir, { recursive: true, force: true });
    return out;
  }

  #saveManifest(): void {
    if (this.#backups.size === 0) {
      rmSync(this.#dir, { recursive: true, force: true });
      return;
    }
    mkdirSync(this.#dir, { recursive: true });
    const entries = [...this.#backups.values()].map((b) => {
      const copy = join(this.#dir, sha(b.path));
      if (!existsSync(copy)) writeFileSync(copy, b.original);
      return { path: b.path, backup: copy, written: b.written };
    });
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
