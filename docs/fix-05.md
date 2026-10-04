# GreekLab fix 05: Greek page polish, chart repair, moneyness (last Long Call iteration)

> Save as `docs/fix-05.md`. Authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies. **Priority order: Section 1 (chart repair) first.** After this fix the Long Call page and its ten Greek pages are the frozen reference for every other strategy.

---

## 1. Chart repair (highest priority)

Three defects are visible on Greek pages. Fix the shared chart code, so the fixes apply to every chart on the site.

### 1.1 Hover readout is broken

**Symptom:** the readout box is huge, the swatch, label and value are scattered across it (`3M` floating in the middle, values on the far right, swatches stranded on the left).

**Cause:** the row labels contain KaTeX output (`Δ =`), whose nested `<span>`s are matched by the CSS selectors `.row span:first-child` / `span:last-child`, so the flex layout applies to KaTeX internals.

**Fix:**
- No KaTeX inside the readout. Use plain Unicode symbols (`Δ Γ ν Θ ρ`) in JetBrains Mono, and the names for second-order Greeks.
- Rebuild each row as a 3-column CSS grid with explicit classes, no positional selectors: `.tip .row { display: grid; grid-template-columns: 24px auto auto; column-gap: 10px; align-items: center; }` with children `.sw` (swatch), `.lab` (maturity), `.val` (value, right-aligned, tabular figures).
- Put the symbol and unit **once, in the header line**, not on every row:
  ```
  Θ per day · S = 105.58
  ╌╌  3M   −0.0272
  ──  1W   −0.0981
  ```
  Delta, gamma and speed have no unit: `Δ · S = 105.58`. Payoff plot: `P&L · S_T = 105.58`, rows `today` and `expiry`.
- Size and position: width fits the content (no fixed width), max 40% of the plot width. It follows the cursor horizontally, offset 12px to the right, and flips to the left of the cursor in the right half of the plot. Top aligned 8px below the plot top.

### 1.2 Slider tracks are invisible on Greek pages

**Symptom:** on the Greek page only the thumbs are visible; the tracks and the layout of the control row (label left, value right, track under) are lost.

**Fix:**
- Greek pages must use **exactly the same control-row component and CSS as the payoff plot** (the payoff plot's row is correct). Same markup, same classes, no Greek-page-specific styles.
- Track: 2px high, color `#D2D2CC` (visible on the page background), on both WebKit and Firefox.
- Layout of the row: maturity chips on their own line, the sliders ($K$, $\sigma$, $r$) on the next line, each slider at least 160px wide, in a grid with 32px column gap.

### 1.3 Axis titles collide with tick labels

**Symptom:** the x title `S` sits on top of the last tick label (`140`).

**Fix:**
- x title: below the tick labels, right-aligned with the plot area, 10px gap under the tick labels. Increase the bottom margin of every chart accordingly.
- y title: above the top tick label, left-aligned with the tick labels, 10px gap above.
- Never let a title overlap a tick label, at any width (check 1440px and 375px).

### 1.4 Spacing around controls (payoff plot and Greek pages)

- 28px between the control row and the chart (currently cramped).
- 16px between the subsection title and the control row.

---

## 2. Greek page: new structure

Top to bottom:

1. **Breadcrumb** (unchanged): `Explore / Long Call / Delta`.
2. **Title**: `Delta Δ` (h1).
3. **One line of chips under the title**:
   - the exposure tag(s) (Section 3);
   - a **definition chip**: an outlined pill (1px `--line`, transparent) containing the definition rendered small inline (e.g. $\partial V/\partial S$) followed by `↗`. It links to `basics/#greek-<key>`, with `title="Definition in Basics"`. It replaces the separate "Definition in Basics →" line.
4. **01 Introduction**: the paragraph from the slot.
5. **02 Closed form**: the boxed formula, then directly under it the derivation (collapsed).
6. **03 Plot**: the control row, then the chart.
7. **Bottom navigation**, three parts on one line, separated from the content by a 1px `--line` rule:
   - left: `← Speed` (previous);
   - center: the ten Greeks in a compact muted row `Δ Γ ν Θ ρ vanna volga charm veta speed`, the current one in `--accent` and underlined;
   - right: `Gamma →` (next).
   - Under it, centered and small: `Back to Long Call`.

**Remove the switcher row at the top** (the bottom row replaces it). Arrow-key navigation stays. Parameters still persist in the URL through every link.

Section titles 01–03 use the same style as the strategy page (`h2` with the small muted number).

---

## 3. Exposure tags: plain words, desk moneyness

### 3.1 Wording

- One sign everywhere: the tag is just **`long`** or **`short`**. The page title already says which Greek.
- Sign changes: one tag per zone with desk moneyness, e.g. `long OTM` and `short ITM`.
  - **Single-option strategies** (one option leg, with or without stock): use moneyness of that option. Call: $S<K$ is `OTM`, $S>K$ is `ITM`. Put: $S<K$ is `ITM`, $S>K$ is `OTM`.
  - **Multi-strike strategies:** zones named relative to the strikes: `below K₁`, `K₁ to K₂`, `above K₂` (K subscripted with the strike index, as now).
- Order of tags: left to right in increasing spot (so for a call, `OTM` first, then `ITM`).

Expected Long Call tags (update the unit test):

| Greek | Tags |
|---|---|
| Delta, Gamma, Vega, Rho, Volga | `long` |
| Theta, Veta | `short` |
| Vanna | `long OTM`, `short ITM` |
| Charm | `short OTM`, `long ITM` |
| Speed | `long OTM`, `short ITM` |

Short Put check (same classifier, put moneyness): theta should read `short ITM`, `long OTM` or, if the ITM zone falls below the threshold at both maturities, only `long OTM`. Report what it gives.

### 3.2 Classifier: accept Claude Code's rule

Keep the rule Claude Code implemented and make it the spec: in each zone, a sign counts if its share of the zone's area under the curve exceeds 1%; where one maturity is mixed, use the other maturity's sign; a zone mixed at both maturities gets no tag. Document this in `docs/strategy-template.md` and in a comment next to the classifier.

### 3.3 Exposure table: sign column from the classifier

Switch on the computed `Sign` column of the Greek exposure table on strategy pages (Claude Code has it ready). Display: `+` green or `−` red when the sign is constant; otherwise the zone tags in the same words as Section 3.1 (e.g. `+ OTM / − ITM`). `Range` and `Effect` stay authored. Remove `sign` from the exposure JSON in `long-call.html` and the template.

---

## 4. Basics: new section on moneyness

Insert as **03 Moneyness** (authored, reproduce exactly); renumber "Black-Scholes in one place" to 04 and "The Greeks" to 05.

### 03 Moneyness

Desks describe an option by where the spot sits relative to its strike, not by an inequality.

| | Call | Put |
|---|---|---|
| In the money (ITM) | $S > K$ | $S < K$ |
| At the money (ATM) | $S \approx K$ | $S \approx K$ |
| Out of the money (OTM) | $S < K$ | $S > K$ |

An in-the-money option has positive intrinsic value: $(S-K)^+$ for a call, $(K-S)^+$ for a put. An out-of-the-money option is worth only its time value.

*At the money* depends on the desk: the strike closest to the spot, the strike equal to the forward $Se^{r\tau}$, or the 50-delta strike.

Desks also quote moneyness by delta: a *25-delta call* is the out-of-the-money call with $\Delta = 0.25$, a *25-delta put* the out-of-the-money put with $\Delta = -0.25$. Delta-based quotes compare options across maturities and volatility levels, which strike distances do not.

For strategies with several strikes $K_1 < K_2 < \dots$, GreekLab names zones relative to the strikes: below $K_1$, between two strikes, above the highest strike.

**Also update the tags bullet in "01 How to use GreekLab"** to:

- Tags: `bullish`, `bearish`, `neutral` give the directional view; `long vol`, `short vol` give the volatility view. On a Greek page, `long` or `short` gives the position's exposure to that Greek, with the moneyness zone (`ITM`, `OTM`) when the sign changes.

---

## 5. Answers to the fix-04 report

| Item | Decision |
|---|---|
| Area-share threshold instead of pointwise | Accepted, now the spec (Section 3.2). |
| Short Put theta is `long theta · S > K` only | Correct; my expectation was wrong. Deep ITM, a put's theta is positive, so the short put's is negative there. With the new wording it reads `long OTM` (plus `short ITM` if above threshold). |
| 8% P&L fills and the page-colored sticky header | Keep both. |
| Delta readout without unit | Accepted; Section 1.1 generalizes it (unit once in the header, none for Δ, Γ, speed). |
| Unit repeated on every row and wrapping on phones | Fixed by Section 1.1. |
| Classifier-filled Sign column | Switch on now (Section 3.3). |

---

## 6. Update `CLAUDE.md`

Replace the Greek-page and tag rules with:

```
- Greek page order: breadcrumb · title · chips (exposure tags + definition chip linking to
  Basics) · 01 Introduction · 02 Closed form (boxed formula + collapsed derivation) ·
  03 Plot (controls, chart) · bottom nav (prev · ten-Greek row · next, then Back to strategy).
  No top switcher. Arrow keys navigate. Parameters persist in the URL.
- Exposure tags: "long"/"short" only; zone tags use desk moneyness (ITM/OTM for single-option
  strategies, strike zones for multi-strike). Computed by the classifier (area share > 1%).
- Exposure table Sign column is computed; Range and Effect are authored.
- Charts: one control-row component everywhere; tracks 2px #D2D2CC. Readout: symbol and unit
  once in the header, rows in a 3-column grid, no KaTeX inside. Axis titles never overlap ticks.
```

---

## 7. Acceptance checklist

Verify visually. If a headless browser is available (e.g. Playwright), take screenshots of the Delta, Theta and Volga pages and of the Long Call plot at 1440px and 375px, check them, and save them to `docs/screenshots/fix-05/`.

- [ ] Readout: compact, header `Θ per day · S = …`, rows aligned (swatch, maturity, value), follows the cursor and flips at the right half, never wider than 40% of the plot.
- [ ] Greek page sliders: tracks visible, identical to the payoff plot's controls; chips on one line, sliders on the next.
- [ ] No axis title touches a tick label at 1440px or 375px.
- [ ] 28px between controls and chart on the payoff plot and on Greek pages.
- [ ] Greek page order per Section 2; no top switcher; definition chip next to the tags; bottom nav with prev, ten-Greek row, next, and Back to Long Call.
- [ ] Tags read `long`, `short`, `long OTM`, `short ITM`, matching the Section 3.1 table; unit test updated.
- [ ] Exposure table Sign column computed; `sign` removed from the exposure JSON.
- [ ] Basics has 03 Moneyness, renumbered sections, updated tags bullet.
- [ ] Short Put check: report its ten tags in the new wording, then revert.
- [ ] Tests pass; no console errors; no horizontal scroll at 375px.
