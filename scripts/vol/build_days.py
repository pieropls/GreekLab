"""The two days of the volatility tutorial (volatility/surface.html): every SPX and SPXW quote
of the 15:45 New York snapshot, as saved by the Trade pipeline.

  ../greeklab-data/.venv/bin/python scripts/vol/build_days.py

Days: 16 Mar 2020 (the record VIX close) and a calm day, the most recent Wednesday of the data
that is not within two trading days of a holiday or an early close, not a monthly expiry day,
and whose VIX close (FRED VIXCLS) is between 12 and 18.

Writes _gen/vol/spx-<date>-vols.json per day, derived data only (no raw quote leaves
../greeklab-data): the expiries (date, root, settlement AM/PM, tau in years of 365 days from the
snapshot to settlement, and F and D from the reference parity, scripts/vol/surface.py, on the
real quotes) and, per quote, its expiry index, type, strike, iv (the mid's implied vol, rounded
to 4 decimals) and s (the relative spread (ask - bid) / mid, rounded to 3 decimals); zero bids
(s = 2) and crossed quotes (s < 0) included. Quotes without a mid vol (no forward for their
expiry, a mid outside the no-arbitrage bounds) are dropped and counted. The page and the
reference rebuild bid and ask from iv and s. OPRA sends no bid price when nobody bids: read as 0.
"""
import json
import math
import sys
import urllib.request
from datetime import date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'trade'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_surface as B  # noqa: E402  (the Trade pipeline: filters and parity for the spot proxy)
import config as C  # noqa: E402
import surface as R  # noqa: E402  (the tutorial's reference: clean, parity, implied vols)

OUT = C.REPO / '_gen' / 'vol'
VIX_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=VIXCLS'
VIX_CACHE = C.WORK / 'vixcls.csv'
STRESS = '2020-03-16'
CALM_VIX = (12.0, 18.0)
SETTLE = {'SPX': ('AM', '09:30'), 'SPXW': ('PM', '16:00')}
TZ = ZoneInfo(C.TZ)
YEAR = 365 * 86400


def vixcls():
    """FRED VIXCLS as {date: close}; downloaded once (Python's default client), cached outside the repo."""
    if not VIX_CACHE.exists():
        VIX_CACHE.write_text(urllib.request.urlopen(VIX_URL, timeout=120).read().decode())
    rows = [line.split(',') for line in VIX_CACHE.read_text().strip().split('\n')[1:]]
    return {d: float(v) for d, v in rows if v not in ('', '.')}


def monthly_expiry(d):
    """Third Friday of d's month, or the Thursday before when that Friday is a market holiday."""
    first = d.replace(day=1)
    friday = first + timedelta(days=(4 - first.weekday()) % 7 + 14)
    return friday


def calm_day(cal, vix):
    days = sorted(cal['days'])
    closed = set(cal['closed'])
    early = {d for d, v in cal['days'].items() if v['snapshot'] != C.SNAPSHOT}
    log = []
    for i in range(len(days) - 1, 1, -1):
        d = days[i]
        dd = date.fromisoformat(d)
        if dd.weekday() != 2:
            continue
        if i + 2 >= len(days):
            log.append(f'{d}: fewer than two trading days after it in the data')
            continue
        window = days[i - 2:i + 3]
        span = [(date.fromisoformat(window[0]) + timedelta(days=j)).isoformat()
                for j in range((date.fromisoformat(window[-1]) - date.fromisoformat(window[0])).days + 1)]
        why = []
        if any(x in closed for x in span):
            why.append('holiday within two trading days')
        if any(x in early for x in window):
            why.append('early close within two trading days')
        fri = monthly_expiry(dd)
        exp = fri - timedelta(days=1) if fri.isoformat() in closed else fri
        if exp == dd:
            why.append('monthly expiry day')
        v = vix.get(d)
        if v is None or not (CALM_VIX[0] <= v <= CALM_VIX[1]):
            why.append(f'VIX close {v}')
        log.append(f'{d}: ' + ('; '.join(why) if why else f'chosen (VIX close {v})'))
        if not why:
            return d, log
    raise SystemExit('no calm day found')


def spot_proxy(raw, day, snap):
    """As in the Trade pipeline: the parity forward of the shortest valid expiry."""
    u = C.UNDERLYINGS['spx']
    fw = B.forwards(B.prepare(raw, date.fromisoformat(day), snap, u))
    return float(fw['F'].iloc[0])


def tbill(day):
    t = json.loads((C.OUT / 'tbill.json').read_text())
    i = t['dates'].index(day) if day in t['dates'] else max(j for j, x in enumerate(t['dates']) if x <= day)
    return t['yield'][i]


def build(day, label, vix, cal):
    snap = cal['days'][day]['snapshot']
    raw = pd.read_parquet(C.RAW / 'spx' / f'{day}.parquet')
    q = raw.copy()
    # Before 2015 the AM monthlies carry the Saturday after their last trading day (OSI): the Friday
    sat = {e: (date.fromisoformat(e) - timedelta(days=1)).isoformat() for e in set(q['expiry']) if date.fromisoformat(e).weekday() == 5}
    q['expiry'] = q['expiry'].map(lambda e: sat.get(e, e))
    q['bid'] = q['bid'].fillna(0.0)
    t0 = datetime.combine(date.fromisoformat(day), time.fromisoformat(snap), TZ)
    ex = q[['expiry', 'root']].drop_duplicates()
    ex['settle'] = ex['root'].map(lambda r: SETTLE[r][0])
    ex['tau'] = [(datetime.combine(date.fromisoformat(e), time.fromisoformat(SETTLE[r][1]), TZ) - t0).total_seconds() / YEAR
                 for e, r in zip(ex['expiry'], ex['root'])]
    ex = ex.sort_values(['tau', 'root']).reset_index(drop=True)
    idx = {(e, r): i for i, (e, r) in enumerate(zip(ex['expiry'], ex['root']))}
    q['e'] = [idx[(e, r)] for e, r in zip(q['expiry'], q['root'])]
    q = q.sort_values(['e', 'strike', 'type']).reset_index(drop=True)
    taus = [round(float(t), 12) for t in ex['tau']]
    spot = round(spot_proxy(raw, day, snap), 4)
    # The reference parity on the real quotes (prices rounded to the cent, as quoted): F and D.
    two = lambda v: round(float(v), 2)
    Q = dict(day=dict(spot=spot), n=len(q), e=[int(x) for x in q['e']], call=[t == 'C' for t in q['type']], K=[float(k) for k in q['strike']],
             bid=[two(b) for b in q['bid']], ask=[two(a) for a in q['ask']],
             expiries=[dict(i=i, date=d, root=r, settle=st, tau=t, monthly=r == 'SPX') for i, (d, r, st, t) in enumerate(zip(ex['expiry'], ex['root'], ex['settle'], taus))])
    P = R.parity(Q, R.clean(Q, R.DEFAULTS))
    keep, iv, sp, why = [], [], [], {'no forward': 0, 'outside the no-arbitrage bounds': 0}
    for i in range(Q['n']):
        p = P.get(Q['e'][i])
        if not p or 'F' not in p:
            why['no forward'] += 1
            continue
        b, a = Q['bid'][i], Q['ask'][i]
        mid = 0.5 * (b + a)
        vol, _ = R.implied_vol(mid, p['F'], Q['K'][i], taus[Q['e'][i]], p['D'], Q['call'][i])
        if not math.isfinite(vol):
            why['outside the no-arbitrage bounds'] += 1
            continue
        keep.append(i)
        iv.append(round(vol, 4))
        sp.append(round((a - b) / mid, 3))
    dropped = Q['n'] - len(keep)
    fd = lambda e, k: float(P[e][k]) if e in P and k in P[e] else None
    meta = dict(
        date=day, label=label, snapshot=snap, timezone=C.TZ, underlying='SPX', name='S&P 500',
        contracts=int(len(q)), quotes=len(keep), dropped=dict(why, total=dropped), expiry_count=int(len(ex)),
        vix_close=vix[day], spot=spot, tbill_3m=tbill(day),
        source='OPRA (Databento OPRA.PILLAR, cbbo-1m): the consolidated best bid and offer of every SPX and SPXW option at the snapshot, reduced here to derived values (implied vols, relative spreads, parity forwards and discount factors); VIX close: FRED VIXCLS; 3-month T-bill: FRED DTB3 as a bond-equivalent yield (_gen/trade/tbill.json)',
        notes='tau: years of 365 days from the snapshot to settlement (AM: 09:30 New York on the expiry date, the SPX monthlies; PM: 16:00, the SPXW weeklies). F, D: the reference parity (scripts/vol/surface.py) on the real quotes, null where an expiry has no forward. Per quote: iv, the implied vol of the mid (Black on F and D), rounded to 4 decimals; s, the relative spread (ask - bid) / mid, rounded to 3 decimals (a missing bid is 0, so s = 2). Rebuild: mid = D * black(F, K, tau, iv), bid = mid * (1 - s/2), ask = mid * (1 + s/2). spot: the parity forward of the shortest expiry with at least one day to go, as in the Trade pipeline. contracts: the quotes of the snapshot; quotes: those kept here; dropped: those without a mid vol.',
    )
    out = dict(meta,
               expiries=dict(date=list(ex['expiry']), root=list(ex['root']), settle=list(ex['settle']), tau=taus,
                             F=[fd(e, 'F') for e in range(len(ex))], D=[fd(e, 'D') for e in range(len(ex))]),
               quotes=dict(e=[Q['e'][i] for i in keep], type=''.join('C' if Q['call'][i] else 'P' for i in keep),
                           strike=[int(Q['K'][i]) if Q['K'][i] % 1 == 0 else Q['K'][i] for i in keep], iv=iv, s=sp))
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f'spx-{day}-vols.json'
    path.write_text(json.dumps(out, separators=(',', ':')))
    print(f'{day} ({label}): {len(keep)} of {len(q)} quotes kept, {dropped} dropped {why}, {len(ex)} expiries '
          f'({sum(1 for e in range(len(ex)) if fd(e, "F") is not None)} with a forward), VIX close {vix[day]}, spot {spot:.2f}, {path.stat().st_size / 1e6:.2f} MB')
    return day


def main():
    cal = json.loads((C.WORK / 'spx-calendar.json').read_text())
    vix = vixcls()
    calm, log = calm_day(cal, vix)
    print('\n'.join(log))
    days = [build(calm, 'calm', vix, cal), build(STRESS, 'stress', vix, cal)]
    (OUT / 'days.json').write_text(json.dumps(dict(
        days=[dict(date=d, label=lb, vix_close=vix[d], file=f'spx-{d}-vols.json', ref=f'spx-{d}-vols-ref.json') for d, lb in ((calm, 'calm'), (STRESS, 'stress'))],
        rule='calm: the most recent Wednesday of the data not within two trading days of a holiday or an early close, not a monthly expiry day, VIX close (FRED VIXCLS) between 12 and 18',
        candidates=log), indent=1) + '\n')
    return days


if __name__ == '__main__':
    main()
