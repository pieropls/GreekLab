# GreekLab fix 04: Greek exposure tags, cleaner charts, no background fills (final before scaling)

> Save as `docs/fix-04.md`. Authored by the team: its content overrides the content rule in `CLAUDE.md` for the text it specifies. This is the last fix before scaling to all strategies: every rule here must hold for any strategy, not just the Long Call.

---

## 1. Greek pages: exposure tags instead of strategy tags

On a Greek page the strategy's tags (`bullish`, `long vol`) are the wrong information. Replace them with **exposure tags** for that Greek. The strategy itself is already named in the breadcrumb, so no extra strategy tag.

**Computed from the legs, never written by hand** (scalability):

1. Evaluate the Greek over the plotted spot grid ($0.6K$ to $1.4K$) at the default parameters ($\sigma = 20\%$, $r = 4\%$) for the 3M and 1W maturities.
2. Split the grid into zones at the strategy's strikes: for one strike, $S<K$ and $S>K$; for several strikes $K_1 < \dots < K_n$, below $K_1$, between consecutive strikes, above $K_n$.
3. In each zone, the sign is `+` if the Greek exceeds 1% of its maximum absolute value somewhere in the zone, `−` if it falls below minus that threshold, and `±` if both. The 1% threshold ignores numerically negligible values (e.g. volga's tiny negative band).
4. Merge adjacent zones with the same sign.
5. Tags:
   - one sign everywhere: a single tag, `long delta` or `short theta`;
   - signs differ: one tag per merged zone, with the zone, e.g. `long vanna · S < K` and `short vanna · S > K`;
   - a zone that is `±` at both maturities gets no tag (its sign depends on time to expiry).
6. Colors: `long` filled `--pos` green, `short` filled `--neg` red, white text, same pill style as direction tags.

Expected tags for the Long Call (add as a test on the classification function):

| Greek | Tags |
|---|---|
| Delta | long delta |
| Gamma | long gamma |
| Vega | long vega |
| Theta | short theta |
| Rho | long rho |
| Vanna | long vanna · S < K, short vanna · S > K |
| Volga | long volga |
| Charm | short charm · S < K, long charm · S > K |
| Veta | short veta |
| Speed | long speed · S < K, short speed · S > K |

The same function also fills the `Sign` column of the exposure table in future if a strategy omits it; for now the exposure JSON stays authored.

---

## 2. Charts: less text, no background

Applies to every chart on the site (payoff plot, Greek pages, tiles, future pages).

- **Y-axis label: the Greek's symbol only**: `Δ`, `Γ`, `ν`, `Θ`, `ρ`, and the name for those without a symbol (`vanna`, `volga`, `charm`, `veta`, `speed`). No units on the axis. Units stay in the hover readout, e.g. `Δ = 0.5596` or `Θ = −0.0273 per day`.
- **X-axis label: `S`** (payoff plot: `S_T` rendered as $S_T$, i.e. `S` with subscript `T`). No "spot," prefix.
- **No background fill and no outer border** on the chart container. The chart sits directly on the page. Keep gridlines (`--line`) and axes.
- **Zero line:** accept Claude Code's rule, shown whenever the curve goes below zero.
- Hover readout box: background equal to the page background (`--bg`), 1px `--line` border, so it stays readable without introducing a new color.

---

## 3. No background changes anywhere

New site-wide rule: **every element has the page background.** Remove `--surface` fills from:

- derivation boxes (keep the 1px `--line` border, transparent background, when open and closed);
- the closed-form formula frame on Greek pages (keep the 1px frame, transparent background);
- tiles, catalogue cards, landing cards, chips, control rows, tables.

Only exceptions: the filled tags (direction and exposure), the Map of the Greeks cells, and slider thumbs. Delete the `--surface` token if nothing else uses it.

---

## 4. Navigation between Greeks: extend it

The prev/next navigation works well. Add two more ways to move, using the same URL parameters so settings persist:

- **Greek switcher** under the breadcrumb: one compact row with all ten Greeks in `GREEKS` order (`Δ Γ ν Θ ρ vanna volga charm veta speed`), the current one in `--accent` and underlined, each a link.
- **Keyboard:** `←` and `→` go to the previous and next Greek (ignored while focus is in an input or slider).

---

## 5. Answers to the fix-03 report

| Item | Decision |
|---|---|
| Basics keeps its own LaTeX, with a test enforcing agreement with `GREEKS` | Accepted. |
| CLAUDE.md edits | Accepted. Make sure one rule still states that each Greek page links to its Basics definition. |
| Zero line "below zero" instead of "crosses zero" | Accepted (Section 2). |
| Tile links open at default parameters; "Back to Long Call" returns to the Greeks section | Accepted. |
| Volga paragraph imprecise | Agreed, and the band is not always below the strike: volga is negative exactly between $d_1 = 0$ and $d_2 = 0$, i.e. for $Ke^{-(r+\sigma^2/2)\tau} < S < Ke^{-(r-\sigma^2/2)\tau}$, a band around $S = Ke^{-r\tau}$ (where the forward equals the strike). It lies below $K$ only when $r > \sigma^2/2$. New text below. |

**Volga paragraph** (authored, reproduce exactly):

Positive on both sides of the strike, and slightly negative only in a narrow band around $S = Ke^{-r\tau}$, where the forward equals the strike: a call far from the strike, in or out of the money, gains more from large volatility moves than vega alone suggests.

---

## 6. Update `CLAUDE.md`

Add:

```
- Every element has the page background. Only exceptions: filled tags, Map of the Greeks
  cells, slider thumbs. Borders are 1px --line.
- Charts: y-axis label is the Greek symbol (or name), x-axis label is S (S_T for payoffs).
  Units only in the hover readout. No chart background or outer border.
- Greek pages show exposure tags computed from the legs (fix-04 section 1), never authored.
- Greek pages: switcher row, prev/next links and arrow keys; parameters persist in the URL.
```

---

## 7. Acceptance checklist

- [ ] Greek pages show exposure tags matching the table in Section 1 for all ten Long Call Greeks; a unit test checks the classification.
- [ ] Short Put check: make it live temporarily with legs only and confirm its tags are computed correctly (e.g. `short delta`? no: a short put is **long delta**, short gamma, short vega, long theta), then revert.
- [ ] Axis labels: symbol on y, `S` on x; units only in the readout.
- [ ] No chart, derivation, formula frame, tile, card, chip or table has a background different from the page.
- [ ] Greek switcher row works; arrow keys move between Greeks; settings persist across all three navigation methods.
- [ ] Volga paragraph replaced.
- [ ] Tests pass; no console errors at 1440px and 375px; no horizontal scroll.
