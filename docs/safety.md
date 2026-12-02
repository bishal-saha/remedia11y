# Safety

remedia11y clicks things in your site and edits your code. These are the rules it follows.

## While scanning

- Stays on the start URL's origin, including scripted journeys and anything a click or redirect
  leads to; follows `<a href>` links only; never submits forms on its own.
- Skips links containing `logout`, `signout`, `delete`, `remove` or `unsubscribe` unless your
  config sets its own `exclude` list.
- Opens only disclosure-style controls automatically; never links, submit or reset buttons, or
  form controls. A disclosure button can still run any script the site attaches, so scan a test or
  staging site when you can. Scan only sites you own or may test.
- The keyboard checks press Tab, Shift+Tab and Escape only.

## While fixing

- A dry run (the default) restores every file, also after a crash (the next run restores from its
  backups, and refuses a backup manifest that points outside the project).
- Files with uncommitted changes are not edited unless you pass `--allow-dirty`.
- Only `exact` and `call-site` mappings are edited; composite widgets go to a person.
- `--llm` sends Claude only: the element's markup (without live `value`s), a screenshot of it
  (none above 2000 px), the nearest heading and its parent's text, the page title, the page URL
  without its query string, and up to 25 source lines around the element plus up to 25 around
  the component's call site. Spend is capped by `--max-cost`.

## Pull requests and CI

- `pr` never touches your checkout: it commits in a temporary worktree, pushes only
  `remedia11y/*` branches with `--force-with-lease`, and leaves alone a PR someone closed or
  edited, or a branch with someone else's commits.
- The GitHub token is read from the environment, sent only to github.com, the Actions server or a
  host named in `R11Y_GITHUB_HOST`, and never printed.
- Page text and drafted words quoted in PRs, comments and reports are escaped: they cannot add
  links, images, HTML or @-mentions.
- `ci --start` runs your app in its own process group and stops exactly that group.
