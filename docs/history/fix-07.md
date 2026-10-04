# GreekLab fix 07: closed-form box, desktop only, unused fields

> Authored by the team (received as a message; saved here for the record). This revision replaces the first version of fix 07.

1. **Closed-form box on Greek pages:** the formula must be centered in its box, both horizontally and vertically. Right now the "Derivation ↓" toggle takes vertical space at the bottom, so the formula sits too high.
   - Give the formula area symmetric padding (24px top and bottom) and center the formula in it.
   - Take the toggle out of the layout flow: position it absolutely in the bottom-right corner of the box (12px from the right and bottom edges), small and muted, so it never shifts the formula.
   - When expanded, the derivation appears below a 1px `--line` divider, left-aligned as usual. Only the closed-form formula is centered, never the derivation text. The formula stays centered in its own area when the derivation is open.

2. **Desktop only:** GreekLab targets desktop. Drop all phone-specific work and requirements.
   - Remove the below-600px readout exception: the readout keeps its 40% width cap at all widths.
   - Remove the 375px checks from `CLAUDE.md`, `README` and the acceptance criteria. The new reference width is 1280px and up, with a sanity check at 1440px.
   - Keep existing responsive CSS only if it costs nothing; do not add any more.

3. **Remove the unused fields `deskUnit` and `glyph` from `GREEKS`** (and anything that only served them). Keep `readoutUnit`.

Update `CLAUDE.md` for items 1 to 3. Screenshot the Delta and Charm Greek pages at 1440px with the derivation closed and open, save to `docs/screenshots/fix-07/`, run `node tests/bs.test.mjs`, and report.
