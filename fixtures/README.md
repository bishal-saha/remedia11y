# Fixture apps

Small React apps with planted accessibility problems, used to test and measure source mapping
(phase 3). Each is a self-contained npm project; install once:

```bash
npm ci --prefix fixtures/next-shop
npm ci --prefix fixtures/vite-shop
```

| App | Stack | Shows |
|---|---|---|
| `next-shop` | Next 16 (App Router, Turbopack), React 19 | Server Components (`ProductCard`, layout), a Client Component (`Wishlist`), a shared `Button`, and `next/link` (an element a library renders) |
| `vite-shop` | Vite 8, React 19 | The same shapes, all on the client |

Both load remedia11y's source loader straight from `../../src/mapper/` (a real app would import
`remedia11y/next` or `remedia11y/vite`). Every planted problem has a `SEEDED` comment.

Run one by hand: `node test/helpers/run-fixture.ts next-shop` (Ctrl+C stops it). Tests:
`npm run test:apps`.
