# Command-line reference

Generated from `remedia11y --help` by `node tools/gen-docs.ts`; do not edit by hand.

Exit codes: `0` no issues · `1` issues found (`ci`: new issues or stale baseline entries; `pr`: some fixes skipped) · `2` scan incomplete (`ci`: some pages or states could not be scanned; `pr`: stopped by a rate limit) · `3` bad arguments, configuration or setup.

```text
Usage: remedia11y [options] [command]

Find WCAG 2.2 issues in a running web app, map them to source, fix them with verified pull requests,
and report on them.

Options:
  -V, --version             output the version number
  -h, --help                display help for command

Commands:
  scan [options] [url]      crawl a site, open its interactive states and run accessibility checks
  fix [options] [url]       fix what a codemod can, verify every fix in the browser, keep only
                            verified ones
  baseline [options] [url]  scan and write the baseline of known issues for remedia11y ci (commit
                            the file)
  ci [options] [url]        scan and compare with the baseline: fail on new issues and on stale
                            entries
  pr [options]              one pull request per verified fix from the last remedia11y fix (dry run
                            unless --push)
  report [options]          issue register report and conformance report skeletons (WCAG 2.2, EN 301
                            549) from the register
  init [dir]                show how to set up source mapping for a project (changes nothing)
  issues [options]          list the issues in the register
  help [command]            display help for command
```

## remedia11y scan

crawl a site, open its interactive states and run accessibility checks

```text
Usage: remedia11y scan [options] [url]

crawl a site, open its interactive states and run accessibility checks

Arguments:
  url                  start URL (or set url in the config file)

Options:
  -c, --config <file>  config file (default: remedia11y.config.json if present)
  --db <file>          issue register file (default: ".remedia11y/register.db")
  --no-store           do not write to the issue register
  --json <file>        also write the full result as JSON
  --max-pages <n>      stop after this many pages
  --max-depth <n>      follow links this many clicks deep
  --no-auto-states     do not open menus, disclosures and dialogs automatically
  --source <dir>       the site's source folder: map findings through React dev stacks
  -q, --quiet          no progress lines on stderr
  -h, --help           display help for command
```

## remedia11y fix

fix what a codemod can, verify every fix in the browser, keep only verified ones

```text
Usage: remedia11y fix [options] [url]

fix what a codemod can, verify every fix in the browser, keep only verified ones

Arguments:
  url                  start URL (or set url in the config file)

Options:
  -c, --config <file>  config file (default: remedia11y.config.json if present)
  --source <dir>       the site's source folder (or source.static in the config)
  --apply              write the verified fixes to your files (default: patches only)
  --allow-dirty        also edit files with uncommitted changes
  --rule <ids...>      only these rules (e.g. color-contrast r11y-keyboard)
  --lang <tag>         language for html-has-lang (default: what most pages use)
  --llm                draft alt text, names and labels with Claude (needs an API key; costs money)
  --llm-model <id>     model for --llm (default: claude-opus-5-5)
  --max-cost <usd>     stop drafting after this many US$, 0-100 (default: 1)
  --max-pages <n>      stop after this many pages
  -q, --quiet          no progress lines on stderr
  -h, --help           display help for command
```

## remedia11y baseline

scan and write the baseline of known issues for remedia11y ci (commit the file)

```text
Usage: remedia11y baseline [options] [url]

scan and write the baseline of known issues for remedia11y ci (commit the file)

Arguments:
  url                  start URL (or set url in the config file)

Options:
  -c, --config <file>  config file (default: remedia11y.config.json if present)
  --baseline <file>    baseline file (default: "remedia11y.baseline.json")
  --source <dir>       the site's source folder (adds source lines to the entries)
  --start <command>    start the app with this shell command first, stop it after
  --start-timeout <s>  seconds to wait for the app to answer (default: 120)
  --force              replace an existing baseline
  --max-pages <n>      stop after this many pages
  -q, --quiet          no progress lines on stderr
  -h, --help           display help for command
```

## remedia11y ci

scan and compare with the baseline: fail on new issues and on stale entries

```text
Usage: remedia11y ci [options] [url]

scan and compare with the baseline: fail on new issues and on stale entries

Arguments:
  url                  start URL (or set url in the config file)

Options:
  -c, --config <file>  config file (default: remedia11y.config.json if present)
  --baseline <file>    baseline file (default: "remedia11y.baseline.json")
  --source <dir>       the site's source folder (adds source lines to the report)
  --start <command>    start the app with this shell command first, stop it after
  --start-timeout <s>  seconds to wait for the app to answer (default: 120)
  --update-baseline    accept this scan: remove stale entries, add new issues
  --allow-incomplete   pass even when some pages or states could not be scanned
  --comment            post the report as one comment on the pull request (GITHUB_TOKEN)
  --pr <number>        the pull request to comment on (default: from the Actions event)
  --max-pages <n>      stop after this many pages
  -q, --quiet          no progress lines on stderr
  -h, --help           display help for command
```

## remedia11y pr

one pull request per verified fix from the last remedia11y fix (dry run unless --push)

```text
Usage: remedia11y pr [options]

one pull request per verified fix from the last remedia11y fix (dry run unless --push)

Options:
  --push             push the branches and open or update the pull requests (GITHUB_TOKEN)
  --base <branch>    branch to open the pull requests against (default: the remote's default)
  --remote <name>    git remote to push to (default: "origin")
  --no-images        do not publish before/after pictures (they go on the remedia11y/evidence
                     branch)
  --only <fixes...>  only these fixes (folder names like 01-color-contrast)
  --db <file>        issue register file (records each PR's URL) (default:
                     ".remedia11y/register.db")
  -q, --quiet        no progress lines on stderr
  -h, --help         display help for command
```

## remedia11y report

issue register report and conformance report skeletons (WCAG 2.2, EN 301 549) from the register

```text
Usage: remedia11y report [options]

issue register report and conformance report skeletons (WCAG 2.2, EN 301 549) from the register

Options:
  --db <file>            issue register file (default: ".remedia11y/register.db")
  --site <url>           the site to report on (needed when the register has several)
  --standard <ids...>    wcag22, en301549-v4, en301549-v3 (default: all three)
  --format <formats...>  md, html, json (default: all three)
  --out <dir>            folder to write the documents to (default: "remedia11y-report")
  -h, --help             display help for command
```

## remedia11y init

show how to set up source mapping for a project (changes nothing)

```text
Usage: remedia11y init [options] [dir]

show how to set up source mapping for a project (changes nothing)

Arguments:
  dir         the project folder (default: ".")

Options:
  -h, --help  display help for command
```

## remedia11y issues

list the issues in the register

```text
Usage: remedia11y issues [options]

list the issues in the register

Options:
  --db <file>        issue register file (default: ".remedia11y/register.db")
  --status <status>  open, reopened or gone
  --csv              print the register as CSV
  -h, --help         display help for command
```
