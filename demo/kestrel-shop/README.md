# Kestrel Outfitters demo shop

A small, deliberately inaccessible static shop used by remedia11y's tests and demos. Every planted
problem is marked with a `<!-- SEEDED rule-id ... -->` comment; some appear only in an interactive
state (menu open, size guide open, newsletter dialog open, contact form after a failed submit).
The full list a scan must find is in `expected-issues.json` (added in step 11).

Serve it locally: `node test/helpers/static-server.ts demo/kestrel-shop 4173`, then open
http://127.0.0.1:4173/.
