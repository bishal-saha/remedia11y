/**
 * The issue register: a SQLite file that remembers every issue across scans, so a team can see
 * what is new, what is still open and what has gone. Built on node:sqlite (no native module).
 *
 * Lifecycle: new → open; not found again → gone; found again after gone → reopened.
 * An issue is only marked gone when every page + state where it has been seen since it became
 * active (first seen, or reopened) was scanned again successfully in this scan, and it was not
 * found. A failed page, a hit limit, an unopened state or a smaller crawl, in this scan or any
 * earlier one, can therefore never make an issue look fixed.
 *
 * Identity: an issue is found again by its fingerprint. Since phase 3 the fingerprint includes the
 * source line to fix, and lines move when someone edits the file above them. So when the exact
 * fingerprint is new, the register looks for an issue with the same loose fingerprint (no line)
 * that nothing else in this scan claimed, prefers the nearest line in the same file, and carries
 * its identity over instead of reporting "gone" plus "new".
 */
import { DatabaseSync } from "node:sqlite";
import { clauseFor, type StandardId } from "./compliance/standards.ts";
import type { ScanCoverage, ScanResult } from "./crawl/crawler.ts";
import { fixLocation, type Issue } from "./group.ts";
import { formatLocation, type Impact, type SourceMapping, type WcagInfo } from "./model.ts";

export type IssueStatus = "open" | "gone" | "reopened";

export interface IssueRow {
  fingerprint: string;
  site: string;
  ruleId: string;
  impact: Impact | null;
  wcag: WcagInfo;
  help: string;
  helpUrl: string;
  status: IssueStatus;
  firstSeenScan: number;
  lastSeenScan: number;
  /** Occurrences and distinct pages in the scan where the issue was last seen. */
  occurrences: number;
  pages: number;
  examplePage: string;
  exampleTarget: string;
  /** Where to fix it, as last mapped (null when never mapped). */
  source: SourceMapping | null;
  /** The pull request remedia11y opened for it, if any. */
  prUrl: string | null;
}

export interface ScanSummary {
  scanId: number;
  newIssues: number;
  reopened: number;
  stillOpen: number;
  gone: number;
}

const SCHEMA_VERSION = 4;

const SCHEMA = `
CREATE TABLE scans (
  id INTEGER PRIMARY KEY,
  site TEXT NOT NULL,
  start_url TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  complete INTEGER NOT NULL,
  pages INTEGER NOT NULL,
  findings INTEGER NOT NULL,
  -- what ran (rules, checks, axe version, needs-review counts) as JSON; NULL before schema 4
  coverage TEXT
);
CREATE TABLE scanned_states (
  scan_id INTEGER NOT NULL REFERENCES scans(id),
  page_url TEXT NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY (scan_id, page_url, state)
);
CREATE TABLE issues (
  id INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  site TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  impact TEXT,
  wcag TEXT NOT NULL,
  help TEXT NOT NULL,
  help_url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'gone', 'reopened')),
  first_seen_scan INTEGER NOT NULL REFERENCES scans(id),
  last_seen_scan INTEGER NOT NULL REFERENCES scans(id),
  -- scan where the issue was first seen or last reopened; locations count from here
  active_since_scan INTEGER NOT NULL REFERENCES scans(id),
  loose_fingerprint TEXT NOT NULL,
  source TEXT,
  -- the pull request remedia11y opened for it (remedia11y pr --push)
  pr_url TEXT,
  UNIQUE (site, fingerprint)
);
CREATE INDEX issues_by_loose ON issues (site, loose_fingerprint);
CREATE TABLE occurrences (
  id INTEGER PRIMARY KEY,
  scan_id INTEGER NOT NULL REFERENCES scans(id),
  issue_id INTEGER NOT NULL REFERENCES issues(id),
  page_url TEXT NOT NULL,
  state TEXT NOT NULL,
  target TEXT NOT NULL,
  ancestry TEXT NOT NULL,
  html TEXT NOT NULL,
  summary TEXT NOT NULL,
  source TEXT
);
CREATE INDEX occurrences_by_issue ON occurrences (issue_id, scan_id);
`;

export class Register {
  readonly #db: DatabaseSync;

  /** path ":memory:" gives a throwaway register (tests). */
  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    // Two scans writing at once: wait up to 5 s for the other instead of failing at once.
    this.#db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON");
    this.#migrate();
  }

  close(): void {
    this.#db.close();
  }

  #migrate(): void {
    const { user_version: version } = this.#db.prepare("PRAGMA user_version").get() as {
      user_version: number;
    };
    if (version === SCHEMA_VERSION) return;
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `register schema version ${version} is newer than this remedia11y (${SCHEMA_VERSION})`,
      );
    }
    if (version === 0) {
      this.#db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT;`);
      return;
    }
    // One step per version, all in one transaction.
    this.#db.exec("BEGIN");
    try {
      if (version < 2) {
        // 1 → 2 (phase 3): source locations. Phase 1 fingerprints are exactly the new loose ones.
        this.#db.exec(`
          ALTER TABLE issues ADD COLUMN loose_fingerprint TEXT NOT NULL DEFAULT '';
          UPDATE issues SET loose_fingerprint = fingerprint;
          ALTER TABLE issues ADD COLUMN source TEXT;
          ALTER TABLE occurrences ADD COLUMN source TEXT;
          CREATE INDEX issues_by_loose ON issues (site, loose_fingerprint);`);
      }
      if (version < 3) {
        // 2 → 3 (phase 6): the pull request opened for an issue.
        this.#db.exec("ALTER TABLE issues ADD COLUMN pr_url TEXT;");
      }
      if (version < 4) {
        // 3 → 4 (phase 7): what each scan really ran. Older scans keep NULL: "not recorded".
        this.#db.exec("ALTER TABLE scans ADD COLUMN coverage TEXT;");
      }
      this.#db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Remember the pull request opened for an issue (every site's issue with this fingerprint).
   * Returns how many issues were updated: 0 when the fix came from a scan that was not stored.
   */
  setPrUrl(fingerprint: string, url: string): number {
    const result = this.#db
      .prepare("UPDATE issues SET pr_url = ? WHERE fingerprint = ?")
      .run(url, fingerprint);
    return Number(result.changes);
  }

  /** Store one scan and its grouped issues, and move every issue through the lifecycle. */
  recordScan(result: ScanResult, issues: readonly Issue[]): ScanSummary {
    const db = this.#db;
    const site = new URL(result.startUrl).origin;
    db.exec("BEGIN");
    try {
      const scan = db
        .prepare(
          `INSERT INTO scans (site, start_url, started_at, finished_at, complete, pages, findings,
                              coverage)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          site,
          result.startUrl,
          result.startedAt,
          result.finishedAt,
          result.complete ? 1 : 0,
          result.pages.length,
          result.findings.length,
          result.coverage === undefined ? null : JSON.stringify(result.coverage),
        );
      const scanId = Number(scan.lastInsertRowid);

      const addState = db.prepare("INSERT OR IGNORE INTO scanned_states VALUES (?, ?, ?)");
      for (const page of result.pages) {
        if (page.status !== "scanned") continue;
        for (const state of page.states) addState.run(scanId, page.url, state);
      }

      const summary: ScanSummary = { scanId, newIssues: 0, reopened: 0, stillOpen: 0, gone: 0 };
      const find = db.prepare("SELECT id, status FROM issues WHERE site = ? AND fingerprint = ?");
      const findLoose = db.prepare(
        "SELECT id, status, fingerprint, source FROM issues WHERE site = ? AND loose_fingerprint = ?",
      );
      const insert = db.prepare(
        `INSERT INTO issues (fingerprint, site, rule_id, impact, wcag, help, help_url, status,
                             first_seen_scan, last_seen_scan, active_since_scan, loose_fingerprint,
                             source)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
      );
      const update = db.prepare(
        `UPDATE issues SET status = ?, impact = ?, last_seen_scan = ?,
                active_since_scan = CASE WHEN ? THEN ? ELSE active_since_scan END,
                fingerprint = ?, source = ?
         WHERE id = ?`,
      );
      const addOccurrence = db.prepare(
        `INSERT INTO occurrences (scan_id, issue_id, page_url, state, target, ancestry, html, summary,
                                  source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      // Issues this scan already matched, and fingerprints present in this scan: neither may be
      // taken over by a loose match.
      const claimed = new Set<number>();
      const present = new Set(issues.map((i) => i.fingerprint));
      const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));

      for (const issue of issues) {
        let existing = find.get(site, issue.fingerprint) as
          | { id: number; status: IssueStatus }
          | undefined;
        if (existing === undefined) {
          const candidates = (
            findLoose.all(site, issue.looseFingerprint) as {
              id: number;
              status: IssueStatus;
              fingerprint: string;
              source: string | null;
            }[]
          ).filter((c) => !claimed.has(c.id) && !present.has(c.fingerprint));
          existing = nearest(issue, candidates);
        }
        let issueId: number;
        if (existing === undefined) {
          const row = insert.run(
            issue.fingerprint,
            site,
            issue.ruleId,
            issue.impact,
            JSON.stringify(issue.wcag),
            issue.help,
            issue.helpUrl,
            scanId,
            scanId,
            scanId,
            issue.looseFingerprint,
            json(issue.source),
          );
          issueId = Number(row.lastInsertRowid);
          summary.newIssues++;
        } else {
          issueId = existing.id;
          const wasGone = existing.status === "gone";
          const status: IssueStatus = wasGone ? "reopened" : existing.status;
          if (wasGone) summary.reopened++;
          else summary.stillOpen++;
          update.run(
            status,
            issue.impact,
            scanId,
            wasGone ? 1 : 0,
            scanId,
            issue.fingerprint,
            json(issue.source),
            issueId,
          );
        }
        claimed.add(issueId);
        for (const o of issue.occurrences) {
          addOccurrence.run(
            scanId,
            issueId,
            o.pageUrl,
            o.state,
            JSON.stringify(o.target),
            JSON.stringify(o.ancestry),
            o.html,
            o.summary,
            json(o.source),
          );
        }
      }

      // Not seen in this scan, and every place it has been seen since it became active was
      // re-scanned in this scan: it has gone.
      const gone = db
        .prepare(
          `UPDATE issues SET status = 'gone'
           WHERE site = ? AND status != 'gone' AND last_seen_scan != ?
             AND NOT EXISTS (
               SELECT 1 FROM occurrences o
               WHERE o.issue_id = issues.id AND o.scan_id >= issues.active_since_scan
                 AND NOT EXISTS (
                   SELECT 1 FROM scanned_states s
                   WHERE s.scan_id = ? AND s.page_url = o.page_url AND s.state = o.state))`,
        )
        .run(site, scanId, scanId);
      summary.gone = Number(gone.changes);

      db.exec("COMMIT");
      return summary;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Every site in the register with its latest scan, newest first. */
  sites(): { site: string; scanId: number; finishedAt: string }[] {
    return (
      this.#db
        .prepare(
          `SELECT site, MAX(id) AS scan_id, finished_at FROM scans GROUP BY site
           ORDER BY scan_id DESC`,
        )
        .all() as Record<string, unknown>[]
    ).map((r) => ({
      site: String(r.site),
      scanId: Number(r.scan_id),
      finishedAt: String(r.finished_at),
    }));
  }

  /** A scan's facts and the pages and states it covered. */
  scanScope(scanId: number): {
    site: string;
    startedAt: string;
    finishedAt: string;
    complete: boolean;
    pages: { url: string; states: string[] }[];
    /** What the scan really ran; null for scans recorded before schema 4. */
    coverage: ScanCoverage | null;
  } | null {
    const scan = this.#db.prepare("SELECT * FROM scans WHERE id = ?").get(scanId) as
      | Record<string, unknown>
      | undefined;
    if (scan === undefined) return null;
    const states = this.#db
      .prepare(
        "SELECT page_url, state FROM scanned_states WHERE scan_id = ? ORDER BY page_url, state",
      )
      .all(scanId) as { page_url: string; state: string }[];
    const pages = new Map<string, string[]>();
    for (const row of states)
      pages.set(row.page_url, [...(pages.get(row.page_url) ?? []), row.state]);
    return {
      coverage: scan.coverage == null ? null : (JSON.parse(String(scan.coverage)) as ScanCoverage),
      site: String(scan.site),
      startedAt: String(scan.started_at),
      finishedAt: String(scan.finished_at),
      complete: Number(scan.complete) === 1,
      pages: [...pages].map(([url, list]) => ({
        url,
        // "default" first, as scans list them.
        states: list.sort((a, b) =>
          a === "default" ? -1 : b === "default" ? 1 : a.localeCompare(b),
        ),
      })),
    };
  }

  /** When each scan started, for "first seen" dates. */
  scanDates(): Map<number, string> {
    const rows = this.#db.prepare("SELECT id, started_at FROM scans").all() as {
      id: number;
      started_at: string;
    }[];
    return new Map(rows.map((r) => [Number(r.id), String(r.started_at)]));
  }

  listIssues(filter: { status?: IssueStatus; site?: string } = {}): IssueRow[] {
    const rows = this.#db
      .prepare(
        `SELECT i.*, COUNT(o.id) AS occurrences, COUNT(DISTINCT o.page_url) AS pages,
                ex.page_url AS example_page, ex.target AS example_target
         FROM issues i
         JOIN occurrences o ON o.issue_id = i.id AND o.scan_id = i.last_seen_scan
         -- one real occurrence as the example, so page and target always belong together
         JOIN occurrences ex ON ex.id = (SELECT MIN(id) FROM occurrences
                                         WHERE issue_id = i.id AND scan_id = i.last_seen_scan)
         WHERE (?1 IS NULL OR i.status = ?1) AND (?2 IS NULL OR i.site = ?2)
         GROUP BY i.id
         ORDER BY CASE i.impact WHEN 'critical' THEN 4 WHEN 'serious' THEN 3
                  WHEN 'moderate' THEN 2 WHEN 'minor' THEN 1 ELSE 0 END DESC,
                  occurrences DESC, i.rule_id, i.fingerprint`,
      )
      .all(filter.status ?? null, filter.site ?? null) as Record<string, unknown>[];
    return rows.map((r) => ({
      fingerprint: String(r.fingerprint),
      site: String(r.site),
      ruleId: String(r.rule_id),
      impact: (r.impact ?? null) as Impact | null,
      wcag: JSON.parse(String(r.wcag)) as WcagInfo,
      help: String(r.help),
      helpUrl: String(r.help_url),
      status: r.status as IssueStatus,
      firstSeenScan: Number(r.first_seen_scan),
      lastSeenScan: Number(r.last_seen_scan),
      occurrences: Number(r.occurrences),
      pages: Number(r.pages),
      examplePage: String(r.example_page),
      exampleTarget: (JSON.parse(String(r.example_target)) as string[]).join(" "),
      source: r.source === null ? null : (JSON.parse(String(r.source)) as SourceMapping),
      prUrl: r.pr_url === null || r.pr_url === undefined ? null : String(r.pr_url),
    }));
  }

  /** The issue register as CSV, for spreadsheets and compliance teams. */
  exportCsv(filter: { status?: IssueStatus; site?: string } = {}): string {
    const header = [
      "fingerprint",
      "status",
      "rule",
      "impact",
      "wcag_criteria",
      "wcag_level",
      "en_301_549_v4",
      "en_301_549_v3",
      "pages",
      "occurrences",
      "example_page",
      "example_target",
      "first_seen_scan",
      "last_seen_scan",
      "help_url",
      "source",
      "source_confidence",
      "source_method",
      "call_sites",
      "pr_url",
    ];
    const lines = this.listIssues(filter).map((i) =>
      [
        i.fingerprint,
        i.status,
        i.ruleId,
        i.impact ?? "",
        i.wcag.criteria.join(" "),
        i.wcag.level ?? (i.wcag.bestPractice ? "best-practice" : ""),
        // From remedia11y's checked mapping, per edition (not axe's EN tags, which name no edition).
        enClauses(i.wcag, "en301549-v4"),
        enClauses(i.wcag, "en301549-v3"),
        i.pages,
        i.occurrences,
        i.examplePage,
        i.exampleTarget,
        i.firstSeenScan,
        i.lastSeenScan,
        i.helpUrl,
        i.source?.host ? formatLocation(i.source.host) : "",
        i.source?.confidence ?? "",
        i.source?.method ?? "",
        (i.source?.owners ?? []).map((o) => `${o.component}@${formatLocation(o.at)}`).join(" "),
        i.prUrl ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
    return `${[header.join(","), ...lines].join("\n")}\n`;
  }
}

/**
 * Of the issues with the same loose fingerprint, the one this issue most likely is: same fix file,
 * nearest line. One without a known location (recorded before phase 3, or never mapped) matches
 * anything. When both have locations in different files they are different issues: matching
 * them would hide a fix and a new bug at once.
 */
function nearest<T extends { source: string | null }>(
  issue: Issue,
  candidates: T[],
): T | undefined {
  const here = fixLocation(issue.source);
  let best: T | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const there =
      candidate.source === null ? null : fixLocation(JSON.parse(candidate.source) as SourceMapping);
    let distance: number;
    if (here === null || there === null) distance = 1e6;
    else if (here.file !== there.file) continue;
    else distance = Math.abs(here.line - there.line);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function enClauses(wcag: WcagInfo, id: StandardId): string {
  if (wcag.bestPractice) return "";
  return wcag.criteria
    .map((c) => clauseFor(c, id))
    .filter((c): c is string => c !== null)
    .join(" ");
}

/** Quote a CSV cell when needed, and defuse spreadsheet formulas (=, +, -, @ at the start). */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
