# How remedia11y works

```text
scan ──► check ──► group ──► map to source ──► fix ──► verify ──► pull request
 │                                                                  │
 └────────────► register ──► report (WCAG 2.2, EN 301 549)          └──► CI baseline
```

1. **Scan** (`src/crawl/`). Playwright opens the start page and follows same-origin links (up to
   `maxPages`, `maxDepth`). Every page is scanned in its default state, then again with each
   disclosure-style control opened (menus, `<details>`, dialog triggers), in every scripted journey,
   and in a 320 px wide window. Each page and state gets its own browser context and time budget.
2. **Check** (`src/engine/axe.ts`, `src/checks/`). axe-core 4.14 with WCAG 2.0–2.2 A/AA rules
   only (`target-size` switched on), plus five checks axe cannot do: keyboard reachability and
   traps (a real Tab walk), focus visible (screenshots with and without focus), focus not obscured
   (what is really on top at nine points), and reflow at 320 px. Each scan **records what ran**:
   rules that examined elements, checks that finished, axe's "needs review" counts.
3. **Group** (`src/group.ts`). Findings with the same structure, markup and (when known) source
   line are one issue: a footer link broken on every page is one thing to fix.
4. **Map to source** (`src/mapper/`). With `source.root`, the dev loader for Next.js or Vite adds
   `data-r11y-src="file:line:col"` to every JSX element; React 19's dev stacks and source maps give
   the components that rendered it (the call sites). Static HTML is mapped by parsing the file.
   Every mapping carries a confidence: `exact`, `call-site` or `heuristic`, and only the first two
   are ever edited.
5. **Fix** (`src/fix/`). Deterministic codemods for the mechanical rules (language, contrast
   colour, `div` used as a button, focus outline, reflow width). Words (alt text, names, labels) can
   be drafted by Claude with `--llm`, and are written where the code takes them. A risk gate sends
   composite widgets (grids, trees, drag and drop, live regions) to a person.
6. **Verify** (`src/fix/verify.ts`). Each fix is applied, the affected page states are opened
   again, and the fix stays only if the issue is gone, nothing new appears, the accessibility tree
   changes only for the fixed element, and no pixel moves outside it. Then the file is restored.
7. **Pull request** (`src/pr/`). Each verified fix is an evidence bundle (patch, before/after
   pictures, what was verified, review checklist) and becomes its own branch and PR, made in a
   temporary worktree.
8. **Register, reports, CI** (`src/register.ts`, `src/compliance/`, `src/ci/`). SQLite keeps every
   issue's life (new, open, gone, reopened). `report` writes the register report and conformance
   skeletons; `ci` compares a scan with a committed baseline.
