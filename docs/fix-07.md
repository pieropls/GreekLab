# GreekLab fix 07: centered derivation toggle, desktop-only

> Authored by the team (received as a message; saved here for the record).

1. **Derivation toggle centered:** inside the closed-form frame, center the "Derivation ↓" toggle horizontally under the formula (same muted style, 12px below the formula). When opened, the derivation appears below a 1px `--line` divider and the toggle stays centered, now reading "Derivation ↑". Same component everywhere it is used.

2. **GreekLab is a desktop-only product.** Update `CLAUDE.md` and `README.md` to say so: target width 1280px and above; no mobile layout work and no 375px checks from now on.
   - Remove the phone-specific readout rule (full-width readout below 600px); the readout keeps its 40% cap.
   - Remove the two-sliders-per-row rule below 600px and any other phone-only CSS added for GreekLab. Keep layouts that simply wrap naturally.
   - Remove the unused fields `deskUnit` and `glyph` from `greeks.js` (keep the codebase minimal; they can be re-added when a page needs them). Update any test that references them.

Verify with screenshots of the Delta and Volga pages at 1440px (closed form collapsed and expanded), save them to `docs/screenshots/fix-07/`, run `node tests/bs.test.mjs`, and report files changed and test results.
