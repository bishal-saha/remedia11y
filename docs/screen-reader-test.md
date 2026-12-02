# Screen-reader test of the fixed demo

Automated checks cannot tell whether a page *works* with a screen reader. This is the manual pass
on the Kestrel demo shop after remedia11y has fixed it: what to do, what you should hear, and a
table for the results. It takes about 45 minutes per screen reader. The README reports the results
exactly as recorded here, including what failed.

## Setup

1. Start the fixed shop: `node tools/fixed-demo.ts` (add `--llm` to include drafted alt text,
   names and labels; needs an API key and costs a few cents). It prints which issues were fixed
   and which are still open, and why. **Keep that list**: problems still open are expected and
   are recorded as "known", not as fix failures.
2. Open <http://127.0.0.1:4174/> in:
   - **NVDA** (latest) with Firefox or Chrome on Windows, browse mode;
   - **VoiceOver** with Safari on macOS (rotor: VO+U).
3. Before each flow, reload the page and put the screen reader at the top.

## Flows

For every step, write what you **heard** (or did) and whether it matches **expected**. "Fixed by"
names the remedia11y fix the step depends on.

### A. Home page (`/`)

| # | Do | Expected | Fixed by |
|---|---|---|---|
| A1 | Open the page | The page title "Home · Kestrel Outfitters" is read; the language is English (no foreign-language voice) | — |
| A2 | List landmarks (NVDA: D; VoiceOver: rotor, Landmarks) | banner, navigation "Main", main, content info | — |
| A3 | List headings (NVDA: H; VoiceOver: rotor, Headings) | "Gear for long days outside", level 1 | — |
| A4 | Read the hero image | Without `--llm`: still announced without a name (known, needs text). With `--llm`: a description of the image | drafted alt text |
| A5 | Read the promo text | "Free returns on every order…" (contrast is visual: check it is now readable on screen) | contrast-color |
| A6 | Tab to the Menu button and press Enter, then Enter again | "Menu, button, collapsed", then "expanded" with the menu items reachable, then collapsed again (the demo does not close the menu with Escape; do not test that) | — |

### B. Product page (`/product.html`)

| # | Do | Expected | Fixed by |
|---|---|---|---|
| B1 | Tab through the page | Every control is reached; each shows a **visible focus outline** (watch the screen) | focus-visible-selector |
| B2 | Tab past "Add to cart" to "Add to wishlist" | Known: "Add to wishlist" is a `div` that only reacts to clicks; its keyboard fix was rejected by the verifier (it changed the layout), so Tab still skips it. Record what you hear when you reach it in browse mode | (rejected) |
| B3 | Open "Size guide" (Enter on the summary) | "Size guide, collapsed", then "expanded"; the size chart image follows | — |
| B3b | Press "Join the newsletter" | The dialog "Newsletter" is announced and focus moves to its e-mail field. Known: the field has no label (needs text), the dialog does not close with Escape and focus does not return to the button after Close; record what you hear | — |
| B4 | Read the product photo and the size chart image | Without `--llm`: known, no name. With `--llm`: descriptions that are **true** for the pictures | drafted alt text |

### C. Category page (`/category.html`) at 320 px wide (or 400 % zoom)

| # | Do | Expected | Fixed by |
|---|---|---|---|
| C1 | Zoom to 400 % (or a 320 px window) and read the page | No sideways scrolling to read text | reflow-max-width |
| C2 | Reach the icon buttons on the cards | Without `--llm`: known, no name. With `--llm`: a name that says what the button does | drafted name |

### D. Cart page (`/cart.html`)

| # | Do | Expected | Fixed by |
|---|---|---|---|
| D1 | Open the page | Read in English (the `lang` attribute is now there) | add-lang |
| D2 | Tab into the quantity field and out again | Known: the keyboard trap needs a person (it is in the site's script); record whether you can leave with Tab, Shift+Tab or Escape | (needs a person) |

### E. Contact form (`/contact.html`)

| # | Do | Expected | Fixed by |
|---|---|---|---|
| E1 | Tab to the e-mail field | Its label is read | — |
| E2 | Type `not-an-email` and press Send | The error message is announced (or easy to find right after the field) | — |
| E3 | Look at the error text | Readable contrast in the error state | contrast-color |
| E4 | Tab to the footer link | The link is not hidden behind the fixed banner (known: needs a person); record what happens | (needs a person) |

## Results

Copy this table once per screen reader. Result: **pass**, **fail** or **known** (an issue
remedia11y reported as still open).

| Screen reader + browser | Version | Tester | Date |
|---|---|---|---|
| | | | |

| Step | Heard / observed | Result | Note |
|---|---|---|---|
| A1 | | | |
| A2 | | | |
| A3 | | | |
| A4 | | | |
| A5 | | | |
| A6 | | | |
| B1 | | | |
| B2 | | | |
| B3 | | | |
| B3b | | | |
| B4 | | | |
| C1 | | | |
| C2 | | | |
| D1 | | | |
| D2 | | | |
| E1 | | | |
| E2 | | | |
| E3 | | | |
| E4 | | | |

A **fail** on a step that a remedia11y fix was meant to solve is a false fix: add it to the
false-fix grading with this note.
