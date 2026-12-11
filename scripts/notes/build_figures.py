"""The data of Isabella Lai's ten figures, rebuilt natively (assets/js/note-figures.js): the seven
of her box-spread note (volatility/box-spreads.html) from GreekLab's own SPX snapshot (15:45 New
York) of 29 Aug 2025; then the three of her KDE note from the Trade engine (kde_inputs.mjs).

  ../greeklab-data/.venv/bin/python scripts/notes/build_figures.py

Reads ../greeklab-data/raw/spx/<date>.parquet (the Trade pipeline's snapshots) and FRED CSVs
(DGS1MO, DGS3MO, DGS6MO, DGS1, SP500; downloaded once with Python's default client, cached in
../greeklab-data/work/). Writes _gen/notes/box-<figure>.json: derived values only (discounts,
rates, spreads in bp, residuals, forwards); the page draws pair-density from box-discount-and-rate
and computes every density with assets/js/kde.js. The one exception is box-daily-paths.json:
one call/put pair's daily bid and ask at one strike over one month, as the note's first figure.

Her definitions (sections 05 to 07): standard SPX (AM, 100-multiplier) contracts, positive bids,
uncrossed quotes (ask >= bid), strikes within 10% of the index, a call and a put at each strike.
Synthetic bid and ask lo = C_bid - P_ask, hi = C_ask - P_bid; box bid and ask lo_L - hi_H and
hi_L - lo_H; pairs at least 100 points wide with 0 < B_bid <= B_ask. Premium settles the next
business day after the quote date, exercise cash the next business day after the fixing;
financing tau_c = ACT/365F between those cash dates, carry tau_s = calendar days quote date to
fixing / 365.
"""
import json
import subprocess
import math
import sys
import urllib.request
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import linprog

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'trade'))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vol'))
import build_surface as B  # noqa: E402  (the Trade pipeline: time to expiry, call flag)
import build_days as V  # noqa: E402  (spot_proxy: the Trade pipeline's index at the snapshot)
import config as C  # noqa: E402

OUT = C.REPO / '_gen' / 'notes'
DAY = '2025-08-29'
AM = ['2025-09-19', '2025-10-17', '2025-11-21', '2025-12-19']   # her four AM fixings
NOV = '2025-11-21'
STRIKE = 6500.0                                                 # daily-paths strike
PATH_FROM = '2025-08-04'
BAND, MIN_WIDTH = 0.10, 100.0
FRED = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id={}'
ZERO = [('DGS1MO', 1), ('DGS3MO', 3), ('DGS6MO', 6), ('DGS1', 12)]   # series, months
SNAP = 'Databento OPRA.PILLAR cbbo-1m, GreekLab snapshot at 15:45 New York (SPX root: AM-settled standard monthlies)'
CAL = json.loads((C.WORK / 'spx-calendar.json').read_text())
CLOSED = set(CAL['closed'])

# Her stated values (volatility/box-spreads.html), for comparison next to ours
HER = {
    'cash_close': 6460.26, 'nov_strikes': 192, 'nov_pairs': 15390, 'residual_range': [-0.324, 0.246],
    'table': {'2025-09-19': dict(strikes=231, D=0.998773, F=6471.59, rate=2.2403, carry=3.0454),
              '2025-10-17': dict(strikes=220, D=0.994416, F=6490.70, rate=4.2582, carry=3.5016),
              '2025-11-21': dict(strikes=192, D=0.989702, F=6511.90, rate=4.5523, carry=3.4597),
              '2025-12-19': dict(strikes=170, D=0.986870, F=6527.93, rate=4.3460, carry=3.3957)},
    'range_sep': [-1.56, 11.14], 'range_nov': [3.47, 5.53]}


# ---------------------------------------------------------------------------
# Inputs

def fred(series):
    """{date: value} of a FRED series, cached outside the repo."""
    path = C.WORK / f'fred-{series}.csv'
    if not path.exists():
        path.write_text(urllib.request.urlopen(FRED.format(series), timeout=120).read().decode())
    rows = [line.split(',') for line in path.read_text().strip().split('\n')[1:]]
    return {d: float(v) for d, v in rows if v not in ('', '.')}


def next_business(d):
    d = date.fromisoformat(d) + timedelta(days=1)
    while d.weekday() >= 5 or d.isoformat() in CLOSED:
        d += timedelta(days=1)
    return d.isoformat()


def days_between(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def snapshot(day):
    """The day's quotes as the Trade pipeline reads them (a missing bid is 0)."""
    raw = pd.read_parquet(C.RAW / 'spx' / f'{day}.parquet')
    q = B.prepare(raw, date.fromisoformat(day), CAL['days'][day]['snapshot'], C.UNDERLYINGS['spx'], filtered=False)
    q['bid'] = q['bid'].fillna(0.0)
    return raw, q


def chain(q, expiry, S):
    """Her filters: SPX root, positive bids, uncrossed, |K/S - 1| <= 10%, call and put matched.
    Returns strikes and the synthetic bid and ask (lo, hi)."""
    g = q[(q['root'] == 'SPX') & (q['expiry'] == expiry) & (q['bid'] > 0) & (q['ask'] >= q['bid'])
          & ((q['strike'] / S - 1).abs() <= BAND)]
    c, p = g[g['call']].set_index('strike'), g[~g['call']].set_index('strike')
    k = c.index.intersection(p.index).sort_values()
    lo = (c.loc[k, 'bid'] - p.loc[k, 'ask']).values
    hi = (c.loc[k, 'ask'] - p.loc[k, 'bid']).values
    return k.values.astype(float), lo, hi


# ---------------------------------------------------------------------------
# Her methods (section 06), and the Gaussian KDE

def midpoint_fit(K, lo, hi):
    keep = np.isfinite(lo) & np.isfinite(hi) & (lo <= hi)
    k, y = K[keep], (lo[keep] + hi[keep]) / 2
    x = k - k.mean()
    D = -(x @ (y - y.mean())) / (x @ x)
    F = k.mean() + y.mean() / D
    return D, F, y - D * (F - k)


def parity_bounds(K, lo, hi):
    """Infima and suprema of h = 1/D and F over the lines K_i + h lo_i <= F <= K_i + h hi_i."""
    lower, upper = np.isfinite(lo), np.isfinite(hi)
    lhs = np.vstack((np.column_stack((lo[lower], -np.ones(lower.sum()))),
                     np.column_stack((-hi[upper], np.ones(upper.sum())))))
    rhs = np.r_[-K[lower], K[upper]]

    def minimum(cost):
        fit = linprog(cost, A_ub=lhs, b_ub=rhs, bounds=(0, None), method='highs')
        if fit.status == 2:
            raise ValueError('incompatible strike quotes')
        return -np.inf if fit.status == 3 else fit.fun

    return (minimum((1, 0)), -minimum((-1, 0))), (minimum((0, 1)), -minimum((0, -1)))


def pairs(K, lo, hi, tau_c):
    """Every strike pair at least MIN_WIDTH apart with 0 < B_bid <= B_ask: width, midpoint
    discount B/W, box rate log(W/B)/tau_c and the rate spread 1e4 log(B_ask/B_bid)/tau_c."""
    i, j = np.triu_indices(len(K), 1)
    W, bid, ask = K[j] - K[i], lo[i] - hi[j], hi[i] - lo[j]
    ok = (W >= MIN_WIDTH) & (bid > 0) & (bid <= ask)
    W, bid, ask = W[ok], bid[ok], ask[ok]
    mid = 0.5 * (bid + ask)
    return W, mid / W, np.log(W / mid) / tau_c, 1e4 * np.log(ask / bid) / tau_c


def rnd(a, d):
    return [round(float(v), d) if d else int(round(float(v))) for v in a]


def sig(v, n=5):
    return float(f'{float(v):.{n}g}')


def pct(v, d=4):
    return round(100 * float(v), d)


# ---------------------------------------------------------------------------
# The day

def expiry_rows(q, S, premium):
    rows = []
    for e in AM:
        K, lo, hi = chain(q, e, S)
        cash = next_business(e)
        tau_c, tau_s = days_between(premium, cash) / 365, days_between(DAY, e) / 365
        D, F, res = midpoint_fit(K, lo, hi)
        (h_lo, h_hi), (F_lo, F_hi) = parity_bounds(K, lo, hi)
        rows.append(dict(expiry=e, cash=cash, tau_c=tau_c, tau_s=tau_s, K=K, lo=lo, hi=hi, D=D, F=F, res=res,
                         rate=-math.log(D) / tau_c, carry=math.log(F / S) / tau_s,
                         r_lo=math.log(h_lo) / tau_c if h_lo > 0 else -math.inf,
                         r_hi=math.log(h_hi) / tau_c if math.isfinite(h_hi) else math.inf,
                         D_lo=1 / h_hi, D_hi=1 / h_lo if h_lo > 0 else math.inf, F_lo=F_lo, F_hi=F_hi,
                         b_lo=math.log(F_lo / S) / tau_s if F_lo > 0 else -math.inf,
                         b_hi=math.log(F_hi / S) / tau_s if math.isfinite(F_hi) else math.inf))
    return rows


def zero_curve(fr, premium):
    """FRED constant-maturity yields (bond-equivalent, in %) as continuously compounded zero
    rates: up to 6 months simple interest on 365 days, ln(1 + y tau) / tau; the 1-year
    semiannual, 2 ln(1 + y/2). Tenor days = 365 x months / 12. The benchmark discount between
    the box's cash dates: rates linear in days, the first held flat to the premium date."""
    pts = []
    for s, m in ZERO:
        y = fr[s][DAY] / 100
        tau = m / 12
        z = math.log(1 + y * tau) / tau if m <= 6 else 2 * math.log(1 + y / 2)
        pts.append(dict(series=s, months=m, days=round(365 * m / 12), tau=tau, bey=fr[s][DAY], z=z))
    dz = np.array([p['days'] for p in pts], float)
    zz = np.array([p['z'] for p in pts])
    p0 = days_between(DAY, premium)

    def discount(d):
        return math.exp(-float(np.interp(d, dz, zz)) * d / 365)

    def rate(d1, d2):   # days from the quote date of two cash dates, d1 < d2
        return math.log(discount(d1) / discount(d2)) / ((d2 - d1) / 365)

    return pts, p0, rate


def write(name, body):
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f'box-{name}.json'
    path.write_text(json.dumps(dict(figure=name, date=DAY, **body), separators=(',', ':')))
    print(f'{path.name}: {path.stat().st_size / 1e3:.1f} kB')


def main():
    raw, q = snapshot(DAY)
    S = V.spot_proxy(raw, DAY, CAL['days'][DAY]['snapshot'])
    closes = fred('SP500')
    fr = {s: fred(s) for s, _ in ZERO}
    premium = next_business(DAY)
    ex = expiry_rows(q, S, premium)
    nov = next(r for r in ex if r['expiry'] == NOV)
    W, Dp, Rp, SPb = pairs(nov['K'], nov['lo'], nov['hi'], nov['tau_c'])
    index_note = (f'S = {S:.2f}: the index at the snapshot as the Trade pipeline estimates it (parity forward of the '
                  f'shortest expiry with at least a day to go, scripts/vol/build_days.py spot_proxy); her S is the '
                  f'16:00 cash close, {closes[DAY]:.2f} (FRED SP500)')
    common = dict(expiry=NOV, snapshot='15:45 America/New_York', S=round(S, 2), premium_date=premium,
                  cash_date=nov['cash'], tau_c=round(nov['tau_c'], 6), tau_s=round(nov['tau_s'], 6))
    filters = (f'SPX root, bid > 0, ask >= bid, |K/S - 1| <= 10%, call and put matched; {index_note}')

    # 1. daily-paths: the November 6,500 call and put, and the index, 4 to 29 Aug 2025
    days = sorted(d for d in CAL['days'] if PATH_FROM <= d <= DAY)
    cols = {k: [] for k in ('call_bid', 'call_ask', 'put_bid', 'put_ask', 'index_close', 'index_1545')}
    for d in days:
        r, qd = snapshot(d)
        g = qd[(qd['root'] == 'SPX') & (qd['expiry'] == NOV) & (qd['strike'] == STRIKE)].set_index('type')
        for t, name in (('C', 'call'), ('P', 'put')):
            cols[f'{name}_bid'].append(round(float(g.loc[t, 'bid']), 2))
            cols[f'{name}_ask'].append(round(float(g.loc[t, 'ask']), 2))
        cols['index_close'].append(closes[d])
        cols['index_1545'].append(round(V.spot_proxy(r, d, CAL['days'][d]['snapshot']), 2))
    write('daily-paths', dict(
        expiry=NOV, strike=int(STRIKE), source=f'{SNAP}; index_close: FRED SP500 (S&P 500 daily close); index_1545: GreekLab parity estimate at the snapshot',
        note='Bid and ask in index points of the SPX November 21, 2025 6,500 call and put at each day\'s 15:45 snapshot (a missing bid is 0). index_close is the official 16:00 close; index_1545 the Trade pipeline\'s spot proxy at the snapshot (parity forward of the shortest expiry with at least a day to go).',
        counts=dict(days=len(days)), dates=days, **cols))

    # 2. discount-and-rate: pairwise D and box rate against width, with the midpoint-fit line
    wr = [int(W.min()), int(W.max())]
    pair_note = f'All {len(W)} November strike pairs with K_H - K_L >= 100 and 0 < B_bid <= B_ask, from the {len(nov["K"])} matched strikes ({filters}).'
    write('discount-and-rate', dict(
        common, source=SNAP,
        note=pair_note + ' Pairwise D = B_mid / W, box rate = log(W / B_mid) / tau_c in % (continuous, ACT/365F premium to exercise cash). fit: the equal-weight midpoint parity line (D = minus its slope) drawn flat across the widths.',
        counts=dict(strikes=len(nov['K']), pairs=len(W), her_strikes=HER['nov_strikes'], her_pairs=HER['nov_pairs']),
        stats=dict(fit_D=round(nov['D'], 6), fit_rate=pct(nov['rate']), her_fit_D=HER['table'][NOV]['D'], her_fit_rate=HER['table'][NOV]['rate'],
                   median_D=round(float(np.median(Dp)), 6), median_rate=pct(np.median(Rp))),
        fit=dict(width=wr, D=[round(nov['D'], 6)] * 2, rate=[pct(nov['rate'])] * 2),
        width=rnd(W, 0), D=rnd(Dp, 6), rate=[pct(v) for v in Rp]))

    # 3. width-and-kde: rate spread in bp against width, and its KDE
    write('width-and-kde', dict(
        common, source=SNAP,
        note=pair_note + ' spread_bp = 1e4 log(B_ask / B_bid) / tau_c.',
        counts=dict(pairs=len(W), her_pairs=HER['nov_pairs']),
        stats=dict(median_bp=round(float(np.median(SPb)), 2), min_bp=round(float(SPb.min()), 2), max_bp=round(float(SPb.max()), 2)),
        width=rnd(W, 0), spread_bp=rnd(SPb, 2)))

    # 4. parity-residuals: midpoint residuals against strike, and their KDE
    res = nov['res']
    write('parity-residuals', dict(
        common, source=SNAP,
        note=f'Residual = (C_mid - P_mid) - D (F - K) of the equal-weight midpoint parity fit, in index points, at each of the {len(nov["K"])} matched November strikes ({filters}).',
        counts=dict(strikes=len(nov['K']), her_strikes=HER['nov_strikes']),
        stats=dict(D=round(nov['D'], 6), F=round(nov['F'], 2), min=round(float(res.min()), 3), max=round(float(res.max()), 3),
                   sd=round(float(res.std(ddof=1)), 4), her_range=HER['residual_range']),
        strike=rnd(nov['K'], 0), residual=rnd(res, 4)))

    # 6. funding-curve: box rates by expiry, feasible ranges, forward financing, Treasury zero curve
    pts, p0, bench = zero_curve(fr, premium)
    off = lambda d: days_between(DAY, d)   # noqa: E731
    fwd = []
    for a, b in zip(ex, ex[1:]):
        tau = days_between(a['cash'], b['cash']) / 365
        fwd.append(dict(start=a['cash'], end=b['cash'], tau=round(tau, 6), rate=pct(math.log(a['D'] / b['D']) / tau),
                        benchmark=pct(bench(off(a['cash']), off(b['cash'])))))
    tau_grid = list(range(7, 366, 2))
    lim = lambda v: pct(v, 4) if math.isfinite(v) else None   # noqa: E731
    write('funding-curve', dict(
        source=f'{SNAP}; Treasury: FRED {", ".join(s for s, _ in ZERO)} (constant-maturity yields, {DAY})',
        note=(f'Per AM expiry, the equal-weight midpoint parity fit on all matched strikes ({filters}); rate = -log D / tau_c, % continuous, '
              f'tau_c = ACT/365F from premium ({premium}) to exercise cash. lo/hi: the feasible range from every strike\'s synthetic bid and ask '
              '(her parity_bounds LP, r = log h / tau_c). Forward financing log(D1/D2)/tau between consecutive cash dates. Zero curve: FRED bond-equivalent '
              'yields converted to continuous zero rates (<= 6M simple on 365 days, 1Y semiannual), linear in days, first rate held flat; '
              'benchmark = the curve\'s rate between the premium date and a cash date tau_c years later.'),
        premium_date=premium, S=round(S, 2),
        counts=dict(expiries=len(ex), strikes=[len(r['K']) for r in ex], her_strikes=[HER['table'][r['expiry']]['strikes'] for r in ex]),
        expiries=[dict(fixing=r['expiry'], cash=r['cash'], tau_c=round(r['tau_c'], 6), strikes=len(r['K']), D=round(r['D'], 6),
                       D_lo=round(r['D_lo'], 6), D_hi=round(r['D_hi'], 6) if math.isfinite(r['D_hi']) else None,
                       rate=pct(r['rate']), lo=lim(r['r_lo']), hi=lim(r['r_hi']),
                       benchmark=pct(bench(off(premium), off(r['cash']))),
                       her=dict(D=HER['table'][r['expiry']]['D'], rate=HER['table'][r['expiry']]['rate'])) for r in ex],
        her_ranges={'2025-09-19': HER['range_sep'], '2025-11-21': HER['range_nov']},
        forwards=fwd,
        zero=[dict(series=p['series'], tau=round(p['tau'], 6), days=p['days'], bey=p['bey'], z=pct(p['z'])) for p in pts],
        benchmark=dict(tau_c=[round(d / 365, 6) for d in tau_grid], rate=[pct(bench(p0, p0 + d)) for d in tau_grid])))

    # 7. tenor-and-index: SPX forward and annual carry by fixing
    write('tenor-and-index', dict(
        source=f'{SNAP}; index_close: FRED SP500',
        note=(f'Per AM fixing, F from the equal-weight midpoint parity fit ({filters}); carry = log(F / S) / tau_s, % continuous, tau_s = calendar days '
              'from the quote date to the fixing / 365. F_lo/F_hi and carry_lo/hi: the feasible range of her parity_bounds LP. carry_close uses the '
              '16:00 close instead of S, as she does. SPX only (no NDX or RUT here).'),
        S=round(S, 2), index_close=closes[DAY],
        counts=dict(expiries=len(ex), strikes=[len(r['K']) for r in ex]),
        expiries=[dict(fixing=r['expiry'], tau_s=round(r['tau_s'], 6), F=round(r['F'], 2), F_lo=round(r['F_lo'], 2), F_hi=round(r['F_hi'], 2),
                       carry=pct(r['carry']), carry_lo=lim(r['b_lo']), carry_hi=lim(r['b_hi']),
                       carry_close=pct(math.log(r['F'] / closes[DAY]) / r['tau_s']),
                       her=dict(F=HER['table'][r['expiry']]['F'], carry=HER['table'][r['expiry']]['carry'])) for r in ex]))

    for r in ex:
        print(f"{r['expiry']}: {len(r['K'])} strikes, D {r['D']:.6f}, F {r['F']:.2f}, rate {pct(r['rate'])}% "
              f"[{lim(r['r_lo'])}, {lim(r['r_hi'])}], carry {pct(r['carry'])}%")


if __name__ == '__main__':
    main()
    # The KDE note's inputs come from the Trade engine (JavaScript): its per-entry outcomes.
    subprocess.run(['node', str(Path(__file__).resolve().parent / 'kde_inputs.mjs')], check=True)
