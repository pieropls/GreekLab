"""Probe and pull one daily OPRA quote snapshot per trading day from Databento.

  ../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py --underlying spx probe
  ../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py --underlying spx pull [--workers 8]
  ../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py tbill

Every request is priced first with metadata.get_cost and the running total is kept in
../greeklab-data/spend.json, for the record (there is no cap). The pull is resumable: a day
already saved in raw/<key>/ is skipped, and days are pulled newest first, so a partial history is
always the most recent contiguous span. The API key is read from GreekLab/.env, never printed.
"""
import argparse
import fcntl
import json
import re
import sys
import threading
import time as clock
from collections import deque
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait as waited
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

import config as C

TZ = ZoneInfo(C.TZ)
OSI = re.compile(r'^(\w{1,6})\s*(\d{6})([CP])(\d{8})$')
LOCAL = threading.local()


class LOCK:
    """Read-modify-write of spend.json and the calendar, safe across threads and processes."""
    _thread = threading.Lock()

    def __enter__(self):
        LOCK._thread.acquire()
        C.WORK.mkdir(parents=True, exist_ok=True)
        self.f = open(C.WORK / '.lock', 'w')
        fcntl.flock(self.f, fcntl.LOCK_EX)

    def __exit__(self, *exc):
        fcntl.flock(self.f, fcntl.LOCK_UN)
        self.f.close()
        LOCK._thread.release()


def api_key():
    if C.ENV.exists():
        for line in C.ENV.read_text().splitlines():
            name, _, value = line.partition('=')
            if name.strip() == 'DATABENTO_API_KEY':
                return value.strip().strip('"').strip("'")
    return ''


def client():
    """One Historical client per thread (the HTTP session is not shared)."""
    if not hasattr(LOCAL, 'client'):
        import databento as db
        key = api_key()
        if not key:
            sys.exit('Databento API key missing or rejected: paste it in GreekLab/.env')
        LOCAL.client = db.Historical(key=key)
    return LOCAL.client


def underlying(key):
    u = C.UNDERLYINGS.get(key)
    if u is None:
        sys.exit(f'unknown underlying {key!r}: add it to UNDERLYINGS in scripts/trade/config.py')
    if u['exercise'] != 'european':
        sys.exit(f'{u["label"]} has {u["exercise"]} exercise: the surface and the backtest assume '
                 'European options (Black on the forward), so it is refused')
    return dict(u, key=key)


# Spend ledger: every request is priced first and recorded after it succeeds.
def ledger():
    if C.SPEND.exists():
        return json.loads(C.SPEND.read_text())
    return {'spent': 0.0, 'log': []}


def record(what, cost):
    with LOCK():
        s = ledger()
        s['spent'] = round(s['spent'] + cost, 6)
        s['log'].append({'when': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'what': what, 'cost': round(cost, 6)})
        C.SPEND.write_text(json.dumps(s, separators=(',', ':')))


def params(parents, schema, start, end):
    return dict(dataset=C.DATASET, symbols=parents, stype_in='parent', schema=schema,
                start=start.isoformat(), end=end.isoformat())


def timed(fn, limit):
    """fn() with a wall-clock limit (a stalled connection otherwise hangs for good)."""
    box = {}

    def target():
        try:
            box['value'] = fn()
        except BaseException as ex:
            box['error'] = ex
    t = threading.Thread(target=target, daemon=True)
    t.start()
    t.join(limit)
    if t.is_alive():
        raise TimeoutError(f'no answer in {limit} s')
    if 'error' in box:
        raise box['error']
    return box['value']


class Health:
    """Outcome of the last 50 requests: a 429, or more than 10% of errors, asks the pull to
    halve its workers."""
    def __init__(self):
        self.lock = threading.Lock()
        self.reset()

    def reset(self):
        with self.lock:
            self.recent, self.why = deque(maxlen=50), ''

    def note(self, ex=None):
        with self.lock:
            self.recent.append(ex is None)
            bad = self.recent.count(False)
            if ex is not None and ('429' in str(ex) or 'rate limit' in str(ex).lower()):
                self.why = self.why or '429 (rate limit)'
            elif len(self.recent) == 50 and bad > 5:
                self.why = self.why or f'{bad} errors in the last 50 requests'


HEALTH = Health()


def retried(fn, tries=3, wait=(30, 90), limit=300):
    """The request, then two retries after a pause (Databento's gateway times out on cold days)."""
    for i in range(tries):
        try:
            value = timed(fn, limit)
            HEALTH.note()
            return value
        except Exception as ex:
            if closed(ex):
                HEALTH.note()
                raise
            HEALTH.note(ex)
            if i == tries - 1:
                raise
            clock.sleep(wait[min(i, len(wait) - 1)])


def closed(ex):
    """No symbol resolves on a day the exchange is closed."""
    return 'symbology_invalid_request' in str(ex)


# Calendar of the days tried: snapshot time and counts of each saved day, and closed days.
def calendar_path(u):
    return C.WORK / f'{u["key"]}-calendar.json'


def calendar(u):
    p = calendar_path(u)
    return json.loads(p.read_text()) if p.exists() else {'days': {}, 'closed': [], 'blocked': {}}


def save_calendar(u, update):
    with LOCK():
        cal = calendar(u)
        update(cal)
        cal['closed'] = sorted(set(cal['closed']))
        cal['days'] = dict(sorted(cal['days'].items()))
        calendar_path(u).write_text(json.dumps(cal, indent=1))


def raw_path(u, day):
    return C.RAW / u['key'] / f'{day.isoformat()}.parquet'


def window(day, early):
    a, b = C.EARLY_WINDOW if early else C.WINDOW
    snap = C.EARLY_SNAPSHOT if early else C.SNAPSHOT
    at = lambda hm: datetime.combine(day, time.fromisoformat(hm), TZ)
    return at(a), at(b), at(snap)


def parse_symbols(df, cl, kw):
    """Root, expiry, type and strike from each row's OSI symbol; the definition schema only
    for a symbol that does not parse (logged)."""
    parts = df['symbol'].astype(str).str.extract(OSI)
    bad = parts[0].isna()
    if bad.any():
        print(f'  {bad.sum()} symbols do not parse: using the definition schema', flush=True)
        ids = sorted(df.loc[bad, 'instrument_id'].unique().tolist())
        dkw = dict(kw, schema='definition', symbols=ids, stype_in='instrument_id')
        record(f'definition {kw["start"][:10]}', client().metadata.get_cost(**dkw))
        defs = client().timeseries.get_range(**dkw).to_df().drop_duplicates('instrument_id', keep='last')
        raw = df['instrument_id'].map(defs.set_index('instrument_id')['raw_symbol'])
        parts.loc[bad] = raw[bad].astype(str).str.extract(OSI)
    return pd.DataFrame({
        'root': parts[0].values,
        'expiry': pd.to_datetime(parts[1], format='%y%m%d').dt.strftime('%Y-%m-%d').values,
        'type': parts[2].values,
        'strike': parts[3].astype(float).values / 1000.0,
    })


def resolving(u, day):
    """The parents that resolve on a day (a weekly root can start later than its monthly)."""
    start, end, _ = window(day, False)
    found = []
    for parent in u['parents']:
        try:
            retried(lambda: client().metadata.get_record_count(**params([parent], C.SCHEMA, start, end)))
            found.append(parent)
        except Exception as ex:
            if not closed(ex):
                raise
    return found


def pull_day(u, day, parents=None):
    """Save one day's snapshot: each instrument's last record at or before the snapshot.
    Returns 'saved', 'have', 'closed' or 'blocked'."""
    ds = day.isoformat()
    if raw_path(u, day).exists():
        return 'have'
    cl = client()
    parents = parents or u['parents']
    for early in (False, True):
        start, end, snap = window(day, early)
        kw = params(parents, C.SCHEMA, start, end)
        try:
            n = retried(lambda: cl.metadata.get_record_count(**kw))
        except Exception as ex:
            if closed(ex):
                if len(parents) > 1:
                    try:
                        some = resolving(u, day)
                    except Exception as ex2:
                        save_calendar(u, lambda cal: cal['blocked'].__setitem__(ds, str(ex2).splitlines()[0][:120]))
                        return 'blocked'
                    if some and some != parents:
                        return pull_day(u, day, some)
                save_calendar(u, lambda cal: cal['closed'].append(ds))
                return 'closed'
            save_calendar(u, lambda cal: cal['blocked'].__setitem__(ds, str(ex).splitlines()[0][:120]))
            return 'blocked'
        if n == 0:
            continue
        try:
            cost = retried(lambda: cl.metadata.get_cost(**kw))
            store = retried(lambda: cl.timeseries.get_range(**kw), limit=600)
        except Exception as ex:
            save_calendar(u, lambda cal: cal['blocked'].__setitem__(ds, str(ex).splitlines()[0][:120]))
            return 'blocked'
        record(f'{u["key"]} {C.SCHEMA} {ds} {start:%H:%M}-{end:%H:%M}', cost)
        df = store.to_df(map_symbols=True)
        df = df[df.index <= snap].sort_index(kind='stable').groupby('instrument_id').tail(1).reset_index()
        p = parse_symbols(df, cl, kw)
        out = pd.DataFrame({
            'date': ds, **p,
            'bid': df['bid_px_00'].astype(float).values, 'ask': df['ask_px_00'].astype(float).values,
            'bid_size': df['bid_sz_00'].astype('int64').values, 'ask_size': df['ask_sz_00'].astype('int64').values,
        })
        raw_path(u, day).parent.mkdir(parents=True, exist_ok=True)
        out.to_parquet(raw_path(u, day), index=False)

        def done(cal):
            cal['days'][ds] = {'snapshot': snap.strftime('%H:%M'), 'records': int(n), 'instruments': len(out)}
            if parents != u['parents']:
                cal['days'][ds]['parents'] = parents
            cal['blocked'].pop(ds, None)
        save_calendar(u, done)
        return 'saved'
    save_calendar(u, lambda cal: cal['closed'].append(ds))
    return 'closed'


def last_full_day():
    """The last day whose whole session the dataset covers."""
    end = pd.Timestamp(retried(lambda: client().metadata.get_dataset_range(dataset=C.DATASET))['end']).tz_convert(C.TZ)
    day = end.date() if end.time() >= time(16, 15) else end.date() - timedelta(days=1)
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day


def weekdays(first, last):
    return [d.date() for d in pd.bdate_range(first, last)]


def period(u):
    last = last_full_day()
    if C.PERIOD_MONTHS is None:
        first = pd.Timestamp(retried(lambda: client().metadata.get_dataset_range(dataset=C.DATASET))['start']).date()
    else:
        first = (pd.Timestamp(last) - pd.DateOffset(months=C.PERIOD_MONTHS) + pd.Timedelta(days=1)).date()
    return first, last


def stamp():
    return datetime.now(TZ).strftime('%Y-%m-%d %H:%M:%S')


def pull_days(u, days, workers=8):
    """Pull the days in the order given, `workers` at a time. On a 429 or more than 10% of
    errors over the last 50 requests, stop submitting, let the running days finish, halve
    the workers and go on with the rest."""
    tally, todo = {}, list(days)
    while todo:
        HEALTH.reset()
        with ThreadPoolExecutor(workers) as ex:
            running = {}
            while todo or running:
                while todo and len(running) < workers and not HEALTH.why:
                    day = todo.pop(0)
                    running[ex.submit(pull_day, u, day)] = day
                if not running:
                    break
                finished, _ = waited(running, return_when=FIRST_COMPLETED)
                for f in finished:
                    day = running.pop(f)
                    try:
                        status = f.result()
                    except Exception as e:
                        status = 'blocked'
                        save_calendar(u, lambda cal: cal['blocked'].__setitem__(day.isoformat(), str(e).splitlines()[0][:120]))
                    tally[status] = tally.get(status, 0) + 1
                    if status in ('saved', 'blocked'):
                        print(f'{stamp()} {day} {status} ({workers} workers)', flush=True)
        if todo and HEALTH.why:
            new = max(1, workers // 2)
            print(f'{stamp()} {HEALTH.why}: workers {workers} -> {new}, {len(todo)} days left', flush=True)
            workers = new
            clock.sleep(60)
    return tally, workers


def pull(u, workers=8):
    first, last = period(u)
    days = [d for d in weekdays(first, last) if d.isoformat() not in calendar(u)['closed']][::-1]
    print(f'{stamp()} {u["label"]}: {first} to {last}, {len(days)} weekdays to check, newest first, {workers} workers', flush=True)
    tally, workers = pull_days(u, days, workers)
    again = sorted(calendar(u)['blocked'], reverse=True)
    if again:
        print(f'{stamp()} retrying the {len(again)} blocked days', flush=True)
        retry, workers = pull_days(u, [date.fromisoformat(d) for d in again], workers)
        tally = {k: tally.get(k, 0) + retry.get(k, 0) for k in set(tally) | set(retry)}
    cal = calendar(u)
    print(f'{stamp()} tally', tally, '| saved days', sum(1 for d in cal['days'] if first.isoformat() <= d <= last.isoformat()),
          '| blocked', sorted(cal['blocked']), flush=True)
    print(f'{stamp()} pull complete', flush=True)


# ---------------------------------------------------------------------------
# T-bills: FRED DTB3, the 3-month bill on a discount basis, as a bond-equivalent yield.

def tbill():
    import io
    import urllib.request
    for i in range(C.TBILL_TRIES):
        try:
            text = urllib.request.urlopen(C.TBILL_URL, timeout=60).read().decode()
            break
        except Exception as ex:
            print(f'{stamp()} FRED try {i + 1} of {C.TBILL_TRIES}: {str(ex)[:120]}', flush=True)
            if i == C.TBILL_TRIES - 1:
                sys.exit('FRED unreachable: the engine falls back to the parity-implied rate of the surface')
            clock.sleep(C.TBILL_WAIT)
    df = pd.read_csv(io.StringIO(text))
    df.columns = ['date', 'd']
    df['d'] = pd.to_numeric(df['d'], errors='coerce').ffill() / 100
    df = df[df['date'] >= C.TBILL_FROM].dropna()
    y = 365 * df['d'] / (360 - 91 * df['d'])
    out = {'source': 'FRED, series DTB3: 3-month Treasury bill, secondary market rate, discount basis, daily',
           'url': C.TBILL_URL, 'retrieved': date.today().isoformat(),
           'conversion': 'bond-equivalent yield y = 365 d / (360 - 91 d), d the discount rate; holidays forward-filled',
           'accrual': 'cash grows by y x (calendar days elapsed) / 365, at the yield of the previous day',
           'dates': df['date'].tolist(), 'yield': [round(float(v), 6) for v in y]}
    C.OUT.mkdir(parents=True, exist_ok=True)
    (C.OUT / 'tbill.json').write_text(json.dumps(out, separators=(',', ':')))
    print(f'tbill.json: {len(df)} days, {df["date"].iloc[0]} to {df["date"].iloc[-1]}, last yield {100 * y.iloc[-1]:.2f}%')


# ---------------------------------------------------------------------------
# Probe: what the dataset holds, what it costs, how the window looks (section 2 of the spec).

def bucket(x, edges, labels):
    return pd.cut(x, [-np.inf, *edges, np.inf], labels=labels, right=True)


TENOR_BUCKETS = ([30, 91, 365], ['≤ 1M', '1M to 3M', '3M to 1Y', '> 1Y'])
MONEY_BUCKETS = ([0.8, 0.95, 1.05, 1.2], ['< 0.8', '0.8 to 0.95', '0.95 to 1.05', '1.05 to 1.2', '> 1.2'])


def table(df, cols):
    lines = ['| ' + ' | '.join(cols) + ' |', '|' + '---|' * len(cols)]
    lines += ['| ' + ' | '.join(str(v) for v in row) + ' |' for row in df[cols].itertuples(index=False)]
    return '\n'.join(lines)


def probe(u):
    import build_surface as B
    cl = client()
    rng = retried(lambda: cl.metadata.get_dataset_range(dataset=C.DATASET))
    first = pd.Timestamp(rng['start']).date()
    last = last_full_day()
    out = [f'# Batch 08 probe: {u["label"]}', '',
           f'Run {datetime.now(TZ):%Y-%m-%d %H:%M} ET. Dataset {C.DATASET}, schema {C.SCHEMA}, parents {", ".join(u["parents"])}.', '',
           '## 1. Range', '',
           f'Available from {rng["start"][:10]} to {rng["end"][:16]} UTC. Last full trading day: {last}.', '']

    # 2. Cost of one day's window, one day per year, and the projection (cached in work/:
    # the metadata calls take minutes)
    cache = C.WORK / f'{u["key"]}-probe-cache.json'
    cached = json.loads(cache.read_text()) if cache.exists() else {}
    rows = cached.get('costs', [])
    for year in ([] if rows else range(first.year, last.year + 1)):
        day = max(date(year, 6, 15), first) if year < last.year else last
        while True:
            start, end, _ = window(day, False)
            kw = params(u['parents'], C.SCHEMA, start, end)
            try:
                cost = retried(lambda: cl.metadata.get_cost(**kw))
                size = retried(lambda: cl.metadata.get_billable_size(**kw))
                count = retried(lambda: cl.metadata.get_record_count(**kw))
                if count:
                    print(f'cost {day}: ${cost:.2f}, {size / 1e6:.1f} MB, {count:,} records', flush=True)
                    break
            except Exception as ex:
                if not closed(ex):
                    raise
            day += timedelta(days=1)
        y0, y1 = max(date(year, 1, 1), first), min(date(year, 12, 31), last)
        tdays = round(len(weekdays(y0, y1)) * 252 / 261)
        rows.append(dict(year=year, day=day.isoformat(), cost=cost, mb=size / 1e6, records=count, tdays=tdays))
    cached['costs'] = rows
    cache.write_text(json.dumps(cached, indent=1))
    cdf = pd.DataFrame(rows)
    cdf['year cost'] = cdf['cost'] * cdf['tdays']
    cdf['year GB'] = cdf['mb'] * cdf['tdays'] / 1e3
    full_cost, full_gb = cdf['year cost'].sum(), cdf['year GB'].sum()
    show = cdf.assign(**{'cost of the day ($)': cdf['cost'].map('{:.2f}'.format), 'billable MB': cdf['mb'].map('{:.1f}'.format),
                         'records': cdf['records'].map('{:,}'.format), 'trading days': cdf['tdays'],
                         'projected year ($)': cdf['year cost'].map('{:.2f}'.format), 'projected year (GB)': cdf['year GB'].map('{:.1f}'.format)})
    out += ['## 2. Cost', '',
            f'One window ({C.WINDOW[0]} to {C.WINDOW[1]} ET) on one day per year, priced with `metadata.get_cost`; '
            'trading days estimated as 252/261 of the weekdays.', '',
            table(show, ['year', 'day', 'cost of the day ($)', 'billable MB', 'records', 'trading days', 'projected year ($)', 'projected year (GB)']), '',
            f'Projected full history ({first} to {last}): ${full_cost:.2f}, {full_gb:.1f} GB billable. '
            f'At $0.00 per window this key is billed nothing for OPRA (the plan includes it); the billable size is the measure of the volume.', '']

    # Other underlyings: do the parents resolve, and the cost of one day
    rows = cached.get('parents', [])
    for key, v in ([] if rows else C.UNDERLYINGS.items()):
        for parent in v['parents']:
            start, end, _ = window(last, False)
            kw = params([parent], C.SCHEMA, start, end)
            try:
                rows.append(dict(key=key, parent=parent, resolves='yes', records=f'{retried(lambda: cl.metadata.get_record_count(**kw)):,}',
                                 cost=f'{retried(lambda: cl.metadata.get_cost(**kw)):.2f}'))
                print('parent', key, parent, rows[-1]['records'], flush=True)
            except Exception as ex:
                rows.append(dict(key=key, parent=parent, resolves='no: ' + str(ex).splitlines()[0][:60], records='', cost=''))
    cached['parents'] = rows
    cache.write_text(json.dumps(cached, indent=1))
    out += [f'Parents of every underlying in the config, one window on {last}:', '',
            table(pd.DataFrame(rows), ['key', 'parent', 'resolves', 'records', 'cost']), '']

    # 3. The last 20 trading days
    candidates = weekdays(last - timedelta(days=C.PROBE_DAYS * 7 // 5 + 10), last)
    pull_days(u, candidates)
    cal = calendar(u)
    days = [d for d in candidates if d.isoformat() in cal['days']][-C.PROBE_DAYS:]
    rows, spreads, covers = [], [], []
    for day in days:
        raw = pd.read_parquet(raw_path(u, day))
        snap = cal['days'][day.isoformat()]['snapshot']
        q = B.prepare(raw, day, snap, u, filtered=False)
        two = (q['bid'] > 0) & (q['ask'] > q['bid'])
        f = B.prepare(raw, day, snap, u)
        fw = B.forwards(f)
        v = B.vols(f, fw)
        tau = q['days']
        rows.append({'day': day.isoformat(), 'instruments': f'{len(q):,}', 'expiries': q['expiry'].nunique(),
                     'shortest (days)': f'{tau.min():.2f}', 'longest (days)': f'{tau.max():.0f}',
                     'strikes (% of F)': f'{100 * v["m"].min():.0f} to {100 * v["m"].max():.0f}',
                     'two-sided': f'{100 * two.mean():.1f}%'})
        spreads.append(v)
        covers.append((day, raw))
    out += [f'## 3. The last {C.PROBE_DAYS} trading days', '',
            'Instruments quoted in the window (each instrument\'s last record at or before the snapshot), expiries, '
            'shortest and longest expiry, strike range of the filtered out-of-the-money quotes in % of their '
            'expiry\'s forward, share of instruments with a two-sided quote (bid > 0, ask > bid).', '',
            table(pd.DataFrame(rows), list(rows[0])), '']

    # 4. Spreads by tenor and moneyness
    s = pd.concat(spreads)
    s['tenor'] = bucket(s['days'], *TENOR_BUCKETS)
    s['moneyness'] = bucket(s['m'], *MONEY_BUCKETS)
    s['hs_pct'] = 100 * (s['ask'] - s['bid']) / 2 / s['mid']
    g = s.groupby(['tenor', 'moneyness'], observed=False)
    pct = g['hs_pct'].median().unstack()
    vol = 100 * g['hs'].median().unstack()
    cnt = g.size().unstack()
    def grid_table(t, fmt):
        cols = list(t.columns)
        lines = ['| tenor | ' + ' | '.join(f'K/F {c}' for c in cols) + ' |', '|' + '---|' * (len(cols) + 1)]
        for idx, row in t.iterrows():
            lines.append(f'| {idx} | ' + ' | '.join('n/a' if pd.isna(x) else fmt.format(x) for x in row) + ' |')
        return '\n'.join(lines)
    out += ['## 4. Spreads', '',
            f'Filtered out-of-the-money quotes over the {C.PROBE_DAYS} days, median half-spread.', '',
            '*In % of mid*', '', grid_table(pct, '{:.1f}%'), '',
            '*In implied-vol points* (half the difference of the bid and ask implied vols)', '', grid_table(vol, '{:.2f}'), '',
            '*Number of quotes*', '', grid_table(cnt, '{:,.0f}'), '']

    # 5. Coverage against open interest
    out += ['## 5. Coverage of the window', '']
    stat_cost = 0.0
    kws = []
    for day, _ in covers:
        start = datetime.combine(day, time(0, 0), TZ)
        kw = params(u['parents'], 'statistics', start, window(day, False)[2])
        stat_cost += retried(lambda: cl.metadata.get_cost(**kw))
        kws.append((day, kw))
    if stat_cost > C.OI_COST_LIMIT:
        out += [f'Skipped: the statistics schema costs ${stat_cost:.2f} for the {C.PROBE_DAYS} days (limit ${C.OI_COST_LIMIT:.2f}).', '']
    else:
        rows = []
        raws = dict(covers)

        def fetch(item):
            day, kw = item
            st = retried(lambda: client().timeseries.get_range(**kw), limit=600)
            record(f'{u["key"]} statistics {day}', retried(lambda: client().metadata.get_cost(**kw)))
            print('statistics', day, flush=True)
            return st.to_df(map_symbols=True)
        with ThreadPoolExecutor(8) as ex:
            frames = list(ex.map(fetch, kws))
        for (day, kw), sdf in zip(kws, frames):
            oi = sdf[sdf['stat_type'] == 9].sort_index().groupby('symbol').tail(1)
            oi = oi[oi['quantity'] > 100]
            parts = oi['symbol'].astype(str).str.extract(OSI)
            keyed = set(zip(parts[0], pd.to_datetime(parts[1], format='%y%m%d').dt.strftime('%Y-%m-%d'), parts[2], parts[3].astype(float) / 1000))
            raw = raws[day]
            quoted = set(zip(raw['root'], raw['expiry'], raw['type'], raw['strike']))
            two = raw[(raw['bid'] > 0) & (raw['ask'] > raw['bid'])]
            two = set(zip(two['root'], two['expiry'], two['type'], two['strike']))
            rows.append({'day': day.isoformat(), 'OI > 100': f'{len(keyed):,}', 'quoted in the window': f'{100 * len(keyed & quoted) / max(len(keyed), 1):.1f}%',
                         'two-sided in the window': f'{100 * len(keyed & two) / max(len(keyed), 1):.1f}%'})
        cov = pd.DataFrame(rows)
        worst = min(float(x[:-1]) for x in cov['quoted in the window'])
        out += [f'Statistics schema (open interest, stat_type 9), cost ${stat_cost:.2f} for the {C.PROBE_DAYS} days. '
                'Instruments with open interest above 100 contracts that day, and the share of them with a record in the window.', '',
                table(cov, list(cov.columns)), '',
                f'Lowest coverage: {worst:.1f}%. ' + ('Above 90% on every day: the window stays as it is.' if worst >= 90 else
                                                     'Below 90% on some day: the window needs widening (see the progress file).'), '']
    out += [f'Spend so far: ${ledger()["spent"]:.2f} (spend.json).', '']
    (C.SPECS / 'batch-08-probe.md').write_text('\n'.join(out))
    print('\n'.join(out))


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--underlying', default='spx')
    ap.add_argument('--workers', type=int, default=8)
    ap.add_argument('command', choices=['probe', 'pull', 'tbill'])
    a = ap.parse_args()
    if a.command == 'tbill':
        tbill()
    elif a.command == 'pull':
        pull(underlying(a.underlying), a.workers)
    else:
        probe(underlying(a.underlying))
