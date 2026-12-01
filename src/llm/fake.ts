/** A drafter that answers from a table: for tests and demos, no network, no cost. */
import type { Draft, DraftRequest, DraftResult, TextDrafter } from "./drafter.ts";

export class FakeDrafter implements TextDrafter {
  readonly model = "fake";
  readonly requests: DraftRequest[] = [];
  readonly #answer: (request: DraftRequest) => Draft | string | null;

  /** answer: a Draft, a plain string (used as the text), or null (no draft). */
  constructor(answer: (request: DraftRequest) => Draft | string | null) {
    this.#answer = answer;
  }

  async draft(request: DraftRequest): Promise<DraftResult> {
    this.requests.push(request);
    const answer = this.#answer(request);
    const spend = { costUsd: 0, inputTokens: 0, outputTokens: 0 };
    if (answer === null) return { failed: "the fake drafter has no answer for this", ...spend };
    const draft =
      typeof answer === "string" ? { text: answer, decorative: false, reason: "test" } : answer;
    return { draft, ...spend };
  }
}
