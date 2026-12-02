# The README GIF: scan → fix → pr (dry run) → report on the Kestrel demo shop.
# Render with vhs (https://github.com/charmbracelet/vhs): vhs demo.tape  → demo.gif
Output demo.gif
Set FontSize 15
Set Width 1280
Set Height 760
Set Padding 20
Set TypingSpeed 40ms
Set Shell bash

Hide
Type "node test/helpers/static-server.ts demo/kestrel-shop 4173 > /dev/null 2>&1 & clear" Enter
Sleep 1s
Show

Type "# 1. Scan: 5 pages, menus and dialogs opened, keyboard, focus and reflow checked" Enter
Type "node src/cli.ts scan --config demo/kestrel-shop/remedia11y.config.json -q" Enter
Sleep 45s

Type "clear" Enter
Type "# 2. Fix: every edit verified in the browser (dry run: your files stay unchanged)" Enter
Type "node src/cli.ts fix --config demo/kestrel-shop/remedia11y.config.json -q | head -40" Enter
Sleep 240s

Type "clear" Enter
Type "# 3. Each verified fix comes with its pull request text and before/after pictures" Enter
Type "cat .remedia11y/fixes/01-color-contrast/body.md | head -30" Enter
Sleep 6s

Type "clear" Enter
Type "# 4. Register report and conformance skeletons (WCAG 2.2, EN 301 549)" Enter
Type "node src/cli.ts report" Enter
Sleep 6s

Hide
Type "kill %1" Enter
