/**
 * Map findings to source, trying each method in order of certainty. Runs inside a page state,
 * while the elements still exist.
 */
import type { Page } from "playwright";
import type { Finding } from "../model.ts";
import { mapByAttribute } from "./map.ts";

export async function mapSources(page: Page, findings: readonly Finding[]): Promise<Finding[]> {
  if (findings.length === 0) return [];
  return mapByAttribute(page, findings);
}
