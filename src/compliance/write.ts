/**
 * `remedia11y report`: write the issue register report and the conformance skeletons for one
 * site, in the formats asked for, into one folder. Only files with these names are written; the
 * folder is never emptied.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChecksConfig } from "../config.ts";
import type { Register } from "../register.ts";
import { conformance } from "./conformance.ts";
import { axeRules, coverage, customRules } from "./coverage.ts";
import { reportData } from "./data.ts";
import { conformanceHtml, indexHtml, registerHtml } from "./render-html.ts";
import {
  conformanceJson,
  registerJson,
  renderConformanceMd,
  renderRegisterMd,
} from "./render-md.ts";
import { STANDARDS, type StandardId } from "./standards.ts";

export type Format = "md" | "html" | "json";
export const FORMATS: readonly Format[] = ["md", "html", "json"];
export const ALL_STANDARDS: readonly StandardId[] = ["wcag22", "en301549-v4", "en301549-v3"];

export interface ReportOptions {
  outDir: string;
  site?: string;
  standards?: readonly StandardId[];
  formats?: readonly Format[];
  checks?: Partial<ChecksConfig>;
}

export interface WrittenReport {
  site: string;
  files: string[];
  complete: boolean;
  /** Per standard: how many criteria fail / were tested without failures / were not tested. */
  summary: { standard: StandardId; fails: number; noFailures: number; notTested: number }[];
  openIssues: number;
}

export function writeReports(register: Register, options: ReportOptions): WrittenReport {
  const data = reportData(register, options.site);
  const formats = options.formats ?? FORMATS;
  const standards = options.standards ?? ALL_STANDARDS;
  const tested = coverage([...axeRules(), ...customRules(options.checks)]);
  mkdirSync(options.outDir, { recursive: true });
  const files: string[] = [];
  const write = (name: string, content: string) => {
    writeFileSync(join(options.outDir, name), content);
    files.push(name);
  };
  const documents: { file: string; title: string }[] = [];

  if (formats.includes("md")) write("register.md", renderRegisterMd(data));
  if (formats.includes("html")) {
    write("register.html", registerHtml(data));
    documents.push({ file: "register.html", title: "Issue register" });
  }
  if (formats.includes("json")) write("register.json", registerJson(data));

  const summary: WrittenReport["summary"] = [];
  for (const id of standards) {
    const report = conformance(id, data.issues, tested, data.scope);
    const name = `conformance-${id}`;
    if (formats.includes("md")) write(`${name}.md`, renderConformanceMd(report));
    if (formats.includes("html")) {
      write(`${name}.html`, conformanceHtml(report));
      documents.push({
        file: `${name}.html`,
        title: `Conformance report skeleton: ${STANDARDS[id].name}`,
      });
    }
    if (formats.includes("json")) write(`${name}.json`, conformanceJson(report));
    summary.push({
      standard: id,
      fails: report.counts.fails,
      noFailures: report.counts["no-failures-found"],
      notTested: report.counts["not-tested"],
    });
  }
  if (formats.includes("html")) write("index.html", indexHtml(data.scope, documents));
  return {
    site: data.scope.site,
    files,
    complete: data.scope.complete,
    summary,
    openIssues: data.issues.length,
  };
}
