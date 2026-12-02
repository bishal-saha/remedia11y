# Limitations

- **Automated checks cover part of WCAG.** Of WCAG 2.2's 55 A/AA criteria, 25 have any automated
  rule here, and each rule tests only part of its criterion. remedia11y never says a site is
  accessible or compliant; every conformance document leaves the conclusion to a person.
- **A verified fix can still be wrong.** The verifier proves the issue is gone and nothing else
  changed, not that the fix is right. Drafted words in particular must be read by a person. The
  benchmark's false-fix rate measures this.
- **Source mapping** needs a development build of React 19 (Next.js 16 with Turbopack, or Vite)
  with the remedia11y loader, or a static site. Production builds, other frameworks (Vue, Angular,
  Svelte) and server templates are reported without a location. Elements rendered inside a
  library map to the call site at best.
- **Interactive states**: only disclosure-style controls are opened automatically; everything
  else needs a scripted journey. Content behind a login needs a journey that logs in.
- **The keyboard checks** cannot judge focus order, and miss click handlers a framework attaches
  at the root (React does); a page with a running animation can look as if it shows focus.
- **Pull requests**: GitHub only (github.com or Enterprise).
- **Not covered**: EN 301 549 clauses outside 9 (documents, software features, video, support),
  an accessibility statement or EAA Annex V text (planned for v1.1), and manual testing with
  assistive technology, which nothing replaces.
