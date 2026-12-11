# remedia11y

Finds accessibility (WCAG 2.2) issues in a running web app, traces each one to the source code that
produced it, proposes a verified fix and opens a pull request. No overlays, no compliance claims.

**Status:** 0.1.0, not yet on npm. What works today: scanning, interactive states, axe plus five checks
of remedia11y's own, the issue register, mapping every finding to the source line that renders
it, **verified fixes** for the mechanical rules, **drafted words** checked the same way, **one pull
request per verified fix** with its evidence, and a **CI check** against a committed baseline (also
as a GitHub Action), and **compliance outputs**: an issue register report and conformance report
skeletons for WCAG 2.2 and EN 301 549. Benchmark results are not published yet (see below).

## What it does

- **Crawls one site** from a start URL, following same-origin links only, one page at a time.
- **Opens interactive states**: menus, disclosures (`<details>`) and dialog triggers are clicked
  automatically, each from a fresh page load, so problems that only exist while something is open
  are found. Scripted **journeys** (fill, click, press, wait) cover the rest, such as a form
  submitted with errors.
- **Checks every page and state with axe-core 4.14** for WCAG 2.0, 2.1 and 2.2 at levels A and
  AA, including WCAG 2.2 target size (2.5.8), which axe ships switched off.
- **Runs five checks axe cannot**, because they need a keyboard, a screenshot or another window
  size. They run in every page state, after axe, and report like any other rule (ids `r11y-*`):

  | Rule | WCAG | How |
  |---|---|---|
  | `r11y-keyboard` | 2.1.1 A | Tabs through the page; reports things with a button-like role, an `onclick` or a pointer cursor plus a click handler that Tab never reaches. Elements with `tabindex="-1"` are left alone (roving focus in tabs, menus, grids). |
  | `r11y-no-keyboard-trap` | 2.1.2 A | Focus that goes round a loop without reaching the end of the page, and that Shift+Tab and Escape cannot get out of. A modal that closes on Escape passes. |
  | `r11y-focus-visible` | 2.4.7 AA | At every Tab stop: screenshot, blur, screenshot. Nothing visibly changed (or the element is off-screen) = no visible focus. |
  | `r11y-focus-not-obscured` | 2.4.11 AA | At every Tab stop: nine points over the element; if something else (sticky header, cookie banner) is on top at all nine, it is completely hidden. Partly hidden passes (that is 2.4.12, AAA). |
  | `r11y-reflow` | 1.4.10 AA | Each page again in a 320×256 window (state `viewport: 320px`); if it scrolls sideways, the outermost elements sticking out. Tables, code, maps, video, fixed-position content and anything inside its own scroll box are exempt. |

  Switch any of them off in the config: `"checks": { "reflow": false }`. `maxTabStops`
  (default 200) bounds the keyboard walk. These checks press Tab, Shift+Tab and Escape, never
  click, and never write to the page. They can miss problems (a focus ring is judged present if
  anything on screen changes, so a page with a running animation passes), and they cannot judge
  focus order or what happens inside iframes. Click handlers that a framework attaches at the
  root (React does) are invisible to the 2.1.1 check, so there it relies on `role` and `onclick`.
  A walk that hits `maxTabStops` or its time limit is reported and makes the scan incomplete.
- **Groups** the same root cause across pages into one issue (the same broken footer link on
  every page is one thing to fix). Grouping uses the element's structural path and markup, so
  identical sibling elements (cards in a grid) are one issue: usually right, because one template
  makes them all. Phase 3 adds the source file and line, which will split the rare case of
  hand-written look-alikes.
- **Keeps an issue register** (SQLite) across scans: new, still open, gone, reopened. An issue is
  only marked gone when every page and state where it was last seen was scanned again.
- Prints a summary, writes JSON (`--json`) and exports the register as CSV.

## Where to fix it: source mapping

Every finding can carry the place in your code that rendered the failing element, with how sure
remedia11y is:

| Confidence | Meaning | Fixed automatically (phase 4) |
|---|---|---|
| `exact` | the JSX or HTML element that rendered it | yes |
| `call-site` | the element is inside a library component; this is where your code uses it | yes |
| `heuristic` | a guess (an enclosing element, or a text search) | never: report only |

It also lists the **call sites** (`used at app/page.tsx:9 (ProductCard)`), because a missing `alt`
on an `<img>` inside a shared component is usually fixed where the component is used.

How, in order:

1. **A dev-only loader** adds `data-r11y-src="file:line:col"` to every HTML element in your JSX.
   Next.js 16 (Turbopack): `export default withRemedia11y(config)` from `remedia11y/next`. Vite:
   `plugins: [remedia11y(), react()]` from `remedia11y/vite`. Only `next dev` / `vite` serve; builds
   are untouched. `remedia11y init` prints the snippet for your project.
2. **React's dev stacks** (with `--source <dir>`): React 19 keeps, in development, the stack where
   each element was created. Source-mapped, it gives the element's line even without the loader,
   and the chain of components that rendered it, Server Components included. This reads React
   internals, tested on React 19.3; if they change, remedia11y falls back without failing.
3. **Static HTML** (`"source": { "static": "." }`): the element's line in the served file.
4. **Search** (with `--source`), when nothing else worked: the one line that best matches the
   element's id, text and classes. Always a guess.

Safety: source maps are fetched only from the scanned site (with a time and size limit); files
are read only inside the `--source` folder; nothing in your project is ever written. With
`--source`, the loader's attribute is also checked against your code (the file must have that
element at that line and column) before it counts as `exact`. Next's and Vite's own dev overlays
are never scanned.

Measured on the fixture apps (`npm run test:apps`, hand-labelled answers in
`fixtures/*/expected-locations.json` and `demo/kestrel-shop/expected-locations.json`):

| Setup | Findings | Element location correct (line and column) | Wrong `exact` | Edit location offered |
|---|---|---|---|---|
| Next 16, loader + `--source` | 9 | 7/7 | 0 | 9/9 |
| Next 16, `--source` only (no loader) | 9 | 5/7 | 0 | 7/9 |
| Next 16, loader only | 9 | 7/7 | 0 | 4/9 (no call sites) |
| Vite 8, plugin + `--source` | 4 | 4/4 | 0 | 4/4 |
| Vite 8, `--source` only | 4 | 4/4 | 0 | 4/4 |
| Kestrel demo, static HTML | 29 | 29/29 | 0 | 28/29 |

Without the loader, two images written on one line get the line but not which `<img>`: they are
reported as guesses, never as `exact`. That is why the loader is worth its one line of config.
The one miss is real: a cookie banner covers a focused link, and the fix belongs to the banner, not
the link. These are small fixtures written for the job; numbers on real apps come in phase 8.

Grouping uses the fix location: identical cards from one component are one issue; the same footer
copied into five HTML files is five (five edits). When a line moves because someone edited the
file above it, the register still recognises the issue.

## Verified fixes: `remedia11y fix`

```bash
remedia11y fix --config remedia11y.config.json            # dry run: patches in .remedia11y/fixes/
remedia11y fix --config remedia11y.config.json --apply    # write the verified fixes
```

For each issue it can fix, remedia11y edits your file, reopens the same page state in the
browser (the same menu, journey or 320 px window), and keeps the edit only if **all four** hold:

1. the issue is gone;
2. nothing new appeared, there or on any other scanned page;
3. the accessibility tree changed only where intended;
4. no pixel moved outside what the fix may touch (pixelmatch; a reflow fix may only change the
   320 px layout, the desktop view must stay identical).

Then it puts the file back. A dry run leaves your files exactly as they were and writes each
verified fix as a patch; `--apply` writes them all, after checking them once more together. Files
with uncommitted changes are refused (`--allow-dirty`), backups are restored on Ctrl+C, and a run
that crashed is cleaned up by the next one.

| Rule | Codemod (no LLM) |
|---|---|
| `html-has-lang` | `<html lang="…">`, the language most pages already use (or `--lang`) |
| `r11y-keyboard` | clickable `<div>` → `<button type="button">`; in JSX, if that changes the look: `tabIndex={0}` + Enter/Space |
| `color-contrast` | the CSS text colour, same hue, darkened or lightened just enough |
| `r11y-focus-visible` | `X:focus { outline: none }` → only for mouse focus (`:focus:not(:focus-visible)`) |
| `r11y-reflow` | `max-width` next to a fixed `width` |

CSS fixes find the rule through the browser's DevTools protocol (static files directly; compiled
CSS through its source map, then by its exact selector).

Limits: other pages are re-checked in their default state only (not their menus, journeys or
320 px state), and every fix re-captures every scanned page, so a large site makes `fix` slow
(minutes for the 5-page demo; use `--rule` and `--max-pages`). A file you save in your editor
during a run is never overwritten; its backup is kept and reported by the next run.

Not fixed automatically, on purpose: anything needing **words** (alt text, button and link names,
labels: phase 5 drafts them for review), composite widgets (menus, grids, tabs, drag and drop,
rich text, live regions), and anything not mapped `exact`.

On the Kestrel demo: 27 issues → 5 fixed and verified, 1 rejected (a real `<button>` looks
different and pushes the page; static HTML has no other safe fix), 17 need text, 4 need a person.
On the Next fixture, the clickable `<div>` gets the keyboard fallback, verified through Turbopack's
hot reload.

## Drafted words: `remedia11y fix --llm`

Alt text, button and link names and form labels need **words**, which a codemod cannot know. With
`--llm`, Claude drafts them; remedia11y writes them where the code takes them (on the element, or
as the prop a component forwards, where that component is used) and verifies each one in the
browser like any fix. Every draft is marked **"review the words"**: the browser proves the words
are in the right place, not that they are true.

```bash
export ANTHROPIC_API_KEY=…    # or: ant auth login
remedia11y fix --config remedia11y.config.json --llm                 # dry run: patches
remedia11y fix --config remedia11y.config.json --llm --max-cost 0.50 # cap the spend (US$)
```

- One call per issue to `claude-opus-5-5` (change with `--llm-model`), structured output; the
  budget (default US$1) stops drafting once reached, so a run can exceed it by at most one call.
- Sent: the element's markup (without live `value`s), a screenshot of it, the nearest heading and
  surrounding text, the page title and URL path, and about 12 source lines around the element
  and its call site. Nothing else.
- Refused: generic words ("Image", "icon", "click here"), file names, text that is too long, and
  any quotes, braces, markup, `&`, backslashes, control or invisible characters. A "decorative"
  verdict is never applied automatically; neither is one text for a list that renders different
  items.
- Without `--llm` nothing changes: codemods only, no key, no cost.

## Pull requests: `remedia11y pr`

After a dry-run `remedia11y fix`, every verified fix is an evidence bundle in
`.remedia11y/fixes/NN-<rule>/`: the patch, before/after pictures of the element in the state that
was verified, what the verifier checked, and the pull request text (`body.md`, read it first).

```bash
remedia11y pr                    # dry run: checks each fix applies to the remote's default branch
GITHUB_TOKEN=… remedia11y pr --push   # one branch + pull request per fix
```

- **One PR per fix**, on its own branch `remedia11y/<rule>-<id>`, made from the remote's base
  branch in a temporary git worktree: your checkout, index and branches are never touched.
- Each PR says what was wrong (rule, WCAG criterion, pages, the element), what the edit does,
  **how it was verified**, before/after pictures, and a **checklist of what a person must still
  check** for that kind of fix. Drafted words carry a warning at the top.
- **Reruns update the same PRs.** A PR someone closed is not reopened; a branch someone added
  commits to (a reviewer improving the words) is left alone; pushes use `--force-with-lease` and
  only ever go to `remedia11y/` branches. A fix that no longer applies to the base is reported,
  not forced.
- Pictures are committed to one extra branch, `remedia11y/evidence`, and linked from the PRs
  (`--no-images` skips this). Page content quoted in a PR (markup, selectors, drafted words) is
  escaped: it cannot add links, images, HTML or @-mentions.
- GitHub only for now; the token needs contents and pull-requests write access. It is only ever
  sent to github.com, the Actions server, or a GitHub Enterprise host you name in
  `R11Y_GITHUB_HOST` (never to a host just because a git remote points there). The PR URL is
  recorded in the issue register.
- A PR whose title or text a person edited, or whose branch has a commit remedia11y did not
  push, is left alone on reruns. Close it to have remedia11y start over.

## CI: fail on new issues only

```bash
remedia11y baseline --start "npm run start" http://localhost:3000/   # writes remedia11y.baseline.json: commit it
remedia11y ci --start "npm run start" http://localhost:3000/         # in CI
```

- `ci` fails (exit 1) on **new issues** and on **stale baseline entries**: an issue in the
  baseline that is gone although its page was scanned. Remove those with
  `remedia11y ci --update-baseline` (and commit the file), so a fixed problem cannot come back
  unnoticed. Entries whose pages were not reached this time, whose state failed, or whose rule did
  not run in this scan are "not checked", never stale.
- **Upgrading from an earlier build:** until phase 7, a bug let axe run its best-practice rules
  too (`region`, `landmark-*`, `heading-order`…). They no longer run, so such entries in an older
  baseline show as "not checked"; `ci --update-baseline` keeps them, delete them by hand if you
  like.
- Pages are stored as paths, so the baseline works when CI serves the app on another port.
  Entries match by fingerprint, or by rule and markup in the same file when the line moved.
- `--start` runs the app in its own process group and stops exactly that group afterwards (also
  on Ctrl-C or a cancelled job). The command must run the app in the foreground: something that
  daemonises (`pm2 start`, `docker compose up -d`) leaves the group and is not stopped.
- A scan where some pages or states failed is **incomplete** (exit 2, Action result `incomplete`):
  a pull request that breaks a page must not pass as "no new issues". `--allow-incomplete`
  accepts it.
- The report goes to the log, to the job summary (`$GITHUB_STEP_SUMMARY`) and, with `--comment`,
  to one comment on the pull request that is updated on every push. A fork's read-only token
  cannot comment: that is a warning, the check result stands.

As a GitHub Action (see `examples/workflows/`):

```yaml
permissions:
  contents: read
  pull-requests: write
steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
    with: { persist-credentials: false }
  - run: npm ci && npm run build
  - uses: bishal-saha/remedia11y@v0 # pin to a commit SHA
    with:
      start: npm run start
      url: http://localhost:3000/
```

Inputs: `url`, `start`, `config`, `baseline`, `comment` (default `true`), `working-directory`,
`node-version`. Output `result`: `pass`, `fail`, `incomplete` or `error`. `examples/workflows/accessibility-fix.yml`
runs `fix` and `pr --push` by hand (workflow_dispatch).

## Compliance outputs: `remedia11y report`

```bash
remedia11y scan https://staging.example.com/
remedia11y report                      # into remedia11y-report/: Markdown, HTML and JSON
remedia11y report --standard en301549-v4 --format html --out docs/a11y
```

- **Issue register report**: every open issue with its WCAG criterion, its **EN 301 549 V4.1.1
  and V3.2.1 clauses**, impact, where to fix it, pages, status, first seen and its pull request.
- **Conformance report skeletons** for **WCAG 2.2 AA**, **EN 301 549 V4.1.1** and **V3.2.1**
  (clause 9, web): every criterion listed with one of three automated results, and an empty
  "conclusion" column for a person:

  | Automated result | Meaning |
  |---|---|
  | Fails (automated) | open issues map to it; a person decides "does not support" or "partially supports" |
  | Needs review | axe examined elements for it but could not decide (text over an image…) |
  | Nothing flagged by automated checks | rules for it ran in this scan, examined elements, and flagged nothing; manual review required |
  | Not tested by automation | no rule exists, none ran, or the ones that ran found nothing to examine; manual review required |

  What ran is **recorded with each scan** (rules that examined at least one element, checks that
  finished, axe's "needs review" counts, the axe version), so a report never credits a check that
  was switched off, failed, or found nothing to look at. Scans from before this record existed
  show failures only.

  remedia11y never marks a criterion as supported, passed or compliant. On the Kestrel demo, 25
  of WCAG 2.2's 55 A/AA criteria have any automated rule at all; the other 30 are manual by nature.
- The criteria come from W3C's machine-readable WCAG 2.2 (`tools/gen-criteria.ts`); the EN 301 549
  clause numbers, including the "Void" ones (9.4.1.1 Parsing in V4.1.1), are checked in a test
  against the clause lists of the two ETSI documents. Clauses outside 9 (documentation, video,
  software…) are listed as not covered.
- Legal status, stated in the documents: V3.2.1 is the edition referenced under the Web
  Accessibility Directive; V4.1.1 (WCAG 2.2, Sep 2026) was not yet cited in the Official Journal
  under the European Accessibility Act when this was written. remedia11y never claims a
  "presumption of conformity".
- The HTML is self-contained (no scripts, no external requests), works in light and dark mode and
  in print, and passes remedia11y's own scan with 0 issues (tested).

## Measured, not claimed: benchmarks

Every number about remedia11y comes from a script, `node tools/benchmark.ts`, run on the apps in
`benchmarks/apps.json`: the Kestrel demo and the Next 16 and Vite + React 19 fixtures, each with
hand-labelled answers for where every issue should map. It measures issues found, labelled issues
missed, mappings by confidence (only exact and call-site ones count as mapped), the right-line and
wrong-exact counts, and fixes verified of those proposed and of all issues (each fix verified on
its own, as in a dry run). Whether a verified fix is actually right is graded by a person with the
[false-fix rubric](docs/false-fix-rubric.md); that gives the **false-fix rate**.

<!-- benchmark:start -->
No published results yet. They are produced by running `node tools/benchmark.ts --write` in this
repository (it fills in this section), and the false-fix rate by grading the run's sheets.
<!-- benchmark:end -->

## Quick start

Needs Node 24.

```bash
npm install
npx playwright install chromium

# the deliberately inaccessible demo shop, in a second terminal
node test/helpers/static-server.ts demo/kestrel-shop 4173

# scan it (the config adds a scripted journey for the contact form)
node src/cli.ts scan --config demo/kestrel-shop/remedia11y.config.json
node src/cli.ts issues
node src/cli.ts issues --csv > register.csv
```

Exit codes: `0` no issues, `1` issues found (`ci`: new issues or stale baseline entries; `pr`:
some fixes skipped), `2` scan incomplete (a page or state failed, or `maxPages` was hit; `pr`:
stopped by a rate limit), `3` bad arguments, config or setup.

## Documentation

[How it works](docs/how-it-works.md) · [Command line](docs/cli.md) ·
[Configuration](docs/configuration.md) · [Safety](docs/safety.md) ·
[Limitations](docs/limitations.md) · [False-fix rubric](docs/false-fix-rubric.md) ·
[Screen-reader test](docs/screen-reader-test.md)

## Related tools

remedia11y builds on axe-core and borrows ideas from the tools below. Checked 2026-12-01.

| Tool | What it does well | How remedia11y differs |
|---|---|---|
| [axe-core](https://github.com/dequelabs/axe-core) / axe DevTools | The rule engine most tools (including this one) use; very few false positives | remedia11y runs it, adds keyboard, focus and reflow checks, maps to source and fixes |
| [Lighthouse](https://github.com/GoogleChrome/lighthouse), [Pa11y](https://github.com/pa11y/pa11y) | Quick page audits and CI checks | they report; remedia11y also maps, fixes and verifies |
| [GitHub accessibility scanner](https://github.com/github/accessibility-scanner) + Copilot | Free Action: scans, files issues, Copilot opens PRs | it checks after the PR (a later scan); remedia11y proves each fix before the PR exists, and maps to source without a model (exact and call-site mappings from the dev loader and React's debug data; anything else is marked as a guess and never edited) |
| [Marlo](https://github.com/KarthikSubramanian07/Marlo) | Several engines with published precision on the W3C ACT corpus; codemods behind an accuracy gate | similar spirit; remedia11y adds React 19 / Next 16 call-site mapping, and a rubric for a person-graded false-fix rate (to be published with the benchmark) |
| [kerbcut](https://github.com/afkzonagroup/kerbcut) | EAA documents: Annex V information and statements in every EU language (AGPL) | remedia11y's reports are a register and conformance skeletons only; no code is shared (licence) |
| Deque axe MCP server, [accessibility-agents](https://github.com/Community-Access/accessibility-agents) | Accessibility checks inside coding agents | remedia11y is a deterministic pipeline; a model only drafts words, and every edit is verified |

## Safety

- Stays on the start URL's origin, including scripted journeys and anything a click or redirect
  leads to; follows `<a href>` links only; never submits forms on its own.
- Skips links containing `logout`, `signout`, `delete`, `remove` or `unsubscribe` (and spellings
  with a hyphen) unless your config sets its own `exclude` list.
- Every page and every state runs in its own browser context with a time budget, so cookies set
  by one click never change the next scan, and a hung page cannot stall the run.
- Automatic state exploration clicks only disclosure-style controls (`aria-expanded="false"`,
  `aria-haspopup`, `<summary>`, or anything you mark `data-r11y-state`). Never links, submit or
  reset buttons, or controls that belong to a form (inside it or linked with `form="…"`). Anything
  else must be a journey you write. A disclosure button can still run any script the site attaches
  to it, so scan a test or staging site when you can.
- Scan only sites you own or have permission to test.

## What automated testing cannot tell you

Automated checks find only part of WCAG 2.2. Keyboard use, meaning, captions, sensible focus
order and many other criteria still need a person, ideally someone who uses assistive technology.
remedia11y never says a site is "compliant".

## Development

```bash
npm run check             # types (tsc), lint (Biome), unit tests (vitest)
npm run test:integration  # real Chromium against the demo shop
```

## Licence

MIT © 2026 Bishal Saha
