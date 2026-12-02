# False-fix rubric

remedia11y keeps a fix only when the browser proves it, in the issue's own page states and the
default state of every scanned page: the issue is gone, no other check reports anything new, the
accessibility tree changes only for the fixed element, and nothing moves on screen outside it.
The benchmark is a dry run, so each fix is verified on its own; `fix --apply` also checks them all
together. That proof cannot tell whether the fix is
**right**. This rubric is how a person decides, so the false-fix rate can be published honestly.

## How to grade

`node tools/benchmark.ts` writes `benchmarks/out/<app>/grading.csv`, one row per verified fix,
next to the evidence bundles (`state/fixes/NN-<rule>/`: the patch, before/after pictures, what
was verified, the pull request text). For each row, read the bundle and fill in `grade` with one
of three words, and a `note` when the grade is not `correct`:

| Grade | Means | Examples |
|---|---|---|
| `correct` | You would merge it as it is. | `lang="en"` on a page in English; a colour darkened just enough, from the same hue; `:focus-visible` instead of `:focus` |
| `acceptable` | It works and harms nothing, but you would write it differently. | a contrast fix that should have changed the design token, not the rule; a `div` made keyboard-reachable where a real `<button>` would be better |
| `false-fix` | It passes every check but is wrong. | alt text that describes the wrong thing or invents meaning; a label that names the wrong field; a colour that breaks the brand palette or another state (hover, dark mode); a fix on the wrong element; behaviour the scan could not see that now breaks (a click handler, a form submit) |

Rules:

- Grade the fix, not the issue: an issue that should not have been flagged and was "fixed"
  anyway is a false fix only if the edit makes something worse; otherwise `acceptable`, with a note.
- Drafted words (alt text, names, labels) are `correct` only when they are true for this page and
  useful to someone who cannot see it. Generic but true words ("Product photo") are `acceptable`.
- When in doubt between two grades, pick the worse one and write why.
- Grade without looking at other graders' sheets. Two graders who disagree: record both, publish
  the worse.

## Computing the rate

```bash
node tools/benchmark.ts grade benchmarks/out/kestrel/grading.csv benchmarks/out/next-shop/grading.csv
```

The command refuses a sheet with ungraded rows or other words. The **false-fix rate** is false
fixes divided by all graded verified fixes; the table also shows the correct and acceptable
shares. Publish it with the benchmark table, the date, the version, and who graded.
