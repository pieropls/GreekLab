"""Build the daily implied-volatility surface from the raw OPRA snapshots.

  ../greeklab-data/.venv/bin/python scripts/trade/build_surface.py --underlying spx [--workers 6]

Per trading day: filters, forward and discount per expiry from put-call parity, spot and
short rate, out-of-the-money implied vols, the fixed (tenor, K/F) grid, the curves. Writes
_gen/trade/<key>-meta.json, <key>-surface.bin, <key>-validation.json, <key>-fixture.json.
The meta also carries q, the implied dividend yield of each day (total-return benchmark).

Binary layout (little-endian Float32, one record per day in date order): S, r,
ln(F/S) on the tenors, ln D on the tenors, IV on tenors x moneyness (tenor-major), half-
spread in vol on tenors x moneyness. Vols and half-spreads are decimals (0.2 = 20%).
The browser (assets/js/backtest.js) reads it with the same interpolation as interp() here.
"""
import argparse
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from scipy.special import ndtr

import config as C

TZ = ZoneInfo(C.TZ)
NT, NM = len(C.TENORS), len(C.MONEYNESS)
FIELDS = [('S', 1), ('r', 1), ('lnFS', NT), ('lnD', NT), ('iv', NT * NM), ('hs', NT * NM)]
RECORD = sum(n for _, n in FIELDS)
T_GRID = np.array(C.TENORS, float) / C.DAYS_PER_YEAR
K_GRID = np.log(np.array(C.MONEYNESS))


# ---------------------------------------------------------------------------
# Black on the forward, and its inverse

def black(F, K, tau, sigma, call):
    """Undiscounted Black price."""
    sq = sigma * np.sqrt(tau)
    d1 = (np.log(F / K) + 0.5 * sq * sq) / sq
    d2 = d1 - sq
    return np.where(call, F * ndtr(d1) - K * ndtr(d2), K * ndtr(-d2) - F * ndtr(-d1))


def implied_vol(price, F, K, tau, D, call, lo=1e-3, hi=5.0, steps=64):
    """Vectorised bisection on [lo, hi]; NaN when the price is outside what a vol in that
    range can produce (below intrinsic, above the bound, or beyond the range)."""
    target = np.asarray(price, float) / D
    shape = np.broadcast(target, F, K, tau, call).shape
    a, b = np.full(shape, lo), np.full(shape, hi)
    ok = (target > black(F, K, tau, a, call)) & (target < black(F, K, tau, b, call))
    for _ in range(steps):
        m = 0.5 * (a + b)
        above = black(F, K, tau, m, call) > target
        b = np.where(above, m, b)
        a = np.where(above, a, m)
    return np.where(ok, 0.5 * (a + b), np.nan)


# ---------------------------------------------------------------------------
# One day

def snapshot_time(day, snap):
    return datetime.combine(day, time.fromisoformat(snap), TZ)


def prepare(raw, day, snap, u, filtered=True):
    """Time to expiry from the snapshot (settle time by root, years of 365 days), then the
    filters of the spec: two-sided, not too wide, 1 to 800 days, the preferred root when two
    roots share an expiry."""
    q = raw.copy()
    # Before 2015 the AM-settled monthlies carry the Saturday after their last trading day as
    # expiry date (OSI convention): they settle on the Friday's opening print.
    sat = {e: (date.fromisoformat(e) - timedelta(days=1)).isoformat() for e in set(q['expiry']) if date.fromisoformat(e).weekday() == 5}
    if sat:
        q['expiry'] = q['expiry'].map(lambda e: sat.get(e, e))
    t0 = snapshot_time(day, snap)
    settle = {root: time.fromisoformat(C.SETTLE_TIME[s]) for root, s in u['settle'].items()}
    exp_dt = {(e, r): datetime.combine(date.fromisoformat(e), settle.get(r, time(16, 0)), TZ)
              for e, r in set(zip(q['expiry'], q['root']))}
    q['days'] = [(exp_dt[(e, r)] - t0).total_seconds() / 86400 for e, r in zip(q['expiry'], q['root'])]
    q['tau'] = q['days'] / C.DAYS_PER_YEAR
    q['call'] = q['type'] == 'C'
    if not filtered:
        return q
    q = q[(q['bid'] > 0) & (q['ask'] > q['bid']) & ~((q['bid'] < C.WIDE_BID) & (q['ask'] > C.WIDE_MULT * q['bid']))]
    q = q[(q['days'] >= C.MIN_DAYS) & (q['days'] <= C.MAX_DAYS)]
    pref = u['prefer_root']
    has_pref = set(q.loc[q['root'] == pref, 'expiry'])
    q = q[(q['root'] == pref) | ~q['expiry'].isin(has_pref)]
    q = q.assign(mid=0.5 * (q['bid'] + q['ask']))
    return q.reset_index(drop=True)


def forwards(q):
    """Per expiry, C - P = D (F - K) on the strikes with both a call and a put within 10% of
    the at-the-money strike, least squares weighted by 1 / spread(C - P). Rejects an expiry
    with fewer than MIN_PAIRS pairs or D outside D_RANGE."""
    rows = []
    for (expiry, root), g in q.groupby(['expiry', 'root']):
        c = g[g['call']].set_index('strike')
        p = g[~g['call']].set_index('strike')
        k = c.index.intersection(p.index)
        if len(k) < C.MIN_PAIRS:
            continue
        y = (c.loc[k, 'mid'] - p.loc[k, 'mid']).values
        s = ((c.loc[k, 'ask'] - c.loc[k, 'bid']) + (p.loc[k, 'ask'] - p.loc[k, 'bid'])).values
        K = k.values.astype(float)
        atm = K[np.argmin(np.abs(y))]
        near = np.abs(K / atm - 1) <= C.PARITY_BAND
        if near.sum() < C.MIN_PAIRS:
            continue
        K, y, w = K[near], y[near], 1 / s[near]
        A = np.column_stack([np.ones_like(K), K]) * np.sqrt(w)[:, None]
        (a, b), *_ = np.linalg.lstsq(A, y * np.sqrt(w), rcond=None)
        D = -b
        if not (C.D_RANGE[0] < D < C.D_RANGE[1]):
            continue
        rows.append(dict(expiry=expiry, root=root, days=g['days'].iloc[0], tau=g['tau'].iloc[0], D=D, F=a / D, pairs=int(near.sum())))
    return pd.DataFrame(rows, columns=['expiry', 'root', 'days', 'tau', 'D', 'F', 'pairs']).sort_values('tau').reset_index(drop=True)


def vols(q, fw):
    """Out-of-the-money quotes (puts below F, calls at or above) of the valid expiries, with
    the implied vols of the mid, the bid and the ask; hs is half their bid-ask difference."""
    v = q.merge(fw[['expiry', 'root', 'F', 'D']], on=['expiry', 'root'])
    v = v[np.where(v['call'], v['strike'] >= v['F'], v['strike'] < v['F'])].copy()
    args = (v['F'].values, v['strike'].values, v['tau'].values, v['D'].values, v['call'].values)
    v['iv'] = implied_vol(v['mid'].values, *args)
    v['iv_bid'] = implied_vol(v['bid'].values, *args)
    v['iv_ask'] = implied_vol(v['ask'].values, *args)
    v['hs'] = 0.5 * (v['iv_ask'] - v['iv_bid'])
    v['m'] = v['strike'] / v['F']
    return v[np.isfinite(v['iv'])].reset_index(drop=True)


def spot_and_rate(fw):
    """S: the forward of the shortest valid expiry (at least 1 day to go). r (before the
    5-day median): -ln D / tau of the valid expiry closest to RATE_TENOR days."""
    S = fw['F'].iloc[0]
    i = (fw['days'] - C.RATE_TENOR).abs().idxmin()
    return S, -np.log(fw.loc[i, 'D']) / fw.loc[i, 'tau']


def interp_inside(x, xp, fp):
    """Linear interpolation inside [xp[0], xp[-1]] only; NaN outside."""
    out = np.interp(x, xp, fp)
    return np.where((x >= xp[0]) & (x <= xp[-1]), out, np.nan)


def grid(v, fw):
    """IV and half-spread on (TENORS x MONEYNESS). Per expiry: total variance (and the
    half-spread) linear in log-moneyness inside the quoted range. Across expiries, at fixed
    log-moneyness: linear in tau between the two bracketing expiries quoted there. NaN
    wherever that is not possible (no extrapolation)."""
    taus, W, H = [], [], []
    for (expiry, root), g in v.groupby(['expiry', 'root']):
        g = g.sort_values('m')
        k = np.log(g['m'].values)
        tau = g['tau'].iloc[0]
        taus.append(tau)
        W.append(interp_inside(K_GRID, k, g['iv'].values ** 2 * tau))
        h = g[np.isfinite(g['hs'])]
        H.append(interp_inside(K_GRID, np.log(h['m'].values), h['hs'].values) if len(h) >= 1 else np.full(NM, np.nan))
    order = np.argsort(taus)
    taus, W, H = np.array(taus)[order], np.array(W)[order], np.array(H)[order]
    iv = np.full((NT, NM), np.nan)
    hs = np.full((NT, NM), np.nan)
    for j in range(NM):
        ok = np.isfinite(W[:, j])
        if ok.sum() >= 1:
            w = interp_inside(T_GRID, taus[ok], W[ok, j])
            iv[:, j] = np.sqrt(np.maximum(w, 0) / T_GRID)
        ok = np.isfinite(H[:, j])
        if ok.sum() >= 1:
            hs[:, j] = interp_inside(T_GRID, taus[ok], H[ok, j])
    return iv, hs


def curves(fw, S):
    """ln(F/S) and ln D on the tenor grid: linear in tau between valid expiries (and from
    0 at tau = 0 to the first one), flat beyond the last one."""
    t = np.concatenate([[0.0], fw['tau'].values])
    return (np.interp(T_GRID, t, np.concatenate([[0.0], np.log(fw['F'].values / S)])),
            np.interp(T_GRID, t, np.concatenate([[0.0], np.log(fw['D'].values)])))


# ---------------------------------------------------------------------------
# The browser's interpolation, on the stored (Float32) values

def lerp(a, b, f):
    """(1 - f) a + f b, skipping a zero weight (a NaN neighbour with no weight does not count)."""
    with np.errstate(invalid='ignore'):
        return np.where(f == 0, a, np.where(f == 1, b, (1 - f) * a + f * b))


def interp(rec, tau, m):
    """vol at (tau in years, m = K/F(tau)) from one day's record, exactly as backtest.js:
    total variance linear in log-moneyness on each grid tenor, then linear in tau between
    grid tenors; below the first tenor, that tenor's vol (flat); NaN outside the grid."""
    iv = rec['iv'].reshape(NT, NM)
    tau, m = np.broadcast_arrays(np.asarray(tau, float), np.asarray(m, float))
    k = np.log(m)
    out = np.full(tau.shape, np.nan)
    inside = (k >= K_GRID[0] - 1e-12) & (k <= K_GRID[-1] + 1e-12) & (tau <= T_GRID[-1] + 1e-12) & (tau > 0)
    kj = np.clip(np.searchsorted(K_GRID, k, side='right') - 1, 0, NM - 2)
    fk = np.clip((k - K_GRID[kj]) / (K_GRID[kj + 1] - K_GRID[kj]), 0, 1)
    row_w = lambda i: lerp(iv[i, kj] ** 2, iv[i, kj + 1] ** 2, fk) * T_GRID[i]
    ti = np.clip(np.searchsorted(T_GRID, tau, side='right') - 1, 0, NT - 2)
    ft = np.clip((tau - T_GRID[ti]) / (T_GRID[ti + 1] - T_GRID[ti]), 0, 1)
    w = lerp(row_w(ti), row_w(ti + 1), ft)
    vol = np.where(tau < T_GRID[0], np.sqrt(row_w(0) / T_GRID[0]), np.sqrt(np.maximum(w, 0) / np.maximum(tau, 1e-12)))
    return np.where(inside, vol, out)


def curve_at(rec, name, tau):
    """ln(F/S) or ln D at tau: linear between 0 (at tau = 0) and the grid tenors, flat beyond."""
    return np.interp(tau, np.concatenate([[0.0], T_GRID]), np.concatenate([[0.0], rec[name]]))


def reprice(rec, tau, K, call):
    F = rec['S'] * np.exp(curve_at(rec, 'lnFS', tau))
    D = np.exp(curve_at(rec, 'lnD', tau))
    sigma = interp(rec, tau, K / F)
    return D * black(F, K, tau, sigma, call), sigma, F, D


def split(vec):
    rec, i = {}, 0
    for name, n in FIELDS:
        rec[name] = vec[i] if n == 1 else vec[i:i + n]
        i += n
    return rec


# ---------------------------------------------------------------------------
# The whole history

def days_of(u):
    """The saved days to build, with their snapshot time. With PERIOD_MONTHS = None, the
    newest contiguous span: going back from the last saved day, the first weekday that is
    neither saved, nor closed, nor blocked ends it (the pull runs newest first, so while it
    runs the span is the history pulled so far). Blocked days inside the span are missing."""
    cal = json.loads((C.WORK / f'{u["key"]}-calendar.json').read_text())
    files = sorted((C.RAW / u['key']).glob('*.parquet'))
    days = [(date.fromisoformat(p.stem), cal['days'][p.stem]['snapshot']) for p in files if p.stem in cal['days']]
    if not days:
        return days
    last = days[-1][0]
    if C.PERIOD_MONTHS is not None:
        first = (pd.Timestamp(last) - pd.DateOffset(months=C.PERIOD_MONTHS) + pd.Timedelta(days=1)).date()
    else:
        known = {d.isoformat() for d, _ in days} | set(cal['closed']) | set(cal['blocked'])
        first = last
        for d in reversed(pd.bdate_range(days[0][0], last)):
            if d.date().isoformat() not in known:
                break
            first = d.date()
    return [d for d in days if d[0] >= first]


def day_record(item):
    """One day's record (or the reason it is skipped) and the number of quotes used."""
    key, day, snap = item
    from pull_opra import underlying
    u = underlying(key)
    q = prepare(pd.read_parquet(C.RAW / key / f'{day.isoformat()}.parquet'), day, snap, u)
    fw = forwards(q)
    if len(fw) < 2:
        return day, None, 0, f'{len(fw)} valid expiries'
    v = vols(q, fw)
    S, r = spot_and_rate(fw)
    lnFS, lnD = curves(fw, S)
    iv, hs = grid(v, fw)
    return day, np.concatenate([[S, r], lnFS, lnD, iv.ravel(), hs.ravel()]), len(v), None


def build(key, workers=6):
    from pull_opra import underlying
    u = underlying(key)
    days = days_of(u)
    if not days:
        sys.exit(f'no raw days for {key}: run pull_opra.py --underlying {key} pull first')
    recs, used, skipped, kept = [], [], {}, []
    with ProcessPoolExecutor(workers) as ex:
        for i, (day, rec, n, why) in enumerate(ex.map(day_record, [(key, d, snap) for d, snap in days], chunksize=8)):
            if rec is None:
                skipped[day.isoformat()] = why
                continue
            recs.append(rec)
            used.append(n)
            kept.append(day)
            if i % 100 == 0:
                print(f'{day} S {rec[0]:.2f} r {100 * rec[1]:.2f}% quotes {n} grid {np.isfinite(rec[2 + 2 * NT:]).mean():.0%}', flush=True)
    A = np.array(recs)
    A[:, 1] = pd.Series(A[:, 1]).rolling(C.RATE_SMOOTH, min_periods=1).median().values
    # Implied dividend yield at CARRY_TENOR days: F = S e^{(r - q) tau}, D = e^{-r tau}, so
    # q = -(ln D + ln(F/S)) / tau, from the curves; trailing median over CARRY_SMOOTH days.
    t = C.TENORS.index(C.CARRY_TENOR)
    tau = C.CARRY_TENOR / C.DAYS_PER_YEAR
    carry = -(A[:, 2 + NT + t] + A[:, 2 + t]) / tau
    carry = pd.Series(carry).rolling(C.CARRY_SMOOTH, min_periods=1).median().values
    C.OUT.mkdir(parents=True, exist_ok=True)
    binary = C.OUT / f'{key}-surface.bin'
    A.astype('<f4').tofile(binary)
    assert binary.stat().st_size == len(kept) * RECORD * 4, 'surface size does not match the meta'
    used = np.array(used)
    meta = {
        'underlying': key, 'label': u['label'], 'name': u['name'],
        'built': date.today().isoformat(),
        'source': f'Databento {C.DATASET}, {C.SCHEMA}, parents {", ".join(u["parents"])}',
        'dataset': C.DATASET, 'schema': C.SCHEMA, 'roots': list(u['settle']),
        'snapshot': f'{C.SNAPSHOT} ET ({C.EARLY_SNAPSHOT} ET on early-close days)',
        'range': [kept[0].isoformat(), kept[-1].isoformat()],
        'dates': [d.isoformat() for d in kept],
        'early': [d.isoformat() for d, s in days if s != C.SNAPSHOT and d in set(kept)],
        'skipped': skipped,
        'tenors': C.TENORS, 'moneyness': C.MONEYNESS,
        'fields': [{'name': n, 'count': c} for n, c in FIELDS],
        'record': RECORD, 'bytes': int(binary.stat().st_size),
        'units': {'S': 'index points', 'r': 'continuous, per year', 'lnFS': 'ln(F/S)', 'lnD': 'ln D',
                  'iv': 'decimal (0.2 = 20%)', 'hs': 'decimal vol (half the bid-ask in implied vol)'},
        'q': [round(float(x), 6) for x in carry],
        'carry': f'q: implied dividend yield, continuous, per year, -(ln D + ln(F/S)) / tau at {C.CARRY_TENOR} days, '
                 f'trailing median of {C.CARRY_SMOOTH} trading days',
        'quotes': {'total': int(used.sum()), 'min': int(used.min()), 'median': int(np.median(used)), 'max': int(used.max()), 'per_day': used.tolist()},
        'filters': {'days': [C.MIN_DAYS, C.MAX_DAYS], 'parity_band': C.PARITY_BAND, 'min_pairs': C.MIN_PAIRS, 'D_range': list(C.D_RANGE),
                    'rate_tenor_days': C.RATE_TENOR, 'rate_smooth_days': C.RATE_SMOOTH},
    }
    (C.OUT / f'{key}-meta.json').write_text(json.dumps(meta, indent=1))
    stored = np.fromfile(binary, '<f4').astype(float).reshape(len(kept), RECORD)
    validate(u, kept, days, stored)
    fixture(key, kept, stored)
    print(f'{len(kept)} days, {kept[0]} to {kept[-1]}, {binary.stat().st_size / 1e6:.2f} MB, skipped {skipped}')


TENOR_BUCKETS = ([30, 91, 365], ['≤ 1M', '1M to 3M', '3M to 1Y', '> 1Y'])
MONEY_BUCKETS = ([0.8, 0.95, 1.05, 1.2], ['< 0.8', '0.8 to 0.95', '0.95 to 1.05', '1.05 to 1.2', '> 1.2'])


def bucket(x, edges, labels):
    return pd.cut(x, [-np.inf, *edges, np.inf], labels=labels, right=True)


def validate(u, kept, days, stored):
    """Reprice every filtered quote of VALIDATION_DAYS random days from the stored grid, as
    the browser does; errors by tenor and moneyness bucket."""
    rng = np.random.default_rng(C.SEED)
    snaps = dict(days)
    pick = sorted(rng.choice(len(kept), size=min(C.VALIDATION_DAYS, len(kept)), replace=False))
    frames = []
    for i in pick:
        day = kept[i]
        q = prepare(pd.read_parquet(C.RAW / u['key'] / f'{day.isoformat()}.parquet'), day, snaps[day], u)
        rec = split(stored[i])
        model, sigma, F, D = reprice(rec, q['tau'].values, q['strike'].values, q['call'].values)
        q = q.assign(model=model, sigma=sigma, Fc=F, m=q['strike'].values / F)
        q['iv'] = implied_vol(q['mid'].values, F, q['strike'].values, q['tau'].values, D, q['call'].values)
        q['otm'] = np.where(q['call'], q['strike'] >= q['Fc'], q['strike'] < q['Fc'])
        frames.append(q[np.isfinite(q['model'])])
    q = pd.concat(frames)
    q['vol_err'] = 100 * (q['sigma'] - q['iv']).abs()
    q['px_err'] = 100 * (q['model'] - q['mid']).abs() / q['mid']
    q['inside'] = (q['model'] >= q['bid']) & (q['model'] <= q['ask'])
    q['tenor'] = bucket(q['days'], *TENOR_BUCKETS)
    q['moneyness'] = bucket(q['m'], *MONEY_BUCKETS)

    def stats(g):
        o = g[g['otm']]
        return {'quotes': int(len(g)), 'vol_err': float(o['vol_err'].median()) if len(o) else None,
                'px_err': float(g['px_err'].median()), 'inside': float(g['inside'].mean())}
    cells = []
    for (t, m), g in q.groupby(['tenor', 'moneyness'], observed=False):
        cells.append({'tenor': t, 'moneyness': m, **(stats(g) if len(g) else {'quotes': 0, 'vol_err': None, 'px_err': None, 'inside': None})})
    core = q[(q['m'] >= 0.8) & (q['m'] <= 1.2) & (q['days'] >= 7) & (q['days'] <= 365)]
    out = {
        'days': [kept[i].isoformat() for i in pick],
        'note': 'Every filtered quote of the days, repriced from the stored grid with the browser interpolation. '
                'vol_err: median |grid vol - quote implied vol| in vol points, out-of-the-money quotes. '
                'px_err: median |model - mid| / mid in %. inside: share of model prices inside the bid-ask.',
        'tenor_buckets': TENOR_BUCKETS[1], 'moneyness_buckets': MONEY_BUCKETS[1],
        'cells': cells,
        'all': stats(q),
        'core': {'definition': '0.8 <= K/F <= 1.2, 7 days <= tau <= 1 year', **stats(core)},
        'outside_grid': int(sum(len(f) for f in frames) == 0),
    }
    (C.OUT / f'{u["key"]}-validation.json').write_text(json.dumps(out, indent=1))
    print('validation core', out['core'], '| all', out['all'])


def fixture(key, kept, stored):
    """FIXTURE_POINTS random (day, tau, K/F, type) with the Python vol and price, for the
    JavaScript test (tests/backtest.test.mjs)."""
    rng = np.random.default_rng(C.SEED + 1)
    pts = []
    for _ in range(C.FIXTURE_POINTS):
        i = int(rng.integers(len(kept)))
        rec = split(stored[i])
        tau = float(rng.uniform(1, 760)) / C.DAYS_PER_YEAR
        m = float(rng.uniform(0.58, 1.32))
        call = bool(rng.integers(2))
        F = rec['S'] * np.exp(curve_at(rec, 'lnFS', tau))
        K = m * F
        p, sigma, _, _ = reprice(rec, tau, K, call)
        ok = np.isfinite(sigma)
        pts.append({'day': i, 'tau': tau, 'm': m, 'K': float(K), 'type': 'call' if call else 'put',
                    'vol': float(sigma) if ok else None, 'price': float(p) if ok else None})
    (C.OUT / f'{key}-fixture.json').write_text(json.dumps({'points': pts}, indent=0))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--underlying', default='spx')
    ap.add_argument('--workers', type=int, default=6)
    a = ap.parse_args()
    build(a.underlying, a.workers)
