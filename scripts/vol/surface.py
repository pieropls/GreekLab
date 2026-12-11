"""Reference implementation, in Python, of the pipeline of the volatility tutorial
(volatility/surface.html): quotes -> clean -> parity -> iv -> smiles -> svi -> arbitrage ->
surface -> localVol -> vix. assets/js/vol.js runs the same algorithms in the browser and
tests/vol.test.mjs checks it against the files written here.

  ../greeklab-data/.venv/bin/python scripts/vol/surface.py

Reads _gen/vol/spx-<date>-vols.json (scripts/vol/build_days.py: implied vols and relative
spreads, no raw quotes), rebuilds each quote's bid and ask from them, writes
_gen/vol/spx-<date>-vols-ref.json with every intermediate result at the page's default settings. Also checks the VIX code on
Cboe's published sample calculation (_gen/vol/cboe-vix-example.json).

Everything is deterministic and written to be mirrored line by line: plain sequential sums,
Hart's normal distribution (as assets/js/bs.js), Newton's method with bisection for implied
vols, Nelder-Mead with fixed starts and tolerances for the SVI fits.
"""
import json
import math
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[2]
GEN = REPO / '_gen' / 'vol'

DEFAULTS = dict(zeroBid=True, crossed=True, wide=True, wideMax=0.5, short=True, minDays=1, expiries='monthlies')
PARITY_BAND, MIN_PAIRS, D_RANGE = 0.10, 5, (0.8, 1.05)
SPREAD_FLOOR = 0.01           # points: floor of the spread of C - P in the parity weights
WIDTH_FLOOR = 1e-4            # vol: floor of the bid-ask width in the SVI weights
MIN_FIT = 8                   # quotes needed to fit an expiry
GRID_N = 201                  # points of the k grids of the arbitrage checks
SIGMA_FLOOR = 0.1             # SVI sigma at least this times the at-the-money sqrt(total variance)
SURF_M = [0.70 + 0.015 * i for i in range(41)]                                     # K/F
SURF_T = [x * x for x in (math.sqrt(7 / 365) + (math.sqrt(730 / 365) - math.sqrt(7 / 365)) * j / 29 for j in range(30))]
YEAR_MIN = 525600


def ssum(x):
    """Sequential sum (as a JavaScript loop), not numpy's pairwise one."""
    x = np.asarray(x, float)
    return float(np.cumsum(x)[-1]) if x.size else 0.0


# ---------------------------------------------------------------------------
# exp and log from +, -, *, / only (correctly rounded operations), written the same way in
# assets/js/vol.js, so that both pipelines are bit for bit identical: a Nelder-Mead fit then
# takes the same path in both. Accurate to about one unit in the last place.

LN2_HI, LN2_LO, INV_LN2 = 6.93147180369123816490e-01, 1.90821492927058770002e-10, 1.44269504088896338700e+00
SQRT2, SQRT1_2 = 1.4142135623730951, 0.7071067811865476


def xexp(x):
    if x != x:
        return math.nan
    if x > 709.7:
        return math.inf
    if x < -745.2:
        return 0.0
    n = math.floor(x * INV_LN2 + 0.5)
    r = (x - n * LN2_HI) - n * LN2_LO
    p = 1.0
    for k in range(13, 0, -1):
        p = 1 + r * p / k
    if n < -1000:
        return math.ldexp(math.ldexp(p, n + 600), -600)
    return math.ldexp(p, n)


def xlog(x):
    if not x > 0:
        return math.nan if x != 0 else -math.inf
    if x == math.inf:
        return math.inf
    m, e = x, 0
    while m >= SQRT2:
        m *= 0.5
        e += 1
    while m < SQRT1_2:
        m *= 2.0
        e -= 1
    s = (m - 1) / (m + 1)
    s2 = s * s
    p = 1 / 23
    for k in range(21, 0, -2):
        p = 1 / k + s2 * p
    return e * LN2_HI + (e * LN2_LO + 2 * s * p)


# ---------------------------------------------------------------------------
# Normal distribution and Black (as assets/js/bs.js)

def norm_cdf(x):
    a = abs(x)
    if a > 37:
        c = 0.0
    else:
        e = xexp(-0.5 * a * a)
        if a < 7.07106781186547:
            n = 3.52624965998911e-2 * a + 0.700383064443688
            n = n * a + 6.37396220353165
            n = n * a + 33.912866078383
            n = n * a + 112.079291497871
            n = n * a + 221.213596169931
            n = n * a + 220.206867912376
            d = 8.83883476483184e-2 * a + 1.75566716318264
            d = d * a + 16.064177579207
            d = d * a + 86.7807322029461
            d = d * a + 296.564248779674
            d = d * a + 637.333633378831
            d = d * a + 793.826512519948
            d = d * a + 440.413735824752
            c = e * n / d
        else:
            b = a + 0.65
            b = a + 4 / b
            b = a + 3 / b
            b = a + 2 / b
            b = a + 1 / b
            c = e / b / 2.506628274631
    return 1 - c if x > 0 else c


SQRT_2PI = math.sqrt(2 * math.pi)


def norm_pdf(x):
    return xexp(-0.5 * x * x) / SQRT_2PI


def black(F, K, tau, sigma, call):
    """Undiscounted Black price."""
    s = sigma * math.sqrt(tau)
    if not s > 0:
        return max(F - K, 0.0) if call else max(K - F, 0.0)
    d1 = (xlog(F / K) + 0.5 * s * s) / s
    d2 = d1 - s
    return F * norm_cdf(d1) - K * norm_cdf(d2) if call else K * norm_cdf(-d2) - F * norm_cdf(-d1)


def implied_vol(price, F, K, tau, D, call):
    """(vol, Newton steps). Newton's method from the inflection point sqrt(2|ln F/K| / tau),
    clamped to [0.05, 5], bisection on [0, 10] whenever a step leaves the bracket. NaN when the
    price is outside the no-arbitrage bounds (intrinsic, F or K) or needs a vol above 1000%."""
    t = price / D
    intrinsic = max(F - K, 0.0) if call else max(K - F, 0.0)
    upper = F if call else K
    if not (tau > 0 and t > intrinsic and t < upper):
        return math.nan, 0
    lo, hi = 0.0, 10.0
    if black(F, K, tau, hi, call) <= t:
        return math.nan, 0
    sq = math.sqrt(tau)
    x = min(max(math.sqrt(2 * abs(xlog(F / K)) / tau), 0.05), 5.0)
    for n in range(1, 101):
        p = black(F, K, tau, x, call) - t
        if p == 0:
            return x, n
        if p > 0:
            hi = x
        else:
            lo = x
        s = x * sq
        v = F * norm_pdf((xlog(F / K) + 0.5 * s * s) / s) * sq
        xn = x - p / v if v > 0 else math.nan
        if not (xn > lo and xn < hi):
            xn = 0.5 * (lo + hi)
        if abs(xn - x) < 1e-12:
            return xn, n
        x = xn
    return x, 100


# ---------------------------------------------------------------------------
# Stage 1: quotes

def quotes(day):
    """The day file holds no prices: each quote's mid is rebuilt from its implied vol (on its
    expiry's parity F and D), its bid and ask from its relative spread s = (ask - bid) / mid."""
    q, e = day['quotes'], day['expiries']
    ex = []
    for i in range(len(e['date'])):
        ex.append(dict(i=i, date=e['date'][i], root=e['root'][i], settle=e['settle'][i], tau=e['tau'][i], monthly=e['root'][i] == 'SPX'))
    n = len(q['e'])
    call = [c == 'C' for c in q['type']]
    K = [float(k) for k in q['strike']]
    bid, ask = [0.0] * n, [0.0] * n
    for i in range(n):
        x = q['e'][i]
        mid = e['D'][x] * black(e['F'][x], K[i], e['tau'][x], q['iv'][i], call[i])
        bid[i] = mid * (1 - q['s'][i] / 2)
        ask[i] = mid * (1 + q['s'][i] / 2)
    return dict(day=day, expiries=ex, n=n, e=q['e'], call=call, K=K, bid=bid, ask=ask)


# ---------------------------------------------------------------------------
# Stage 2: clean. The filters apply in this order; each counts the quotes it removes that no
# earlier filter removed.

FILTERS = ['zeroBid', 'crossed', 'wide', 'short']


def clean(Q, st):
    removed = {f: 0 for f in FILTERS}
    reason = [None] * Q['n']
    for i in range(Q['n']):
        b, a = Q['bid'][i], Q['ask'][i]
        tau = Q['expiries'][Q['e'][i]]['tau']
        if st['zeroBid'] and not b > 0:
            r = 'zeroBid'
        elif st['crossed'] and b >= a:
            r = 'crossed'
        elif st['wide'] and (a - b) > st['wideMax'] * 0.5 * (a + b):
            r = 'wide'
        elif st['short'] and tau * 365 < st['minDays']:
            r = 'short'
        else:
            r = None
        reason[i] = r
        if r:
            removed[r] += 1
    kept = [i for i in range(Q['n']) if reason[i] is None]
    return dict(reason=reason, removed=removed, kept=kept)


# ---------------------------------------------------------------------------
# Stage 3: parity. Per expiry, C - P = D (F - K) by weighted least squares (weights 1 / the
# spread of C - P) on the strikes within 10% of the forward: a first pass around the strike
# where |C - P| is smallest, a second around the forward of the first.

def wls(K, y, w):
    sw = ssum(w)
    kc = ssum(w * K) / sw
    yc = ssum(w * y) / sw
    b = ssum(w * (K - kc) * (y - yc)) / ssum(w * (K - kc) ** 2)
    return yc - b * kc, b


def parity(Q, C):
    by = {}
    for i in C['kept']:
        by.setdefault(Q['e'][i], []).append(i)
    out = {}
    for e, idx in sorted(by.items()):
        calls = {Q['K'][i]: i for i in idx if Q['call'][i]}
        puts = {Q['K'][i]: i for i in idx if not Q['call'][i]}
        ks = sorted(set(calls) & set(puts))
        rec = dict(e=e, pairs=len(ks))
        if len(ks) < MIN_PAIRS:
            rec['reason'] = f'only {len(ks)} strikes with both a call and a put'
            out[e] = rec
            continue
        K = np.array(ks)
        mid = lambda i: 0.5 * (Q['bid'][i] + Q['ask'][i])
        y = np.array([mid(calls[k]) - mid(puts[k]) for k in ks])
        s = np.array([(Q['ask'][calls[k]] - Q['bid'][calls[k]]) + (Q['ask'][puts[k]] - Q['bid'][puts[k]]) for k in ks])
        w = 1 / np.maximum(s, SPREAD_FLOOR)
        Fc = float(K[int(np.argmin(np.abs(y)))])
        ok = True
        for _ in range(2):
            band = np.abs(K / Fc - 1) <= PARITY_BAND
            if band.sum() < MIN_PAIRS:
                ok = False
                break
            a, b = wls(K[band], y[band], w[band])
            D = -b
            if not (D_RANGE[0] < D < D_RANGE[1]):
                ok = False
                break
            F = a / D
            Fc = F
        if not ok:
            rec['reason'] = 'no stable line'
            out[e] = rec
            continue
        tau = Q['expiries'][e]['tau']
        res = y - (a + b * K)
        rec.update(D=D, F=F, a=a, b=b, band=int(band.sum()), maxres=float(np.max(np.abs(res[band]))), r=-xlog(D) / tau,
                   carry=xlog(F / Q['day']['spot']) / tau)
        out[e] = rec
    return out


# ---------------------------------------------------------------------------
# Stage 4: implied vols of every kept quote of an expiry with a forward: mid, bid and ask.

def iv(Q, C, P):
    rows = {}
    for i in C['kept']:
        e = Q['e'][i]
        p = P.get(e)
        if not p or 'F' not in p:
            continue
        F, D, tau, K, call = p['F'], p['D'], Q['expiries'][e]['tau'], Q['K'][i], Q['call'][i]
        b, a = Q['bid'][i], Q['ask'][i]
        vm, steps = implied_vol(0.5 * (b + a), F, K, tau, D, call)
        vb, _ = implied_vol(b, F, K, tau, D, call) if b > 0 else (math.nan, 0)
        va, _ = implied_vol(a, F, K, tau, D, call)
        otm = (K >= F) if call else (K < F)
        rows[i] = dict(mid=vm, bid=vb, ask=va, steps=steps, otm=otm, k=xlog(K / F))
    return rows


# ---------------------------------------------------------------------------
# Stage 5: smiles of the shown expiries (out-of-the-money mids), at-the-money vol, 25-delta
# risk reversal, the one-month and one-year at-the-money vols.

def interp(x, xs, ys):
    """Linear interpolation on increasing xs, flat beyond the ends."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    j = 0
    while xs[j + 1] < x:
        j += 1
    f = (x - xs[j]) / (xs[j + 1] - xs[j])
    return ys[j] + f * (ys[j + 1] - ys[j])


def smiles(Q, C, P, V, st):
    shown = [x for x in Q['expiries'] if (x['monthly'] or st['expiries'] == 'all')]
    out = []
    for x in shown:
        e = x['i']
        pts = sorted((V[i]['k'], i) for i in V if Q['e'][i] == e and V[i]['otm'] and math.isfinite(V[i]['mid']))
        rec = dict(e=e, tau=x['tau'], n=len(pts), idx=[i for _, i in pts])
        if len(pts) >= 2:
            ks = [k for k, _ in pts]
            vs = [V[i]['mid'] for _, i in pts]
            rec['atm'] = interp(0.0, ks, vs) if ks[0] <= 0 <= ks[-1] else math.nan
            st_ = math.sqrt(x['tau'])
            cd = [norm_cdf((-k + 0.5 * v * v * x['tau']) / (v * st_)) for k, v in zip(ks, vs)]
            puts = [(c, v) for (k, v), c in zip(zip(ks, vs), cd) if k < 0]
            calls = [(c, v) for (k, v), c in zip(zip(ks, vs), cd) if k >= 0]
            rec['p25'] = delta_vol(puts, 0.75)
            rec['c25'] = delta_vol(calls, 0.25)
            rec['rr25'] = rec['p25'] - rec['c25']
        else:
            rec.update(atm=math.nan, p25=math.nan, c25=math.nan, rr25=math.nan)
        out.append(rec)
    with_atm = [r for r in out if math.isfinite(r['atm'])]
    ts = [r['tau'] for r in with_atm]

    def atm_at(days):
        T = days / 365
        if not ts or T > ts[-1]:
            return math.nan
        wv = [r['atm'] * r['atm'] * r['tau'] for r in with_atm]
        return math.sqrt(interp(T, ts, wv) / T) if T >= ts[0] else with_atm[0]['atm']

    with_rr = [r for r in out if math.isfinite(r['rr25'])]
    rr1m = interp(30 / 365, [r['tau'] for r in with_rr], [r['rr25'] for r in with_rr]) if with_rr else math.nan
    return dict(list=out, v1m=atm_at(30), v3m=atm_at(91), v1y=atm_at(365), rr1m=rr1m)


def delta_vol(pts, target):
    """Vol at the given call delta N(d1), linear in delta between the quotes that bracket it."""
    for (c0, v0), (c1, v1) in zip(pts, pts[1:]):
        if (c0 - target) * (c1 - target) <= 0 and c0 != c1:
            return v0 + (target - c0) / (c1 - c0) * (v1 - v0)
    return math.nan


# ---------------------------------------------------------------------------
# SVI: w(k) = a + b (rho (k - m) + sqrt((k - m)^2 + sigma^2))

def svi_w(p, k):
    a, b, rho, m, s = p
    y = k - m
    return a + b * (rho * y + np.sqrt(y * y + s * s))


def svi_d(p, k):
    """w, w', w'' at k."""
    a, b, rho, m, s = p
    y = k - m
    r = np.sqrt(y * y + s * s)
    return a + b * (rho * y + r), b * (rho + y / r), b * s * s / (r * r * r)


def g_fn(p, k):
    w, w1, w2 = svi_d(p, k)
    return (1 - k * w1 / (2 * w)) ** 2 - w1 * w1 / 4 * (1 / w + 0.25) + w2 / 2


def nelder_mead(f, x0, step, max_iter, ftol=1e-12, xtol=1e-10):
    n = len(x0)
    xs = [list(x0)] + [[x0[j] + (step[j] if j == i else 0.0) for j in range(n)] for i in range(n)]
    fs = [f(x) for x in xs]
    it = 0
    for it in range(max_iter):
        order = sorted(range(n + 1), key=lambda i: fs[i])
        xs, fs = [xs[i] for i in order], [fs[i] for i in order]
        if fs[n] - fs[0] <= ftol * abs(fs[0]) + 1e-300 and max(abs(xs[i][j] - xs[0][j]) for i in range(1, n + 1) for j in range(n)) <= xtol:
            break
        c = [0.0] * n
        for i in range(n):
            for j in range(n):
                c[j] += xs[i][j]
        c = [v / n for v in c]
        w = xs[n]
        xr = [c[j] + (c[j] - w[j]) for j in range(n)]
        fr = f(xr)
        if fr < fs[0]:
            xe = [c[j] + 2 * (c[j] - w[j]) for j in range(n)]
            fe = f(xe)
            if fe < fr:
                xs[n], fs[n] = xe, fe
            else:
                xs[n], fs[n] = xr, fr
        elif fr < fs[n - 1]:
            xs[n], fs[n] = xr, fr
        else:
            if fr < fs[n]:
                xc = [c[j] + 0.5 * (xr[j] - c[j]) for j in range(n)]
                fc = f(xc)
                accept = fc <= fr
            else:
                xc = [c[j] + 0.5 * (w[j] - c[j]) for j in range(n)]
                fc = f(xc)
                accept = fc < fs[n]
            if accept:
                xs[n], fs[n] = xc, fc
            else:
                for i in range(1, n + 1):
                    xs[i] = [xs[0][j] + 0.5 * (xs[i][j] - xs[0][j]) for j in range(n)]
                    fs[i] = f(xs[i])
    i = min(range(n + 1), key=lambda i: fs[i])
    return xs[i], fs[i], it + 1


def nm_restart(f, x0, step, max_iter):
    """Nelder-Mead, restarted from its best point with a fresh simplex while that improves."""
    x, fx, _ = nelder_mead(f, x0, step, max_iter)
    for _ in range(10):
        y, fy, _ = nelder_mead(f, x, step, max_iter)
        if not fy < fx:
            break
        x, fx = y, fy
    return x, fx


def fit_points(Q, V, rec):
    """k, total variance of the mid, weight 1 / bid-ask width in vol, mid, bid and ask vols."""
    tau = rec['tau']
    pts = [i for i in rec['idx'] if math.isfinite(V[i]['bid']) and math.isfinite(V[i]['ask'])]
    k = np.array([V[i]['k'] for i in pts])
    vm = np.array([V[i]['mid'] for i in pts])
    vb = np.array([V[i]['bid'] for i in pts])
    va = np.array([V[i]['ask'] for i in pts])
    return dict(idx=pts, k=k, W=vm * vm * tau, om=1 / np.maximum(va - vb, WIDTH_FLOOR), mid=vm, bid=vb, ask=va, tau=tau)


def inner(k, W, om, m, s):
    """For fixed m and sigma, w = a + c y + d z (y = k - m, z = sqrt(y^2 + sigma^2)) is linear
    in (a, c, d). Least squares with a profiled out, (c, d) in the region d >= |c| (|rho| <= 1),
    d + |c| <= 2 (Lee's moment bound on the wings): the unconstrained minimum if inside, else the
    best point of the four edges. Returns (objective, a, c, d)."""
    y = k - m
    z = np.sqrt(y * y + s * s)
    sw = ssum(om)
    ym, zm, Wm = ssum(om * y) / sw, ssum(om * z) / sw, ssum(om * W) / sw
    yc, zc, Wc = y - ym, z - zm, W - Wm
    syy, syz, szz = ssum(om * yc * yc), ssum(om * yc * zc), ssum(om * zc * zc)
    syw, szw, sww = ssum(om * yc * Wc), ssum(om * zc * Wc), ssum(om * Wc * Wc)

    def q(c, d):
        return sww - 2 * c * syw - 2 * d * szw + c * c * syy + 2 * c * d * syz + d * d * szz

    det = syy * szz - syz * syz
    best = None
    if det > 0:
        c = (syw * szz - szw * syz) / det
        d = (szw * syy - syw * syz) / det
        if d >= abs(c) and d + abs(c) <= 2:
            best = (q(c, d), c, d)
    if best is None:
        corners = [(0.0, 0.0), (1.0, 1.0), (0.0, 2.0), (-1.0, 1.0)]
        for (c0, d0), (c1, d1) in zip(corners, corners[1:] + corners[:1]):
            dc, dd = c1 - c0, d1 - d0
            A = dc * dc * syy + 2 * dc * dd * syz + dd * dd * szz
            B = (c0 * dc * syy + (c0 * dd + d0 * dc) * syz + d0 * dd * szz) - (dc * syw + dd * szw)
            t = min(max(-B / A, 0.0), 1.0) if A > 0 else 0.0
            c, d = c0 + t * dc, d0 + t * dd
            v = q(c, d)
            if best is None or v < best[0]:
                best = (v, c, d)
    v, c, d = best
    a = Wm - c * ym - d * zm
    return v, a, c, d


def svi_raw(F):
    """Weighted least squares on total variance (weights 1 / bid-ask width in vol): Nelder-Mead
    on (m, sqrt sigma) from four starts, (a, b, rho) solved exactly inside. Only +, -, *, / and
    sqrt in the objective (correctly rounded in every language: the JavaScript takes the same
    path)."""
    k, W, om, tau = F['k'], F['W'], F['om'], F['tau']
    sw = ssum(om)
    sk = math.sqrt(tau) * fit_atm(F)

    smin = SIGMA_FLOOR * sk

    def obj(x):
        m, s = x[0], x[1] * x[1]
        if not (smin <= s <= 10 and abs(m) <= 2 and x[1] > 0):
            return math.inf
        v, a, c, d = inner(k, W, om, m, s)
        minvar = a + s * math.sqrt(max(d * d - c * c, 0.0))
        return v + (100 * sw * minvar * minvar if minvar < 0 else 0.0)

    best = None
    for m0, s0 in [(0.0, sk), (-sk, sk), (sk, sk), (0.0, 0.3 * sk)]:
        x, fx, _ = nelder_mead(obj, [m0, math.sqrt(s0)], [0.5 * sk, 0.3 * math.sqrt(sk)], 400)
        if best is None or fx < best[1]:
            best = (x, fx)
    m, s = best[0][0], best[0][1] * best[0][1]
    _, a, c, d = inner(k, W, om, m, s)
    return [a, d, c / d if d > 0 else 0.0, m, s]


def fit_stats(p, F):
    w = svi_w(p, F['k'])
    v = np.sqrt(np.maximum(w, 0) / F['tau'])
    err = v - F['mid']
    inside = (v >= F['bid']) & (v <= F['ask'])
    return dict(rmse=math.sqrt(ssum(err * err) / len(err)), inside=float(np.sum(inside)) / len(err), sse=ssum(err * err), n=len(err))


def svi(Q, V, S):
    out = []
    for rec in S['list']:
        F = fit_points(Q, V, rec)
        r = dict(e=rec['e'], tau=rec['tau'], n=len(F['idx']))
        if len(F['idx']) < MIN_FIT:
            r['reason'] = f'only {len(F["idx"])} quotes with a bid and an ask vol'
        else:
            p = svi_raw(F)
            r.update(p=p, **fit_stats(p, F), smin=SIGMA_FLOOR * math.sqrt(rec['tau']) * fit_atm(F))
            r['grid'] = [float(np.min(F['k'])), float(np.max(F['k']))]
        r['_F'] = F
        out.append(r)
    return out


# ---------------------------------------------------------------------------
# Stage 7: arbitrage checks and the arbitrage-free refit

def fit_atm(F):
    return math.sqrt(max(interp(0.0, list(F['k']), list(F['W'])), 1e-8) / F['tau']) if len(F['k']) else 0.2


def linspace(lo, hi):
    return np.array([lo + (hi - lo) * j / (GRID_N - 1) for j in range(GRID_N)])


def grid_of(r):
    """Butterfly grid: the expiry's quoted range of k."""
    return linspace(*r['grid'])


def overlap(r, prev):
    """Calendar grid: where both expiries are quoted (None if nowhere)."""
    lo, hi = max(r['grid'][0], prev['grid'][0]), min(r['grid'][1], prev['grid'][1])
    return linspace(lo, hi) if hi > lo else None


def runs(neg):
    """Maximal runs of True: list of (first, last) indices."""
    out, start = [], None
    for j, v in enumerate(neg):
        if v and start is None:
            start = j
        if not v and start is not None:
            out.append((start, j - 1))
            start = None
    if start is not None:
        out.append((start, len(neg) - 1))
    return out


def violations(fits, key):
    """Butterfly: the expiries where g < 0 somewhere on their k grid. Calendar: for each fitted
    expiry and the previous fitted one, the runs of the later one's grid where its total
    variance is below the earlier one's."""
    bfly, cal = [], []
    prev = None
    for r in fits:
        if key not in r:
            continue
        G = grid_of(r)
        g = g_fn(r[key], G)
        if np.any(g < 0):
            bfly.append(dict(e=r['e'], points=int(np.sum(g < 0)), min=float(np.min(g))))
        H = overlap(r, prev) if prev is not None else None
        if H is not None:
            d = svi_w(r[key], H) - svi_w(prev[key], H)
            for a, b in runs(d < 0):
                cal.append(dict(e=r['e'], prev=prev['e'], k0=float(H[a]), k1=float(H[b])))
        prev = r
    return bfly, cal


def arb_free(r, prev):
    """Refit from the raw fit with penalties keeping g >= 0.001 on the quoted range and w at
    least the previous expiry's (plus 1e-6 of the mean variance) where both are quoted; the
    penalty weight grows 100-fold until no violation is left."""
    F = r['_F']
    G = grid_of(r)
    H = overlap(r, prev) if prev is not None else None
    wprev = svi_w(prev['pa'], H) if H is not None else None
    k, W, om = F['k'], F['W'], F['om']
    wbar = ssum(W) / len(W)
    norm = ssum(om) * wbar * wbar

    def clean_now(p):
        if np.any(g_fn(p, G) < 0):
            return False
        return wprev is None or not np.any(svi_w(p, H) < wprev)

    if clean_now(r['p']):
        return list(r['p']), 0
    a, b, rho, m, s = r['p']
    rho = min(max(rho, -0.999), 0.999)
    u = [a, math.sqrt(max(b, 1e-6)), rho / math.sqrt(1 - rho * rho), m, math.sqrt(max(s, r['smin'] * 1.001))]
    step = [0.1 * wbar, 0.05 + 0.1 * u[1], 0.1 + 0.1 * abs(u[2]), 0.1 * math.sqrt(wbar), 0.1 * u[4]]

    def unpack(x):
        """b = x1^2, rho = x2 / sqrt(1 + x2^2), sigma = x4^2: algebraic, as in the raw fit."""
        return [x[0], x[1] * x[1], x[2] / math.sqrt(1 + x[2] * x[2]), x[3], x[4] * x[4]]

    rounds = 0
    lam = 10.0
    p = list(r['p'])
    while lam <= 1e7:
        rounds += 1

        def obj(x):
            q = unpack(x)
            if not (r['smin'] <= q[4] <= 10 and abs(q[3]) <= 2 and q[1] < 50):
                return math.inf
            w = svi_w(q, k)
            data = ssum(om * (w - W) ** 2) / norm
            minvar = q[0] + q[1] * q[4] * math.sqrt(1 - q[2] * q[2])
            if minvar <= 0:
                return math.inf
            gd = np.maximum(0.0, 1e-3 - g_fn(q, G))
            pen = ssum(gd * gd)
            if wprev is not None:
                cd = np.maximum(0.0, (wprev + 1e-6 * wbar - svi_w(q, H)) / wbar)
                pen += ssum(cd * cd)
            lee = q[1] * (1 + abs(q[2])) - 2
            if lee > 0:
                pen += lee * lee
            return data + lam * pen

        u, _ = nm_restart(obj, u, step, 3000)
        p = unpack(u)
        if clean_now(p):
            break
        lam *= 100
        step = [x * 0.5 for x in step]
    return p, rounds


def arbitrage(fits):
    prev = None
    for r in fits:
        if 'p' not in r:
            continue
        r['pa'], r['rounds'] = arb_free(r, prev)
        s = fit_stats(r['pa'], r['_F'])
        r.update(rmse_a=s['rmse'], inside_a=s['inside'], sse_a=s['sse'])
        prev = r
    raw_b, raw_c = violations(fits, 'p')
    af_b, af_c = violations(fits, 'pa')
    fitted = [r for r in fits if 'p' in r]
    n = sum(r['n'] for r in fitted)
    rmse = math.sqrt(sum(r['sse'] for r in fitted) / n) if n else math.nan
    rmse_a = math.sqrt(sum(r['sse_a'] for r in fitted) / n) if n else math.nan
    return dict(raw=dict(butterfly=raw_b, calendar=raw_c, rmse=rmse), af=dict(butterfly=af_b, calendar=af_c, rmse=rmse_a))


def raw_density(Q, V, P, rec):
    """Breeden-Litzenberger on the raw out-of-the-money mids of one expiry: call prices (puts
    through parity with the fitted D and F), second differences divided by D, on strikes at
    least a tenth of a standard deviation apart (h = 0.1 F atm sqrt(tau)): on adjacent strikes
    the second difference is all noise. Returns strikes, densities and the dips below zero."""
    e = rec['e']
    p = P[e]
    h = 0.1 * p['F'] * rec['atm'] * math.sqrt(rec['tau'])
    pts = []
    for k, i in sorted((Q['K'][i], i) for i in V if Q['e'][i] == e and V[i]['otm']):
        if not pts or k - pts[-1][0] >= h:
            pts.append((k, i))
    K = [k for k, _ in pts]
    Cp = []
    for k, i in pts:
        mid = 0.5 * (Q['bid'][i] + Q['ask'][i])
        Cp.append(mid if Q['call'][i] else mid + p['D'] * (p['F'] - k))
    dens = []
    for j in range(1, len(K) - 1):
        s1 = (Cp[j] - Cp[j - 1]) / (K[j] - K[j - 1])
        s2 = (Cp[j + 1] - Cp[j]) / (K[j + 1] - K[j])
        dens.append(2 * (s2 - s1) / (K[j + 1] - K[j - 1]) / p['D'])
    return K[1:-1], dens, len(runs([x < 0 for x in dens]))


# ---------------------------------------------------------------------------
# Stages 8 and 9: the surface (total variance linear in maturity between the fitted
# expiries at fixed k = ln K/F, constant implied vol before the first) and local vol.

def slices(fits):
    return [(r['tau'], r['pa'], r['grid']) for r in fits if 'pa' in r]


def quoted_at(sl, k, T):
    """Is k quoted on the expiries that make the surface at T (both neighbours, or the nearest)?"""
    j = 0
    while j + 1 < len(sl) and sl[j + 1][0] <= T:
        j += 1
    if T < sl[0][0] or j + 1 == len(sl):
        g = sl[0 if T < sl[0][0] else j][2]
    else:
        g = [max(sl[j][2][0], sl[j + 1][2][0]), min(sl[j][2][1], sl[j + 1][2][1])]
    return g[0] <= k <= g[1]


def w_at(sl, k, T):
    """w, dw/dT, dw/dk, d2w/dk2 at (k, T)."""
    t0, p0 = sl[0][0], sl[0][1]
    if T < t0:
        w, w1, w2 = svi_d(p0, k)
        f = T / t0
        return w * f, w / t0, w1 * f, w2 * f
    j = 0
    while j + 1 < len(sl) and sl[j + 1][0] <= T:
        j += 1
    if j + 1 == len(sl):
        w, w1, w2 = svi_d(sl[j][1], k)
        f = T / sl[j][0]
        return w * f, w / sl[j][0], w1 * f, w2 * f
    (ta, pa), (tb, pb) = sl[j][:2], sl[j + 1][:2]
    wa, wa1, wa2 = svi_d(pa, k)
    wb, wb1, wb2 = svi_d(pb, k)
    f = (T - ta) / (tb - ta)
    return wa + f * (wb - wa), (wb - wa) / (tb - ta), wa1 + f * (wb1 - wa1), wa2 + f * (wb2 - wa2)


def local_var(w, wT, w1, w2, k):
    den = 1 - k / w * w1 + 0.25 * (-0.25 - 1 / w + k * k / (w * w)) * w1 * w1 + 0.5 * w2
    return wT / den if (w > 0 and wT > 0 and den > 0) else math.nan


def surface(fits):
    sl = slices(fits)
    iv, lv = [], []
    for T in SURF_T:
        row_i, row_l = [], []
        for x in SURF_M:
            k = xlog(x)
            w, wT, w1, w2 = (float(v) for v in w_at(sl, k, T))
            row_i.append(math.sqrt(w / T) if w > 0 else math.nan)
            lvar = local_var(w, wT, w1, w2, k) if quoted_at(sl, k, T) else math.nan
            row_l.append(math.sqrt(lvar) if lvar == lvar else math.nan)
        iv.append(row_i)
        lv.append(row_l)
    return iv, lv


def skew_ratio(fits, T):
    """Local over implied skew at the money: slopes in k of both smiles at k = 0 (h = 0.01)."""
    sl = slices(fits)
    h = 0.01

    def both(k):
        w, wT, w1, w2 = (float(v) for v in w_at(sl, k, T))
        return math.sqrt(w / T), math.sqrt(local_var(w, wT, w1, w2, k))

    (i1, l1), (i0, l0) = both(h), both(-h)
    return (l1 - l0) / (i1 - i0)


# ---------------------------------------------------------------------------
# Stage 10: the VIX, Cboe's way

def vix_term(rows, T, D, rule):
    """rows: [(K, call bid, call ask, put bid, put ask)] by strike (None where not quoted).
    rule 'cboe': Cboe's strip (no zero bids, stop after two consecutive zero bids); 'all':
    every row given (already cleaned). Returns F, K0, the strip and the variance."""
    growth = 1 / D
    both = [r for r in rows if r[1] is not None and r[3] is not None and (rule == 'all' or (r[1] > 0 and r[3] > 0))]
    if not both:
        return None
    diff = [abs(0.5 * (r[1] + r[2]) - 0.5 * (r[3] + r[4])) for r in both]
    j = diff.index(min(diff))
    ks, cmid, pmid = both[j][0], 0.5 * (both[j][1] + both[j][2]), 0.5 * (both[j][3] + both[j][4])
    F = ks + growth * (cmid - pmid)
    below = [r for r in rows if r[0] <= F]
    if not below:
        return None
    K0 = below[-1][0]
    i0 = rows.index(below[-1])
    strip = []
    zeros = 0
    for r in reversed(rows[:i0]):
        if r[3] is None:
            continue
        if rule == 'cboe':
            if not r[3] > 0:
                zeros += 1
                if zeros == 2:
                    break
                continue
            zeros = 0
        strip.append([r[0], 'P', 0.5 * (r[3] + r[4])])
    strip.reverse()
    r = rows[i0]
    mids = [0.5 * (r[1] + r[2])] if r[1] is not None else []
    mids += [0.5 * (r[3] + r[4])] if r[3] is not None else []
    strip.append([K0, 'PC', sum(mids) / len(mids)])
    zeros = 0
    for r in rows[i0 + 1:]:
        if r[1] is None:
            continue
        if rule == 'cboe':
            if not r[1] > 0:
                zeros += 1
                if zeros == 2:
                    break
                continue
            zeros = 0
        strip.append([r[0], 'C', 0.5 * (r[1] + r[2])])
    n = len(strip)
    total = 0.0
    for i, s in enumerate(strip):
        if n == 1:
            dK = 0.0
        elif i == 0:
            dK = strip[1][0] - s[0]
        elif i == n - 1:
            dK = s[0] - strip[i - 1][0]
        else:
            dK = 0.5 * (strip[i + 1][0] - strip[i - 1][0])
        c = dK / (s[0] * s[0]) * growth * s[2]
        s += [dK, c]
        total += c
    term2 = (F / K0 - 1) * (F / K0 - 1) / T
    return dict(F=F, K0=K0, Kstar=ks, strip=strip, sum=total, term1=2 / T * total, term2=term2, var=2 / T * total - term2)


def vix_combine(T1, v1, T2, v2):
    N1, N2, N30, N365 = T1 * YEAR_MIN, T2 * YEAR_MIN, 30 * 1440, 365 * 1440
    x = (T1 * v1 * (N2 - N30) / (N2 - N1) + T2 * v2 * (N30 - N1) / (N2 - N1)) * N365 / N30
    return 100 * math.sqrt(x) if x > 0 else math.nan


def vix_expiries(Q):
    """Cboe's universe: the AM-settled SPX monthlies and the PM-settled SPXW expiring at the end
    of a week (the last SPXW expiry of its week), except on the date of an SPX monthly. Near: the
    latest with 23 to 30 days; next: the earliest with more than 30 and at most 37 days (else the
    nearest expiries on each side of 30 days)."""
    from datetime import date
    ex = Q['expiries']
    am = {x['date'] for x in ex if x['root'] == 'SPX'}
    weeks = {}
    for x in ex:
        if x['root'] == 'SPXW':
            wk = date.fromisoformat(x['date']).isocalendar()[:2]
            if wk not in weeks or x['date'] > weeks[wk]:
                weeks[wk] = x['date']
    ok = [x for x in ex if x['root'] == 'SPX' or (x['date'] in weeks.values() and x['date'] not in am)]
    days = lambda x: x['tau'] * 365
    near = [x for x in ok if 23 <= days(x) <= 30]
    nxt = [x for x in ok if 30 < days(x) <= 37]
    n1 = max(near, key=days) if near else max((x for x in ok if days(x) <= 30), key=days, default=None)
    n2 = min(nxt, key=days) if nxt else min((x for x in ok if days(x) > 30), key=days, default=None)
    return n1, n2


def vix_rows(Q, idx):
    by = {}
    for i in idx:
        r = by.setdefault(Q['K'][i], [Q['K'][i], None, None, None, None])
        if Q['call'][i]:
            r[1], r[2] = Q['bid'][i], Q['ask'][i]
        else:
            r[3], r[4] = Q['bid'][i], Q['ask'][i]
    return [by[k] for k in sorted(by)]


def vix(Q, C, P, rule):
    n1, n2 = vix_expiries(Q)
    if n1 is None or n2 is None:
        return None
    terms = []
    for x in (n1, n2):
        e = x['i']
        idx = [i for i in range(Q['n']) if Q['e'][i] == e] if rule == 'cboe' else [i for i in C['kept'] if Q['e'][i] == e]
        p = P.get(e, {})
        D = p.get('D', xexp(-Q['day']['tbill_3m'] * x['tau']))
        t = vix_term(vix_rows(Q, idx), x['tau'], D, rule)
        if t is None:
            return None
        t.update(e=e, T=x['tau'], D=D, R=-xlog(D) / x['tau'])
        terms.append(t)
    return dict(near=terms[0], next=terms[1], vix=vix_combine(terms[0]['T'], terms[0]['var'], terms[1]['T'], terms[1]['var']))


# ---------------------------------------------------------------------------

def run(day, st=DEFAULTS):
    Q = quotes(day)
    C = clean(Q, st)
    P = parity(Q, C)
    V = iv(Q, C, P)
    S = smiles(Q, C, P, V, st)
    fits = svi(Q, V, S)
    A = arbitrage(fits)
    iv_grid, lv_grid = surface(fits)
    return Q, C, P, V, S, fits, A, iv_grid, lv_grid


def rnd(x, d=12):
    if isinstance(x, float):
        return None if not math.isfinite(x) else float(f'{x:.{d}g}')
    if isinstance(x, (list, tuple)):
        return [rnd(v, d) for v in x]
    if isinstance(x, dict):
        return {k: rnd(v, d) for k, v in x.items() if not k.startswith('_')}
    if isinstance(x, (np.floating,)):
        return rnd(float(x), d)
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, np.ndarray):
        return rnd(x.tolist(), d)
    return x


def cboe_example():
    """Cboe's sample calculation (VIX methodology, appendices 3 to 5), from its own data."""
    ex = json.loads((GEN / 'cboe-vix-example.json').read_text())
    out = []
    for term in ('near', 'next'):
        t = ex[term]
        rows = [[r[0], r[1], r[2], r[3], r[4]] for r in t['rows']]
        D = xexp(-t['R'] * t['T'])
        res = vix_term(rows, t['T'], D, 'cboe')
        out.append(res)
    v = vix_combine(ex['near']['T'], out[0]['var'], ex['next']['T'], out[1]['var'])
    return out, v


def main():
    days = json.loads((GEN / 'days.json').read_text())['days']
    for d in days:
        day = json.loads((GEN / d['file']).read_text())
        Q, C, P, V, S, fits, A, ivg, lvg = run(day)
        kept = C['kept']
        sel = min((r for r in S['list'] if r['n'] >= MIN_FIT), key=lambda r: abs(r['tau'] * 365 - 30))
        vx = {rule: vix(Q, C, P, rule) for rule in ('cboe', 'all')}
        dens_K, dens, dips = raw_density(Q, V, P, sel)
        ref = dict(
            date=d['date'], settings=DEFAULTS,
            note='Every intermediate result of scripts/vol/surface.py at the default settings; vols are decimals, total variance in years.',
            clean=dict(removed=C['removed'], kept=len(kept), total=Q['n'], kept_sum=int(sum(kept))),
            parity=[dict(P[e], e=e) for e in sorted(P)],
            iv=dict(idx=sorted(V), mid=[V[i]['mid'] for i in sorted(V)], bid=[V[i]['bid'] for i in sorted(V)], ask=[V[i]['ask'] for i in sorted(V)],
                    steps=[V[i]['steps'] for i in sorted(V)], otm=sum(1 for i in V if V[i]['otm'] and math.isfinite(V[i]['mid']))),
            smiles=dict(list=[{k: v for k, v in r.items() if k != 'idx'} for r in S['list']], v1m=S['v1m'], v3m=S['v3m'], v1y=S['v1y'], rr1m=S['rr1m']),
            svi=[{k: v for k, v in r.items() if not k.startswith('_')} for r in fits],
            arbitrage=A,
            selected=dict(e=sel['e'], density_K=dens_K, density=dens, dips=dips, skew_ratio=skew_ratio(fits, sel['tau'])),
            surface=dict(m=SURF_M, T=SURF_T, iv=ivg, lv=lvg),
            vix=vx,
        )
        # The same day with every expiry shown (the page's "all"): a summary to check against
        Qa, Ca, Pa, Va, Sa, fa, Aa, iga, lga = run(day, dict(DEFAULTS, expiries='all'))
        lv_vals = [x for row in lga for x in row if x == x]
        ref['all'] = dict(
            fitted=sum(1 for r in fa if 'p' in r), smiles=len(Sa['list']),
            raw=dict(butterfly=len(Aa['raw']['butterfly']), calendar=len(Aa['raw']['calendar']), rmse=Aa['raw']['rmse']),
            af=dict(butterfly=len(Aa['af']['butterfly']), calendar=len(Aa['af']['calendar']), rmse=Aa['af']['rmse']),
            v1m=Sa['v1m'], v3m=Sa['v3m'], v1y=Sa['v1y'], rr1m=Sa['rr1m'],
            iv_sum=float(sum(x for row in iga for x in row)), lv_defined=len(lv_vals), lv_sum=float(sum(lv_vals)))
        path = GEN / d['ref']
        path.write_text(json.dumps(rnd(ref), separators=(',', ':')))
        nf = sum(1 for r in fits if 'p' in r)
        print(f'{d["date"]}: kept {len(kept)} of {Q["n"]} {C["removed"]}; forwards {sum(1 for p in P.values() if "F" in p)}; '
              f'vols {len(V)}; smiles {len(S["list"])} (fitted {nf}); v1m {S["v1m"]:.4f} v3m {S["v3m"]:.4f} v1y {S["v1y"]:.4f} rr1m {S["rr1m"]:.4f}')
        print(f'  raw: butterfly {len(A["raw"]["butterfly"])}, calendar {len(A["raw"]["calendar"])}, rmse {A["raw"]["rmse"] * 100:.3f}; '
              f'arbitrage-free: butterfly {len(A["af"]["butterfly"])}, calendar {len(A["af"]["calendar"])}, rmse {A["af"]["rmse"] * 100:.3f}')
        print(f'  selected {Q["expiries"][sel["e"]]["date"]}: raw density dips {dips} ({len(dens)} strikes), skew ratio {ref["selected"]["skew_ratio"]:.3f}')
        for rule, v in vx.items():
            print(f'  VIX {rule}: {v["vix"]:.3f} (official {d["vix_close"]}), near {Q["expiries"][v["near"]["e"]]["date"]} {v["near"]["T"] * 365:.2f}d, '
                  f'next {Q["expiries"][v["next"]["e"]]["date"]} {v["next"]["T"] * 365:.2f}d, strips {len(v["near"]["strip"])}/{len(v["next"]["strip"])}')
        print(f'  {path.name}: {path.stat().st_size / 1e6:.2f} MB')
    if (GEN / 'cboe-vix-example.json').exists():
        terms, v = cboe_example()
        print(f'Cboe sample: F {terms[0]["F"]:.5f} {terms[1]["F"]:.5f}, sums {terms[0]["sum"]:.10f} {terms[1]["sum"]:.10f}, VIX {v:.6f}')


if __name__ == '__main__':
    main()
