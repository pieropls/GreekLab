# GreekLab: build brief for Claude Code (Phase 1)

> **How to use this file.** Save it at `docs/build-brief.md` in the `greeklab` repo, open Claude Code at the repo root and run:
> *"Read `docs/build-brief.md` end to end, then execute Phase 1 exactly as specified. Ask before deviating from any decision in it."*

---

## 0. Instructions to Claude Code

1. Read this whole file before writing any code.
2. Build **Phase 1 only** (Section 12 lists what is out of scope).
3. Create `CLAUDE.md` at the repo root containing Section 3 (standing rules) verbatim, so future sessions follow them.
4. All educational content on the Long Call page (Section 10) is **authored by the team**. Reproduce it exactly. Do not add, rewrite, shorten or "improve" explanatory text or math. If something looks wrong, flag it in your final message instead of changing it.
5. When done, report: files created, how to run the site, test results, and anything you could not do.

---

## 1. Product

**GreekLab** is an interactive options manual, built as a static HTML site. It explains every option strategy from first principles: what it is, how it is priced, what each Greek does and why, with interactive charts and complete, step-by-step derivations hidden behind expandable boxes.

Four sections:

| # | Section | One-liner (shown on landing) | Phase 1 status |
|---|---|---|---|
| 01 | **Explore** | Every strategy a desk trades, explained: payoff, pricing, Greeks, derivations. | Catalogue page + **Long Call** page fully built |
| 02 | **Price** | One option, every method: closed form, trees, PDEs, Monte Carlo, Fourier. | Placeholder with chapter plan |
| 03 | **Trade** | Build a position, set the rules, and see when it pays and when it doesn't. | Placeholder with chapter plan |
| 04 | **Volatility** | Build an implied volatility surface and trade it against the market's. | Placeholder with chapter plan |

Audience: students and early-career professionals preparing for options trading roles. The bar: the first tool that **truly explains how things work**, with the rigor of a textbook and the clarity of a good desk explanation.

---

## 2. Tech stack (decided)

- **Plain HTML + CSS + vanilla JavaScript (ES modules). No framework, no build step, no Streamlit, no bundler.**
- **Math:** KaTeX, vendored in `vendor/katex/`, with the auto-render extension. Delimiters: `$...$` inline, `$$...$$` display.
- **Charts:** D3 v7, vendored in `vendor/d3/d3.min.js`. All charts are custom SVG built with D3 (no Plotly, no Chart.js).
- **Fonts:** JetBrains Mono (OFL), self-hosted woff2 in `assets/fonts/`. KaTeX keeps its own math fonts.
- **Run locally:** `python3 -m http.server 8000` from the repo root, then open `http://localhost:8000`.
- **Tests:** plain Node (no dependencies): `node tests/bs.test.mjs`.
- Later phases will add a Python engine (`engine/`) that precomputes data for Trade and Volatility as JSON. Not in Phase 1.

---

## 3. Standing rules (copy verbatim into `CLAUDE.md`)

```
# GreekLab: standing rules

- Static site: HTML + CSS + vanilla JS ES modules. No frameworks, no build step, no Streamlit.
- Charts: D3 (vendored). Math: KaTeX (vendored). Font: JetBrains Mono (self-hosted).
- Educational content (explanations, formulas, derivations) is authored by the team.
  Never add, rewrite or remove it. Flag suspected errors instead of editing.
- Every formula used in code must be covered by tests/bs.test.mjs
  (closed form vs finite differences, parity, reference values).
- Derivations are always complete, step by step, never "it can be shown".
  They live in collapsed <details class="derivation"> blocks.
- Design: minimal, monochrome, one accent color, generous whitespace, no chart junk.
- Writing style in UI text: short, precise, plain. No em dashes.
- Keep the codebase small: few files, no unnecessary abstraction.
- Units on every number: vega per vol point, theta per calendar day, rho per 1% rate.
```

---

## 4. Design system

**Feel:** a well-typeset technical manual meets a trading terminal. Sharp, minimal, monospace, lots of air.

**Tokens** (`assets/css/greeklab.css`, as CSS variables on `:root`):

| Token | Value | Use |
|---|---|---|
| `--bg` | `#FAFAF8` | page background |
| `--surface` | `#FFFFFF` | cards, derivation boxes |
| `--ink` | `#111111` | text, main curves |
| `--muted` | `#6B6B6B` | secondary text, axis labels |
| `--line` | `#E4E4E0` | borders, gridlines |
| `--accent` | `#2F5BEA` | links, active state, highlighted curve, sliders |
| `--pos` / `--neg` | `#1F8A4C` / `#C2362F` | P&L sign only (gains / losses) |

- **Typography:** JetBrains Mono everywhere. Body 15px, line-height 1.7. Headings same font, weight 700, tight letter-spacing (-0.02em). Landing title 88px desktop / 52px mobile.
- **Layout:** text column max 760px; charts may extend to 960px. 16px side gutter on mobile, no horizontal scroll.
- **Boxes:** 1px `--line` border, 2px radius max, no shadows.
- **Derivations:** `<details class="derivation">` with summary text `Derivation` (or a specific title). Collapsed by default. Inside: `--surface` background, 1px border, padding 20px. Math renders inside.
- **Charts:**
  - White background, light gridlines (`--line`), axis labels in `--muted` 12px.
  - Direct labels at the end of each curve instead of a legend box.
  - Series that differ by time to expiry use a sequential gray ramp: longest maturity lightest, shortest darkest, so convergence toward expiry reads visually. The hovered or selected series switches to `--accent`.
  - Hover: vertical crosshair plus a readout listing each visible series' value at that x.
  - Smooth transitions (250ms) when sliders move. Responsive SVG via `viewBox`.
- No icons except simple arrows (→). No emojis. No gradients.

---

## 5. Repository structure

```
greeklab/
├── index.html                 # landing page
├── explore/
│   ├── index.html             # strategy catalogue
│   └── long-call.html         # Phase 1 reference strategy page
├── price/index.html           # placeholder
├── trade/index.html           # placeholder
├── volatility/index.html      # placeholder
├── assets/
│   ├── css/greeklab.css
│   ├── fonts/                 # JetBrains Mono woff2
│   └── js/
│       ├── bs.js              # Black-Scholes math: prices, Greeks, normal cdf/pdf
│       ├── legs.js            # strategy = list of legs; aggregate price and Greeks
│       ├── charts.js          # D3 chart components (payoff chart, Greek chart)
│       └── ui.js              # header injection, parameter panel, sliders, KaTeX render
├── vendor/
│   ├── d3/d3.min.js
│   └── katex/                 # katex.min.js, katex.min.css, fonts/, contrib/auto-render.min.js
├── tests/bs.test.mjs
├── docs/build-brief.md        # this file
├── CLAUDE.md
└── README.md                  # what GreekLab is, how to run, how to test
```

Shared header (logo `GreekLab` + nav: Explore · Price · Trade · Volatility) is injected by `ui.js` on every page, with the current section highlighted.

---

## 6. Landing page (`index.html`)

Top to bottom, centered, lots of whitespace:

1. **`GreekLab`** in very large type.
2. Slogan directly under it, `--muted`: **"The options desk, explained."**
   (Alternates the team may swap in: "Learn the Greeks. Price the option. Trade the strategy." / "Options, from first principles." / "Every option, explained.")
3. Four section cards in a 2×2 grid (1 column on mobile). Each card: number (`01`), name, one-liner from Section 1, status tag (`live` in accent for Explore, `in progress` muted for the others), arrow `→`. Whole card clickable. Hover: border turns `--accent`.
4. Short line: **"Built by students, for students and professionals heading into options trading."**
5. Authors block, small:
   `Piero Pelosi · Romain Almeida · Isabella Lai`
   `UC Berkeley MFE '27 · Under the supervision of Prof. Dmitry Livdan`

No footer clutter.

---

## 7. Placeholder pages (Price, Trade, Volatility)

Each shows the section title, its one-liner, a `in progress` tag, and the planned chapter list below (plain list, muted). This makes the roadmap visible.

**Price:** Black-Scholes from the PDE · Risk-neutral pricing · Binomial trees and convergence · Finite differences (explicit, implicit, Crank-Nicolson, stability) · Monte Carlo (convergence, antithetic and control variates) · Greeks by simulation (finite differences, pathwise, likelihood ratio) · Fourier pricing and the Heston model · Exotics: digitals, barriers, Asians.

**Trade:** Strategy builder (legs, strikes, maturities, rolling rules, capital, underlying) · Historical backtests on real option data · When it pays and when it doesn't: performance by market regime · P&L attribution by Greek · Delta hedging in practice · Event studies (2008, 2015, 2018, 2020, 2022).

**Volatility:** Implied volatility from prices · Smile, skew and term structure · Fitting a surface (SVI) · No-arbitrage checks (butterfly and calendar) · Local volatility (Dupire) · Realized vs implied, the variance risk premium · Variance swaps and their replication · Trading your surface against the market's: rich and cheap.

---

## 8. Explore catalogue (`explore/index.html`)

Grouped list. Only **Long Call** is a live link in Phase 1; every other entry is shown muted with `in progress`.

- **Bullish:** Long Call · Short Put · Bull Call Spread · Bull Put Spread · Call Backspread · Covered Call · Protective Put · Collar · Long Synthetic · Risk Reversal
- **Bearish:** Long Put · Short Call · Bear Put Spread · Bear Call Spread · Put Backspread · Short Synthetic
- **Neutral and volatility:** Long Straddle · Short Straddle · Long Strangle · Short Strangle · Long Guts · Short Guts · Long Call Butterfly · Short Call Butterfly · Long Put Butterfly · Short Put Butterfly · Iron Butterfly · Iron Condor · Call Ratio Spread · Put Ratio Spread · Call Calendar · Put Calendar · Double Calendar · Diagonal
- **Flow desk structures:** Put Spread Collar · Seagull
- **Light exotics:** Digital (cash-or-nothing) · Barrier (knock-in, knock-out) · Asian

Each entry shows a tiny payoff sparkline (SVG, generated from `legs.js`) next to its name when the legs are defined; for Phase 1 define legs for Long Call only and leave the others without sparkline.

---

## 9. Strategy page template

Every strategy page follows this order. Build it for the Long Call so it becomes the template for all others.

1. **Header:** name, category tag (`bullish`), legs in one line (`+1 Call(K, T)`).
2. **Snapshot strip:** max gain · max loss · breakeven · exposure signs (`Δ +  Γ +  ν +  Θ −`).
3. **Parameter panel** (sticky under the header, compact): $S_0$, $K$, $\sigma$, $r$, $T$ (days). Defaults: $S_0=100$, $K=100$, $\sigma=20\%$, $r=4\%$, $T=91$ days. Every chart on the page reads from it and updates live.
4. **When to use it** (text).
5. **Payoff and P&L** (formulas + Chart A).
6. **Pricing** (formula + intuition + derivation).
7. **A useful identity** (lemma + derivation), used by every Greek.
8. **The Greeks:** Delta, Gamma, Vega, Theta, Rho. Each block: definition, closed form, what it means for this position, chart, derivation.
9. **Advanced Greeks** (one collapsed group): Vanna, Volga, Charm.
10. **Worked example** (table).
11. **Practical notes.**
12. **Related strategies.**

### Chart A: Payoff and P&L
- x: $S_T$ from $0.5K$ to $1.5K$. y: P&L.
- Series: P&L at expiry (ink, 2px); P&L today, i.e. $C(S,\tau)-C_0$ (accent).
- A **time slider** under the chart moves $\tau$ from $T$ to 0: the today curve visibly converges onto the expiry payoff.
- Markers: strike $K$, breakeven $K+C_0$, horizontal line at $-C_0$ labeled `max loss`.
- Fill above zero in `--pos` at 8% opacity, below in `--neg` at 8%.

### Greek chart (one per Greek)
- **View 1, vs spot** (default): x = $S$ from $0.6K$ to $1.4K$. Series = time to expiry: 3M, 1M, 1W, 1D (toggle chips; default 3M, 1M, 1W on). Gray ramp per Section 4.
- **View 2, vs time to expiry:** x = $\tau$ from 1Y to 0 (time flows left to right toward expiry). Series: ITM ($S=1.1K$), ATM ($S=K$), OTM ($S=0.9K$).
- A **vol slider** (5% to 80%) on each chart, defaulting to the panel's $\sigma$; a small `reset` link returns it to the panel value.
- A readout line under the chart: the Greek's value at the panel's $S_0$, in desk units.

---

## 10. Long Call: full page content (authored, reproduce exactly)

Conventions for the whole page: European call, non-dividend-paying stock, Black-Scholes model. $S$ spot, $K$ strike, $\tau=T-t$ time to expiry in years, $\sigma$ volatility, $r$ risk-free rate, $N$ the standard normal cdf and $N'(x)=\frac{1}{\sqrt{2\pi}}e^{-x^2/2}$ its density.

### 10.1 Header and snapshot

**Long Call** · `bullish` · `+1 Call(K, T)`

| Max gain | Max loss | Breakeven at expiry | Exposure |
|---|---|---|---|
| Unlimited | Premium paid, $C_0$ | $K + C_0$ | Δ + · Γ + · ν + · Θ − |

### 10.2 When to use it

You buy a call when you expect the underlying to rise and want that exposure with a loss capped at the premium you pay.

Compared with buying the stock, the call gives leverage, since the same capital controls more shares, and a floor on losses. The price of both is time decay: if the stock does not move enough, fast enough, the premium erodes.

A long call is also long volatility: it gains when implied volatility rises. It is cheapest to buy when implied volatility is low relative to the move you expect.

Choosing the strike: an in-the-money call behaves like the stock (delta close to 1, little time value); an out-of-the-money call is cheaper and more leveraged, but more likely to expire worthless.

### 10.3 Payoff and P&L

At expiry the call pays

$$\text{Payoff} = (S_T - K)^+ = \max(S_T - K,\,0).$$

Net of the premium $C_0$ paid at inception, the P&L at expiry is

$$\text{P\&L}_T = (S_T - K)^+ - C_0 .$$

- **Breakeven:** $S_T = K + C_0$.
- **Max loss:** $C_0$, when $S_T \le K$.
- **Max gain:** unlimited as $S_T$ rises.

*Note.* Strictly, the premium is paid today and the payoff received at $T$; including financing, the P&L is $(S_T-K)^+ - C_0e^{rT}$. The chart ignores financing for readability.

Before expiry the call is worth more than its intrinsic value $(S-K)^+$: the difference is its **time value**, which decays to zero at expiry. Move the time slider to watch the value curve converge onto the payoff.

<details class="derivation"><summary>Why the call is worth more than its intrinsic value</summary>

Compare two portfolios at time $t$:

- **A:** one call and cash $Ke^{-r\tau}$ invested at the risk-free rate.
- **B:** one share.

At expiry, A is worth $(S_T-K)^+ + K = \max(S_T, K) \ge S_T$, which is what B is worth. Since A is worth at least B in every state at $T$, absence of arbitrage requires the same today:

$$C + Ke^{-r\tau} \ge S \quad\Longrightarrow\quad C \ge S - Ke^{-r\tau}.$$

The call also has a non-negative payoff, so $C \ge 0$. Together:

$$C \ge \left(S - Ke^{-r\tau}\right)^+ \ge (S-K)^+ \quad \text{for } r \ge 0.$$

The second inequality holds because $Ke^{-r\tau} \le K$. So the call is always worth at least its intrinsic value, and the excess is time value.

*Consequence.* An American call on a non-dividend-paying stock should never be exercised early: exercising yields $S-K$, while selling it yields at least $S-Ke^{-r\tau} \ge S-K$. Its price therefore equals the European price.
</details>

### 10.4 Pricing

The Black-Scholes price of a European call is

$$C = S\,N(d_1) - Ke^{-r\tau}N(d_2),$$

$$d_1 = \frac{\ln(S/K) + \left(r + \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}}, \qquad d_2 = \frac{\ln(S/K) + \left(r - \tfrac12\sigma^2\right)\tau}{\sigma\sqrt{\tau}} = d_1 - \sigma\sqrt{\tau}.$$

**How to read it.** The call is a claim on the stock, paid for with the strike, if exercised.

- $N(d_2)$ is the risk-neutral probability that the call finishes in the money, so $Ke^{-r\tau}N(d_2)$ is the present value of the strike you expect to pay.
- $S\,N(d_1)$ is the present value of the stock you expect to receive. $N(d_1)$ is also a probability of finishing in the money, but measured with the stock as numéraire, which is why it is larger than $N(d_2)$.

<details class="derivation"><summary>Derivation: the call price as a risk-neutral expectation</summary>

Under the risk-neutral measure $\mathbb{Q}$ the stock follows a geometric Brownian motion with drift $r$, so

$$S_T = S\exp\!\left(\left(r - \tfrac12\sigma^2\right)\tau + \sigma\sqrt{\tau}\,Z\right), \qquad Z \sim \mathcal{N}(0,1).$$

The price of the call is the discounted expected payoff:

$$C = e^{-r\tau}\,\mathbb{E}^{\mathbb{Q}}\!\left[(S_T-K)^+\right] = e^{-r\tau}\,\mathbb{E}^{\mathbb{Q}}\!\left[S_T\,\mathbf{1}_{\{S_T>K\}}\right] - Ke^{-r\tau}\,\mathbb{Q}(S_T>K).$$

**Exercise region.** Taking logs,

$$S_T > K \iff \ln(S/K) + \left(r-\tfrac12\sigma^2\right)\tau + \sigma\sqrt{\tau}\,Z > 0 \iff Z > -d_2 .$$

**Second term.** By symmetry of the normal distribution,

$$\mathbb{Q}(S_T>K) = \mathbb{Q}(Z>-d_2) = N(d_2).$$

**First term.** Write the expectation as an integral against the normal density:

$$e^{-r\tau}\,\mathbb{E}^{\mathbb{Q}}\!\left[S_T\,\mathbf{1}_{\{Z>-d_2\}}\right] = e^{-r\tau}\int_{-d_2}^{\infty} S\,e^{\left(r-\frac12\sigma^2\right)\tau + \sigma\sqrt{\tau}\,z}\,\frac{e^{-z^2/2}}{\sqrt{2\pi}}\,dz = S\int_{-d_2}^{\infty} \frac{1}{\sqrt{2\pi}}\,e^{-\frac12\sigma^2\tau + \sigma\sqrt{\tau}\,z - \frac12 z^2}\,dz .$$

Complete the square in the exponent:

$$-\tfrac12 z^2 + \sigma\sqrt{\tau}\,z - \tfrac12\sigma^2\tau = -\tfrac12\left(z - \sigma\sqrt{\tau}\right)^2 .$$

Substituting $u = z - \sigma\sqrt{\tau}$:

$$S\int_{-d_2-\sigma\sqrt{\tau}}^{\infty} \frac{1}{\sqrt{2\pi}}\,e^{-u^2/2}\,du = S\,\big[1 - N(-d_2-\sigma\sqrt{\tau})\big] = S\,N(d_2+\sigma\sqrt{\tau}) = S\,N(d_1).$$

Putting both terms together:

$$C = S\,N(d_1) - Ke^{-r\tau}N(d_2). \qquad\blacksquare$$

*The same price solves the Black-Scholes PDE; that route is covered in the Price section.*
</details>

### 10.5 A useful identity

Every Greek derivation below uses one identity:

$$S\,N'(d_1) = Ke^{-r\tau}\,N'(d_2).$$

It also gives the partial derivatives of $d_1$ and $d_2$ that we reuse:

$$\frac{\partial d_1}{\partial S} = \frac{\partial d_2}{\partial S} = \frac{1}{S\sigma\sqrt{\tau}}, \qquad d_1 - d_2 = \sigma\sqrt{\tau}.$$

<details class="derivation"><summary>Derivation</summary>

Start from the density at $d_2 = d_1 - \sigma\sqrt{\tau}$:

$$N'(d_2) = \frac{1}{\sqrt{2\pi}}e^{-(d_1-\sigma\sqrt{\tau})^2/2} = \frac{1}{\sqrt{2\pi}}e^{-d_1^2/2}\,e^{d_1\sigma\sqrt{\tau}}\,e^{-\frac12\sigma^2\tau} = N'(d_1)\,e^{d_1\sigma\sqrt{\tau} - \frac12\sigma^2\tau}.$$

By definition of $d_1$, $\;d_1\sigma\sqrt{\tau} = \ln(S/K) + \left(r+\tfrac12\sigma^2\right)\tau$, so

$$d_1\sigma\sqrt{\tau} - \tfrac12\sigma^2\tau = \ln(S/K) + r\tau .$$

Hence

$$N'(d_2) = N'(d_1)\,\frac{S}{K}\,e^{r\tau} \quad\Longrightarrow\quad Ke^{-r\tau}N'(d_2) = S\,N'(d_1). \qquad\blacksquare$$

For the derivatives in $S$: $d_1$ and $d_2$ depend on $S$ only through $\ln(S/K)/(\sigma\sqrt{\tau})$, whose derivative is $1/(S\sigma\sqrt{\tau})$.
</details>

### 10.6 The Greeks

Quoting conventions used on this page and in the readouts: **vega per vol point** (divide $\partial C/\partial\sigma$ by 100), **theta per calendar day** (divide by 365), **rho per 1% rate** (divide by 100).

---

#### Delta, $\Delta$

**Definition.** Sensitivity of the price to the spot: $\Delta = \dfrac{\partial C}{\partial S}$.

$$\boxed{\Delta_{\text{call}} = N(d_1)}$$

**What it means.** Delta is the number of shares that replicate the call locally, so it is also the hedge ratio: to hedge one long call, sell $\Delta$ shares. It lies between 0 and 1. At the money it is slightly above $\tfrac12$, because $d_1 = \left(\frac{r}{\sigma}+\frac{\sigma}{2}\right)\sqrt{\tau} > 0$ when $S=K$. As expiry approaches, delta sharpens into a step: it tends to 1 if $S>K$ and to 0 if $S<K$. Higher volatility flattens the curve, since a far strike becomes more reachable.

<details class="derivation"><summary>Derivation</summary>

Differentiate $C = S\,N(d_1) - Ke^{-r\tau}N(d_2)$ with respect to $S$, using the product rule on the first term:

$$\Delta = \frac{\partial C}{\partial S} = N(d_1) + S\,N'(d_1)\frac{\partial d_1}{\partial S} - Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial S}.$$

Since $\dfrac{\partial d_1}{\partial S} = \dfrac{\partial d_2}{\partial S} = \dfrac{1}{S\sigma\sqrt{\tau}}$:

$$\Delta = N(d_1) + \frac{1}{S\sigma\sqrt{\tau}}\Big[S\,N'(d_1) - Ke^{-r\tau}N'(d_2)\Big].$$

By the identity, $S\,N'(d_1) = Ke^{-r\tau}N'(d_2)$, so the bracket is zero:

$$\Delta = N(d_1). \qquad\blacksquare$$

*Bonus.* By put-call parity, $P = C - S + Ke^{-r\tau}$. Differentiating with respect to $S$:

$$\Delta_{\text{put}} = N(d_1) - 1.$$
</details>

---

#### Gamma, $\Gamma$

**Definition.** Sensitivity of delta to the spot: $\Gamma = \dfrac{\partial^2 C}{\partial S^2} = \dfrac{\partial \Delta}{\partial S}$.

$$\boxed{\Gamma = \frac{N'(d_1)}{S\sigma\sqrt{\tau}}}$$

**What it means.** Gamma measures how fast delta changes. A long call is long gamma: once delta-hedged, the position gains from moves in either direction, approximately $\tfrac12\Gamma(\delta S)^2$. Gamma peaks around the strike and, near the money, explodes as expiry approaches: short-dated at-the-money options have the most convexity. Calls and puts with the same strike and maturity have the same gamma.

<details class="derivation"><summary>Derivation</summary>

Differentiate $\Delta = N(d_1)$ with respect to $S$ by the chain rule:

$$\Gamma = \frac{\partial N(d_1)}{\partial S} = N'(d_1)\,\frac{\partial d_1}{\partial S} = N'(d_1)\cdot\frac{1}{S\sigma\sqrt{\tau}} = \frac{N'(d_1)}{S\sigma\sqrt{\tau}}. \qquad\blacksquare$$

Since $\Delta_{\text{put}} = N(d_1) - 1$ differs from $\Delta_{\text{call}}$ by a constant, the put has the same gamma.
</details>

---

#### Vega, $\nu$

**Definition.** Sensitivity of the price to volatility: $\nu = \dfrac{\partial C}{\partial \sigma}$.

$$\boxed{\nu = S\sqrt{\tau}\,N'(d_1)}$$

**What it means.** A long call gains when implied volatility rises. Vega is largest near the money and grows with $\sqrt{\tau}$: unlike gamma, it is the long-dated options that carry the most vega. Quoted per vol point, $\nu/100$ is the price change for a one-point rise in implied volatility (for example from 20% to 21%).

<details class="derivation"><summary>Derivation</summary>

Both $d_1$ and $d_2$ depend on $\sigma$. Differentiate:

$$\nu = \frac{\partial C}{\partial \sigma} = S\,N'(d_1)\frac{\partial d_1}{\partial \sigma} - Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial \sigma}.$$

By the identity, $Ke^{-r\tau}N'(d_2) = S\,N'(d_1)$, so

$$\nu = S\,N'(d_1)\left(\frac{\partial d_1}{\partial \sigma} - \frac{\partial d_2}{\partial \sigma}\right) = S\,N'(d_1)\,\frac{\partial (d_1-d_2)}{\partial \sigma}.$$

Since $d_1 - d_2 = \sigma\sqrt{\tau}$, its derivative with respect to $\sigma$ is $\sqrt{\tau}$:

$$\nu = S\sqrt{\tau}\,N'(d_1). \qquad\blacksquare$$
</details>

---

#### Theta, $\Theta$

**Definition.** Sensitivity of the price to the passage of time: $\Theta = \dfrac{\partial C}{\partial t} = -\dfrac{\partial C}{\partial \tau}$.

$$\boxed{\Theta = -\frac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(d_2)}$$

**What it means.** Theta is the cost of holding the option one more day, everything else equal; for a call on a non-dividend-paying stock it is always negative. At the money, the decay accelerates as expiry approaches. Theta is the price of gamma: the Black-Scholes PDE links the two, so a delta-hedged long call pays theta every day and earns it back only if the stock moves enough.

<details class="derivation"><summary>Derivation</summary>

Differentiate $C$ with respect to $\tau$. The discount factor also depends on $\tau$:

$$\frac{\partial C}{\partial \tau} = S\,N'(d_1)\frac{\partial d_1}{\partial \tau} - Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial \tau} + rKe^{-r\tau}N(d_2).$$

By the identity, the first two terms combine:

$$\frac{\partial C}{\partial \tau} = S\,N'(d_1)\,\frac{\partial (d_1-d_2)}{\partial \tau} + rKe^{-r\tau}N(d_2).$$

Since $d_1 - d_2 = \sigma\sqrt{\tau}$, $\;\dfrac{\partial (d_1-d_2)}{\partial \tau} = \dfrac{\sigma}{2\sqrt{\tau}}$. Therefore

$$\frac{\partial C}{\partial \tau} = \frac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} + rKe^{-r\tau}N(d_2),$$

and, because $\tau = T - t$,

$$\Theta = \frac{\partial C}{\partial t} = -\frac{\partial C}{\partial \tau} = -\frac{S\sigma\,N'(d_1)}{2\sqrt{\tau}} - rKe^{-r\tau}N(d_2). \qquad\blacksquare$$

*Check with the PDE.* The Black-Scholes PDE states $\Theta + \tfrac12\sigma^2S^2\Gamma + rS\Delta - rC = 0$. Substituting the closed forms:

$$\tfrac12\sigma^2S^2\Gamma = \tfrac12\sigma^2S^2\frac{N'(d_1)}{S\sigma\sqrt{\tau}} = \frac{S\sigma N'(d_1)}{2\sqrt{\tau}}, \qquad rS\Delta - rC = rS N(d_1) - r\big[SN(d_1) - Ke^{-r\tau}N(d_2)\big] = rKe^{-r\tau}N(d_2).$$

Both terms cancel exactly against $\Theta$, as they must.
</details>

---

#### Rho, $\rho$

**Definition.** Sensitivity of the price to the risk-free rate: $\rho = \dfrac{\partial C}{\partial r}$.

$$\boxed{\rho = K\tau\,e^{-r\tau}N(d_2)}$$

**What it means.** A higher rate lowers the present value of the strike you will pay, so the call gains. Rho is small for short-dated options and matters mainly for long-dated ones (LEAPS). Quoted per 1% rate, $\rho/100$.

<details class="derivation"><summary>Derivation</summary>

Both $d_1$ and $d_2$ depend on $r$, with $\dfrac{\partial d_1}{\partial r} = \dfrac{\partial d_2}{\partial r} = \dfrac{\sqrt{\tau}}{\sigma}$. Differentiate, including the discount factor:

$$\rho = \frac{\partial C}{\partial r} = S\,N'(d_1)\frac{\partial d_1}{\partial r} - Ke^{-r\tau}N'(d_2)\frac{\partial d_2}{\partial r} + K\tau e^{-r\tau}N(d_2).$$

By the identity, the first two terms cancel:

$$\frac{\sqrt{\tau}}{\sigma}\Big[S\,N'(d_1) - Ke^{-r\tau}N'(d_2)\Big] = 0,$$

which leaves

$$\rho = K\tau\,e^{-r\tau}N(d_2). \qquad\blacksquare$$
</details>

---

### 10.7 Advanced Greeks (collapsed group: "Second-order Greeks: vanna, volga, charm")

These are what a volatility desk watches once delta, gamma and vega are hedged.

#### Vanna

**Definition.** $\text{vanna} = \dfrac{\partial \Delta}{\partial \sigma} = \dfrac{\partial \nu}{\partial S}$.

$$\boxed{\text{vanna} = -\frac{N'(d_1)\,d_2}{\sigma}}$$

**What it means.** How delta moves when volatility moves, or equivalently how vega moves with the spot. It matters whenever spot and volatility move together, as they do for equity indices (volatility rises when the market falls).

<details class="derivation"><summary>Derivation</summary>

First compute $\partial d_1/\partial\sigma$. Write $d_1 = \dfrac{\ln(S/K) + r\tau}{\sigma\sqrt{\tau}} + \dfrac{\sigma\sqrt{\tau}}{2}$. Then

$$\frac{\partial d_1}{\partial \sigma} = -\frac{\ln(S/K) + r\tau}{\sigma^2\sqrt{\tau}} + \frac{\sqrt{\tau}}{2} = -\frac{1}{\sigma}\left(d_1 - \frac{\sigma\sqrt{\tau}}{2}\right) + \frac{\sqrt{\tau}}{2} = -\frac{d_1 - \sigma\sqrt{\tau}}{\sigma} = -\frac{d_2}{\sigma}.$$

Then, by the chain rule on $\Delta = N(d_1)$:

$$\text{vanna} = \frac{\partial N(d_1)}{\partial \sigma} = N'(d_1)\frac{\partial d_1}{\partial \sigma} = -\frac{N'(d_1)\,d_2}{\sigma}. \qquad\blacksquare$$
</details>

#### Volga (vomma)

**Definition.** $\text{volga} = \dfrac{\partial \nu}{\partial \sigma} = \dfrac{\partial^2 C}{\partial \sigma^2}$.

$$\boxed{\text{volga} = \nu\,\frac{d_1 d_2}{\sigma}}$$

**What it means.** The convexity of the price in volatility. It is close to zero at the money and positive for out-of-the-money options: a long out-of-the-money call gains more from large volatility moves than a linear vega would suggest.

<details class="derivation"><summary>Derivation</summary>

Differentiate $\nu = S\sqrt{\tau}\,N'(d_1)$ with respect to $\sigma$. The density satisfies $N''(x) = -x\,N'(x)$, so

$$\text{volga} = S\sqrt{\tau}\,N''(d_1)\frac{\partial d_1}{\partial \sigma} = S\sqrt{\tau}\,\big(-d_1N'(d_1)\big)\left(-\frac{d_2}{\sigma}\right) = S\sqrt{\tau}\,N'(d_1)\,\frac{d_1d_2}{\sigma} = \nu\,\frac{d_1d_2}{\sigma}. \qquad\blacksquare$$

(The expression for $\partial d_1/\partial\sigma$ is derived under vanna.)
</details>

#### Charm

**Definition.** Change of delta with the passage of time: $\text{charm} = \dfrac{\partial \Delta}{\partial t}$.

$$\boxed{\text{charm} = -N'(d_1)\,\frac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}}$$

**What it means.** Charm tells a hedger how much delta will drift overnight with no move in the spot. As expiry approaches, delta migrates toward 1 if $S>K$ and toward 0 if $S<K$; exactly at $S=K$ it tends to $\tfrac12$.

<details class="derivation"><summary>Derivation</summary>

Write $d_1 = \dfrac{\ln(S/K)}{\sigma\sqrt{\tau}} + \dfrac{(r+\frac12\sigma^2)\sqrt{\tau}}{\sigma}$ and differentiate with respect to $\tau$:

$$\frac{\partial d_1}{\partial \tau} = -\frac{\ln(S/K)}{2\sigma\tau^{3/2}} + \frac{r+\frac12\sigma^2}{2\sigma\sqrt{\tau}}.$$

Using $\ln(S/K) = d_1\sigma\sqrt{\tau} - \left(r+\tfrac12\sigma^2\right)\tau$:

$$\frac{\partial d_1}{\partial \tau} = -\frac{d_1}{2\tau} + \frac{r+\frac12\sigma^2}{2\sigma\sqrt{\tau}} + \frac{r+\frac12\sigma^2}{2\sigma\sqrt{\tau}} = \frac{2\left(r+\frac12\sigma^2\right)\tau - d_1\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}.$$

Since $d_1\sigma\sqrt{\tau} = d_2\sigma\sqrt{\tau} + \sigma^2\tau$, the numerator simplifies to $2r\tau - d_2\sigma\sqrt{\tau}$:

$$\frac{\partial d_1}{\partial \tau} = \frac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}.$$

Finally, since $\tau = T-t$:

$$\text{charm} = \frac{\partial N(d_1)}{\partial t} = -N'(d_1)\frac{\partial d_1}{\partial \tau} = -N'(d_1)\,\frac{2r\tau - d_2\,\sigma\sqrt{\tau}}{2\tau\,\sigma\sqrt{\tau}}. \qquad\blacksquare$$
</details>

### 10.8 Worked example

$S=100$, $K=100$, $\tau=0.25$ (3 months), $\sigma=20\%$, $r=4\%$.

| Quantity | Formula | Value | Desk units |
|---|---|---|---|
| $d_1$, $d_2$ | | 0.1500, 0.0500 | |
| $N(d_1)$, $N(d_2)$ | | 0.5596, 0.5199 | |
| Call price $C_0$ | $SN(d_1)-Ke^{-r\tau}N(d_2)$ | 4.4852 | |
| Breakeven | $K+C_0$ | 104.49 | |
| Delta | $N(d_1)$ | 0.5596 | |
| Gamma | $N'(d_1)/(S\sigma\sqrt\tau)$ | 0.0394 | per 1 of spot |
| Vega | $S\sqrt\tau N'(d_1)$ | 19.7240 | 0.1972 per vol point |
| Theta | see above | −9.9486 per year | −0.0273 per day |
| Rho | $K\tau e^{-r\tau}N(d_2)$ | 12.8691 | 0.1287 per 1% rate |
| Vanna | $-N'(d_1)d_2/\sigma$ | −0.0986 | |
| Volga | $\nu d_1d_2/\sigma$ | 0.7396 | |
| Charm | see above | −0.1183 per year | −0.0003 per day |

**In words.** The call costs 4.49. If the stock rises by 1, the call gains about 0.56 (delta), and its delta rises by about 0.04 (gamma). One point of implied volatility is worth about 0.20; each day that passes costs about 0.027. The stock must end above 104.49 for the trade to make money at expiry.

### 10.9 Practical notes

- **Implied volatility crush.** Implied volatility often falls sharply after an event (earnings, a central bank decision). A call bought before the event can lose money even if the stock rises, because the fall in vega value outweighs the gain from delta.
- **Early exercise.** On a non-dividend-paying stock, an American call is worth the same as a European call (see the first derivation). With dividends, early exercise just before an ex-dividend date can be optimal.
- **Dividends.** With a continuous dividend yield $q$, replace $S$ by $Se^{-q\tau}$ in the price and $r$ by $r-q$ in $d_1$ and $d_2$. Delta becomes $e^{-q\tau}N(d_1)$.
- **Costs.** Bid-ask spreads on options are wide relative to their price, especially out of the money. Breakevens on screen ignore them.

### 10.10 Related strategies

- **Long Put**: the mirror image; by put-call parity, $P = C - S + Ke^{-r\tau}$.
- **Bull Call Spread**: sell a higher-strike call to cheapen the trade, capping the upside.
- **Protective Put**: long stock plus long put is worth the same as a long call plus a zero-coupon bond paying $K$ at expiry (put-call parity).
- **Covered Call**: the opposite view on upside volatility.

---

## 11. Math engine and tests

### `assets/js/bs.js` (pure functions, no DOM)

- `normCdf(x)`, `normPdf(x)`. Implement `normCdf` with double-precision accuracy (absolute error below 1e-14), for example Hart's algorithm as given in Graeme West, *Better approximations to cumulative normal functions* (2005). Do not use the Abramowitz-Stegun 7.1.26 approximation (error 1e-7 is not enough for finite-difference tests).
- `d1d2(S, K, tau, sigma, r)`.
- `price(type, S, K, tau, sigma, r)` for `type` in `call | put`.
- `greeks(type, S, K, tau, sigma, r)` returning `{delta, gamma, vega, theta, rho, vanna, volga, charm}` in raw units (per unit of spot, per unit of σ, per year, per unit of r).
- `toDesk(greeks)` converting to desk units: vega/100, theta/365, rho/100, charm/365.
- Handle `tau → 0` safely: at `tau = 0` return intrinsic value and limiting Greeks (delta 0, ½ or 1; others 0) without NaN.

### `assets/js/legs.js`

- A strategy is `{name, legs: [{type, side, K, T, qty}]}`, plus optional `{stock: qty}` for stock legs.
- `strategyPrice(strategy, S, sigma, r, t)` and `strategyGreeks(...)` sum over legs (Greeks are additive).
- `payoffAtExpiry(strategy, ST)`.
- Define `LONG_CALL = {name: 'Long Call', legs: [{type: 'call', side: +1, K: 100, T: 0.25, qty: 1}]}`.

### `tests/bs.test.mjs` (run with `node tests/bs.test.mjs`, must all pass)

1. **Reference values.** With $S=K=100$, $\tau=0.25$, $\sigma=0.2$, $r=0.04$, check (tolerance 1e-4): $C=4.4852$, $\Delta=0.5596$, $\Gamma=0.039448$, $\nu=19.7240$, $\Theta=-9.9486$, $\rho=12.8691$, vanna $=-0.098620$, volga $=0.739649$, charm $=-0.118344$.
2. **Finite differences.** For a grid of $S \in \{70, 90, 100, 110, 130\}$, $\tau \in \{0.02, 0.25, 1\}$, $\sigma \in \{0.1, 0.3, 0.6\}$: every closed-form Greek matches a central finite difference of the price (or of delta and vega for the second-order Greeks) to a relative tolerance of 1e-5.
3. **Put-call parity.** $C - P = S - Ke^{-r\tau}$ to 1e-10.
4. **Identity.** $S N'(d_1) = Ke^{-r\tau}N'(d_2)$ to 1e-10.
5. **PDE.** $\Theta + \tfrac12\sigma^2S^2\Gamma + rS\Delta - rC = 0$ to 1e-8.
6. **No-arbitrage bounds.** $(S-Ke^{-r\tau})^+ \le C \le S$ on the grid.

---

## 12. Out of scope for Phase 1

- Any strategy page other than Long Call (catalogue entries only).
- Content of Price, Trade and Volatility (placeholders only).
- Real market data, the Python engine, backtests.
- Dark mode, search, user accounts, deployment.

---

## 13. Acceptance checklist

- [ ] `python3 -m http.server` serves the site; all pages load with no console errors.
- [ ] Landing page matches Section 6; all four cards link correctly.
- [ ] Header nav on every page, current section highlighted.
- [ ] Long Call page contains every block of Section 10, in order, text and math exactly as written.
- [ ] Every derivation is collapsed by default and renders correctly when expanded.
- [ ] Parameter panel updates every chart live; time slider makes the value curve converge to the payoff.
- [ ] Each Greek chart has both views (vs spot, vs time), maturity toggles, vol slider, readout in desk units.
- [ ] Readouts with default parameters match the worked example table.
- [ ] `node tests/bs.test.mjs` passes.
- [ ] Layout works at 1280px and up (sanity check at 1440px) with no horizontal scroll.
- [ ] `CLAUDE.md` and `README.md` exist.
