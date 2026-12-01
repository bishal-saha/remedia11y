# remedia11y

Finds accessibility (WCAG 2.2) issues in a running web app, traces each one to the source code that
produced it, proposes a verified fix and opens a pull request. No overlays, no compliance claims.

**Status:** phase 1 of 8. What works today: scanning, interactive states and the issue register.
Source mapping, fixes and pull requests come in later phases.

## What phase 1 does

- **Crawls one site** from a start URL, following same-origin links only, one page at a time.
- **Opens interactive states**: menus, disclosures (`<details>`) and dialog triggers are clicked
  automatically, each from a fresh page load, so problems that only exist while something is open
  are found. Scripted **journeys** (fill, click, press, wait) cover the rest, such as a form
  submitted with errors.
- **Checks every page and state with axe-core 4.14** for WCAG 2.0, 2.1 and 2.2 at levels A and
  AA, including WCAG 2.2 target size (2.5.8), which axe ships switched off.
- **Groups** the same root cause across pages into one issue (the same broken footer link on
  every page is one thing to fix). Grouping uses the element's structural path and markup, so
  identical sibling elements (cards in a grid) are one issue: usually right, because one template
  makes them all. Phase 3 adds the source file and line, which will split the rare case of
  hand-written look-alikes.
- **Keeps an issue register** (SQLite) across scans: new, still open, gone, reopened. An issue is
  only marked gone when every page and state where it was last seen was scanned again.
- Prints a summary, writes JSON (`--json`) and exports the register as CSV.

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

Exit codes: `0` no issues, `1` issues found, `2` scan incomplete (a page or state failed, or
`maxPages` was hit), `3` bad arguments or config.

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
