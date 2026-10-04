# GreekLab fix 03: Greek tiles and Greek pages, Basics tables, review items

> Save as `docs/fix-03.md`. Authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies. This is the last iteration before scaling to other strategies, so every item matters.

---

## 1. Greeks: tiles on the strategy page, one page per Greek

Fix 02 replaced the tiles with a grid of ten full charts. That was a misunderstanding. The intended design is:

- **On the strategy page:** the tiles from fix 01, **bigger**, for all ten Greeks. Each tile shows the Greek's name, its definition as a derivative, and a small plot. Nothing else. A glance at the tiles gives the shape of every Greek at once.
- **On click:** a dedicated page for that Greek, with exactly the content of the fix 01 open panel: closed form, short paragraph, full interactive chart, derivation.

### 1.1 Section 03 Greeks on the strategy page (`strategy.js`)

Remove the shared sticky controls and the ten-chart grid. Replace them with a **tile grid**:

- 5 columns × 2 rows on desktop, in `GREEKS` order: Delta, Gamma, Vega, Theta, Rho / Vanna, Volga, Charm, Veta, Speed. 3 columns on tablet, 2 on mobile.
- Tile, about 184px wide and 190px tall, 1px `--line` border, no fill:
  - top left: name and symbol in bold (`Delta Δ`; second-order Greeks have no symbol: `Vanna`);
  - under it: the definition as a derivative, rendered with KaTeX at a small size (e.g. $\dfrac{\partial V}{\partial S}$);
  - bottom: the thumbnail plot, full tile width, about 90px tall. One curve: the Greek vs spot from $0.6K$ to $1.4K$, defaults $K=100$, $\sigma=20\%$, $r=4\%$, 3M maturity, in `--ink`, 1.5px. No axes and no labels. A faint horizontal zero line only when the curve crosses zero (theta, vanna, volga, charm, veta, speed).
- No `def` label in the corner.
- The whole tile is a link to the Greek page. On hover the border and the curve turn `--accent`.
- Add the definitions to `GREEKS` in `greeks.js` (new field `definition`, LaTeX), so that tiles, Greek pages and Basics share one source:

| key | definition |
|---|---|
| delta | `\frac{\partial V}{\partial S}` |
| gamma | `\frac{\partial^2 V}{\partial S^2}` |
| vega | `\frac{\partial V}{\partial \sigma}` |
| theta | `\frac{\partial V}{\partial t}` |
| rho | `\frac{\partial V}{\partial r}` |
| vanna | `\frac{\partial^2 V}{\partial S\,\partial \sigma}` |
| volga | `\frac{\partial^2 V}{\partial \sigma^2}` |
| charm | `\frac{\partial^2 V}{\partial S\,\partial t}` |
| veta | `\frac{\partial^2 V}{\partial \sigma\,\partial t}` |
| speed | `\frac{\partial^3 V}{\partial S^3}` |

### 1.2 Greek page (`explore/greek.html`, one renderer for all strategies and all Greeks)

- **URL:** `explore/greek.html?s=<slug>&g=<greek>`, e.g. `?s=long-call&g=delta`. One HTML file serves every combination: scalability.
- **Content source:** the page fetches `explore/<slug>.html` and takes the matching `<article data-greek="...">` slot (formula, paragraph, derivation). No content is duplicated. The strategy content file stays the single source.
- **Layout**, same 1000px column, no TOC (the page is short), top to bottom:
  1. Breadcrumb, small and muted: `Explore / Long Call / Delta` (each part a link).
  2. Title `Delta Δ` (h1), then the strategy's tags.
  3. Definition line, muted: $\dfrac{\partial V}{\partial S}$ followed by a small link `Definition in Basics →` pointing to `basics/#greek-delta`. This is how strategy pages link to Basics.
  4. The closed form from the slot (display math, centered, light 1px frame).
  5. The paragraph from the slot.
  6. Controls row **above** the chart: maturity chips `3M 1M 1W 1D` (default 3M + 1W), then $K$, $\sigma$, $r$.
  7. Chart, full width, 400px tall: the Greek vs spot from $0.6K$ to $1.4K$, strike marker, hover crosshair and readout in desk units.
  8. The derivation from the slot, collapsed.
  9. Bottom navigation: `← Rho` and `Vanna →` (previous and next in `GREEKS` order, wrapping at the ends) and `Back to Long Call`.
- **Parameters persist** across Greek pages through the URL (`&K=100&sigma=20&r=4&m=3M,1W`), so moving to the next Greek keeps the settings. The previous/next links carry them.
- If a strategy's article has no derivation (multi-leg strategies later), the page simply shows none.

### 1.3 Chart colors (review item 5)

The 3M line at `#A8BCF0` has about 1.9:1 contrast on white, too faint. New ramp, every line at least 3:1 on white:

| Maturity | Color | Contrast | Stroke |
|---|---|---|---|
| 3M | `#7490E8` | 3.0 | dashed `6 4`, 2px |
| 1M | `#2F5BEA` | 5.5 | dotted `2 3`, 2px |
| 1W | `#1E3FA8` | 9.0 | solid, 2px |
| 1D | `#0B1F66` | 15.0 | solid, 2.5px |

On hover, non-hovered series fade to no less than 60% opacity, never lower. Defaults stay 3M + 1W: a light dashed line against a dark solid one, always distinguishable.

---

## 2. Long Call content changes (authored, reproduce exactly)

**`definition` slot:**

A call option gives its holder the right, but not the obligation, to buy the underlying $S$ at the strike $K$ on the expiry date $T$. The buyer pays a premium $C_0$ today for that right.

**Volga paragraph** (review item 1; the volga chart has a hump on each side of the strike):

Positive on both sides of the strike and slightly negative close to the money: a call far from the strike, in or out of the money, gains more from large volatility moves than vega alone suggests.

---

## 3. Basics fixes

### 3.1 All tables: homogeneous columns

- Every table uses `table-layout: fixed` with a `<colgroup>` setting explicit widths, so columns never resize to their content.
- **The three Greek tables (first, second, third order) share exactly the same column widths:** Greek 20% · Definition 25% · What it measures 55%. They must line up vertically when scrolling from one to the next.
- **Notation table:** Symbol 25% · Meaning 75%. **Every symbol cell is centered**, including `T, t` and `C, P`, which are currently left-aligned. Rule: math-only cells are centered; text cells are left-aligned. Apply it through the column, not cell by cell.
- **Map of the Greeks:** first column 22%, the three variable columns 26% each.

### 3.2 Map of the Greeks: make it readable

Replace the current table. It is the one table on the site allowed to use fills, because the color carries information (the order of the Greek).

**Cells.** Each cell shows the name of the Greek on the first line and the derivative on a second line, small and muted. For example:

| | Spot $S$ | Volatility $\sigma$ | Time $t$ |
|---|---|---|---|
| Value $V$ | Delta $\Delta$ / $\partial V/\partial S$ | Vega $\nu$ / $\partial V/\partial \sigma$ | Theta $\Theta$ / $\partial V/\partial t$ |
| Delta $\Delta$ | Gamma $\Gamma$ / $\partial \Delta/\partial S$ | Vanna / $\partial \Delta/\partial \sigma$ | Charm / $\partial \Delta/\partial t$ |
| Vega $\nu$ | Vanna / $\partial \nu/\partial S$ | Volga / $\partial \nu/\partial \sigma$ | Veta / $\partial \nu/\partial t$ |
| Theta $\Theta$ | Charm / $\partial \Theta/\partial S$ | Veta / $\partial \Theta/\partial \sigma$ | (no name) / $\partial \Theta/\partial t$ |
| Gamma $\Gamma$ | Speed / $\partial \Gamma/\partial S$ | Zomma / $\partial \Gamma/\partial \sigma$ | Color / $\partial \Gamma/\partial t$ |
| Volga | (no name) / $\partial\,\text{volga}/\partial S$ | Ultima / $\partial\,\text{volga}/\partial \sigma$ | (no name) / $\partial\,\text{volga}/\partial t$ |
| Charm | Color / $\partial\,\text{charm}/\partial S$ | (no name) / $\partial\,\text{charm}/\partial \sigma$ | Parmicharma / $\partial\,\text{charm}/\partial t$ |

("/" above separates the two lines of a cell. "(no name)" cells show only the derivative, muted, with no name line.)

Note the fix from review item 2: the Charm row's spot cell is **Color**, since $\partial\,\text{charm}/\partial S = \partial^3 V/\partial S^2\,\partial t = \partial\Gamma/\partial t$.

**Color by order** (fills, text stays `--ink`):
- first order (Delta, Vega, Theta): `#C9D6F8`;
- second order (Gamma, Vanna, Charm, Volga, Veta): `#E4EBFC`;
- third order (Speed, Zomma, Color, Ultima, Parmicharma): `#F3F6FE`;
- unnamed cells: no fill.

**Strategy-page marker.** The ten Greeks shown on strategy pages get a small `--accent` dot after their name.

**Legend**, one line under the table, three small swatches plus the dot: `first order · second order · third order · ● shown on strategy pages`.

**Header row and first column**: bold, no fill.

**Text above the table** (replaces the current sentence):

Each cell is the derivative of the row quantity with respect to the column variable. Darker cells are lower-order Greeks.

**Text below the table** (replaces "Cross derivatives commute, which is why vanna, charm and veta each appear twice."):

Cross derivatives commute, so vanna, charm, veta and color each appear twice.

### 3.3 "How to use GreekLab" (review item 3)

Replace the second and fourth bullets of section 01 with:

- **Explore** has one page per strategy. Every page follows the same order: *Introduction* (definition, payoff, price, plot), *Tradability* (when to use it, Greek exposure), *Greeks* (one tile per Greek, each opening its own page), *Practical notes*.
- Charts are interactive: set the parameters in the control row above each chart, hover to read values, and click the maturity chips to add or remove curves.

The other bullets stay as they are.

---

## 4. Review items from fix 02: decisions

| # | Item | Decision |
|---|---|---|
| 1 | Volga paragraph incomplete | Fixed, Section 2. |
| 2 | Map: Charm × Spot is Color; sentence incomplete | Fixed, Section 3.2. |
| 3 | "How to use" says controls are under charts | Fixed, Section 3.3. |
| 4 | Strategy pages no longer link to Basics | Each Greek page links to its Basics definition (Section 1.2, item 3). Update the CLAUDE.md rule accordingly (Section 5). |
| 5 | 3M line contrast too low | New ramp, Section 1.3. |
| | Bold inside derivations shown as italic by CSS | Keep as is. |
| | Legs live in the `LIVE` map in `legs.js` | Keep as is; correct in `docs/strategy-template.md`. |
| | Short Put test and the off-range max-loss marker fix | Keep the marker fix. Good catch. |

---

## 5. Update `CLAUDE.md`

Replace the Greeks-related rules with:

```
- Strategy page, section 03 Greeks: ten tiles (5×2) in GREEKS order. Tile = name + symbol,
  definition as a derivative, thumbnail plot. Each tile links to explore/greek.html?s=&g=.
- Greek page: one renderer for every strategy and Greek. It fetches the <article data-greek>
  slot from explore/<slug>.html. Order: breadcrumb, title + tags, definition + link to Basics,
  closed form, paragraph, controls above the chart, chart, derivation, prev/next nav.
  Parameters persist through the URL.
- Strategy pages never redefine Greeks: each Greek page links to its Basics definition.
- Maturity curves: 3M #7490E8 dashed, 1M #2F5BEA dotted, 1W #1E3FA8 solid,
  1D #0B1F66 solid 2.5px. Every line at least 3:1 contrast on white. Default 3M + 1W.
- Tables: table-layout fixed with explicit column widths; tables of the same kind share
  widths; math-only cells centered, text cells left-aligned. No fills, except the Map of
  the Greeks, whose fills encode the order of the Greek.
```

---

## 6. Acceptance checklist

- [ ] Long Call section 03 shows ten tiles, 5×2, each with name, derivative definition and thumbnail; no charts grid, no shared controls on the strategy page.
- [ ] Clicking a tile opens `explore/greek.html?s=long-call&g=<key>` with breadcrumb, title, tags, definition plus Basics link, closed form, paragraph, controls above the chart, 400px chart, collapsed derivation, prev/next nav.
- [ ] Greek pages read their content from `long-call.html`; nothing is duplicated.
- [ ] Changing $K$, $\sigma$, $r$ or maturities on one Greek page and clicking next keeps the values.
- [ ] Definition slot includes "the underlying $S$". Volga paragraph replaced.
- [ ] Basics: the three Greek tables have identical column widths; every notation symbol is centered; the map has two-line cells, order fills, accent dots, legend, Color in the Charm row, and the corrected sentence; "How to use" bullets replaced.
- [ ] New maturity colors; the 3M line is clearly visible; hover never fades lines below 60%.
- [ ] Short Put check repeated: make it live temporarily with legs only, confirm tiles and all ten Greek pages render, then revert.
- [ ] `node tests/bs.test.mjs` passes. No console errors at 1440px and 375px, no horizontal scroll.
