"""Build the daily implied-volatility surface from the raw OPRA snapshots.

  ../greeklab-data/.venv/bin/python scripts/trade/build_surface.py --underlying spx

Per trading day: filters, forward and discount per expiry from put-call parity, spot and
short rate, out-of-the-money implied vols, the fixed (tenor, K/F) grid, the curves. Writes
_gen/trade/<key>-meta.json, <key>-surface.bin, <key>-validation.json, <key>-fixture.json.
"""
import argparse

import config as C


def build(key):
    raise NotImplementedError('step B1')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--underlying', default='spx')
    build(ap.parse_args().underlying)
