# Configuration

remedia11y reads `remedia11y.config.json` from the folder you run it in (or the file given with
`-c`). Command-line flags override the file. Folders in the file (`source.root`, `source.static`)
are relative to the file. Unknown keys are an error, so a typo cannot be ignored silently. A test
checks that this page names every key the code accepts.

```json
{
  "url": "http://localhost:3000/",
  "maxPages": 50,
  "source": { "root": "." },
  "journeys": [
    {
      "name": "checkout with errors",
      "path": "/checkout",
      "steps": [{ "click": "#pay" }, { "waitFor": ".error" }]
    }
  ]
}
```

## Crawling

| Key | Default | What it does |
|---|---|---|
| `url` | (required, or the `[url]` argument) | Start page, http or https. Only this origin is crawled. |
| `maxPages` | 20 | Stop after this many pages (1–10000). Hitting it makes the scan incomplete. |
| `maxDepth` | 3 | Follow links this many clicks deep (0–50). |
| `delayMs` | 0 | Wait between pages, to be gentle with a shared server. |
| `timeoutMs` | 15000 | Page load timeout; every page and state gets four times this as its whole budget. |
| `viewport` | 1280 × 800 | Browser window: `viewport.width`, `viewport.height` (at least 240 each). The reflow check uses its own 320 × 256 window. |
| `exclude` | `logout`, `log-out`, `signout`, `sign-out`, `delete`, `remove`, `unsubscribe` | URLs containing any of these are not crawled. Setting it replaces the whole list. |

## Interactive states

| Key | Default | What it does |
|---|---|---|
| `autoStates` | true | Open disclosure-style controls (`aria-expanded="false"`, `aria-haspopup`, `<summary>`, `data-r11y-state`) one at a time, each from a fresh page load, and scan with them open. Never links, submit buttons or form controls. |
| `maxStatesPerPage` | 10 | At most this many automatic states per page (0–100). |
| `journeys` | none | Scripted states: each has `journeys.name`, `journeys.path` (a path on the scanned site) and `journeys.steps`, a list of `{ "click": selector }`, `{ "fill": { "selector", "value" } }`, `{ "press": key }` or `{ "waitFor": selector }`. The page is scanned after the last step. |

## remedia11y's own checks

All on unless switched off. A check that is off does not run, and reports never count it as having
tested anything.

| Key | Default | Criterion |
|---|---|---|
| `checks` | all on | The four switches below. |
| `checks.keyboard` | true | 2.1.1 reachability and 2.1.2 keyboard traps (the Tab walk) |
| `checks.focusVisible` | true | 2.4.7 focus visible |
| `checks.focusNotObscured` | true | 2.4.11 focus not obscured |
| `checks.reflow` | true | 1.4.10 reflow at 320 CSS px |
| `maxTabStops` | 200 | Most Tab presses per page state (1–2000). A walk that hits it is reported, and the scan is incomplete. |

## Source mapping

| Key | Default | What it does |
|---|---|---|
| `source` | none | Where the site's source is. |
| `source.root` | none | Project root of a React / Next.js / Vite app in development mode: findings are mapped through the dev loader's `data-r11y-src`, React's dev stacks and source maps. Files are only read from inside it. Same as `--source`. |
| `source.static` | none | A static site: the folder its files are served from (URL path = file path). |

## Fixing

| Key | Default | What it does |
|---|---|---|
| `fix` | | Settings for `remedia11y fix`. |
| `fix.lang` | the language most scanned pages declare | Language written by the `html-has-lang` fix. Same as `--lang`. |
| `fix.settleMs` | 1500 with `source.root`, 0 for static sites | After writing a file, how long a dev server needs to show the change (ms, up to 60000). The verifier also retries while the issue is still there. |
| `llm` | | Settings for `fix --llm`. |
| `llm.model` | `claude-opus-5-5` | Model that drafts alt text, names and labels. Same as `--llm-model`. |
| `llm.maxCostUsd` | 1 | Stop drafting after this many US$ in one run (0–100); a run can go over by at most one call. Same as `--max-cost`. |

`ci`, `pr` and `report` have no settings in the file: their options are on the command line
(see [cli.md](cli.md)).
