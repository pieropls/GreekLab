"""Probe and pull one daily OPRA quote snapshot per trading day from Databento.

  ../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py --underlying spx probe
  ../greeklab-data/.venv/bin/python scripts/trade/pull_opra.py --underlying spx pull

Every request is priced first with metadata.get_cost and the running total is kept in
../greeklab-data/spend.json, for the record (there is no cap). The pull is resumable: a day
already saved in raw/ is skipped. The API key is read from GreekLab/.env, never printed.
"""
import argparse
import json
import sys
from datetime import datetime, timezone

import config as C


def api_key():
    if C.ENV.exists():
        for line in C.ENV.read_text().splitlines():
            name, _, value = line.partition('=')
            if name.strip() == 'DATABENTO_API_KEY':
                return value.strip().strip('"').strip("'")
    return ''


def client():
    import databento as db
    key = api_key()
    if not key:
        sys.exit('Databento API key missing: paste it in GreekLab/.env')
    return db.Historical(key=key)


def underlying(key):
    u = C.UNDERLYINGS.get(key)
    if u is None:
        sys.exit(f'unknown underlying {key!r}: add it to UNDERLYINGS in scripts/trade/config.py')
    if u['exercise'] != 'european':
        sys.exit(f'{u["label"]} has {u["exercise"]} exercise: the surface and the backtest assume '
                 'European options (Black on the forward), so it is refused')
    return u


# Spend ledger: every paid request is priced first and recorded after it succeeds.
def ledger():
    if C.SPEND.exists():
        return json.loads(C.SPEND.read_text())
    return {'spent': 0.0, 'log': []}


def record(what, cost):
    s = ledger()
    s['spent'] = round(s['spent'] + cost, 6)
    s['log'].append({'when': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'what': what, 'cost': round(cost, 6)})
    C.SPEND.write_text(json.dumps(s, indent=1))


def probe(cl, u):
    raise NotImplementedError('step A2')


def pull(cl, u):
    raise NotImplementedError('step A3')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--underlying', default='spx')
    ap.add_argument('command', choices=['probe', 'pull'])
    a = ap.parse_args()
    u = underlying(a.underlying)
    {'probe': probe, 'pull': pull}[a.command](client(), u)
