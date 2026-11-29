"""Trade pipeline settings: paths, dates, grids, snapshot time. No logic.

Raw OPRA data lives outside the repo, in ../greeklab-data (never committed). Only the
derived files in _gen/trade/ are committed. The Databento key is read from GreekLab/.env.
"""
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DATA = REPO.parent / 'greeklab-data'
RAW = DATA / 'raw'
WORK = DATA / 'work'
SPEND = DATA / 'spend.json'
ENV = REPO / '.env'
OUT = REPO / '_gen' / 'trade'
SPECS = REPO.parent / 'greeklab-specs'

# Databento
DATASET = 'OPRA.PILLAR'
SCHEMA = 'cbbo-1m'
# No spending cap: each request is priced with get_cost and logged in SPEND, for the record

# The daily snapshot (America/New_York); early-close days use the second set
TZ = 'America/New_York'
WINDOW = ('15:40', '15:46')
SNAPSHOT = '15:45'
EARLY_WINDOW = ('12:40', '12:46')
EARLY_SNAPSHOT = '12:45'
SETTLE_TIME = {'open': '09:30', 'close': '16:00'}

# Period built: the most recent PERIOD_MONTHS of available data (None = the full history)
PERIOD_MONTHS = None

# Cash: FRED DTB3 (3-month Treasury bill, secondary market, discount basis, daily, in %),
# converted to a bond-equivalent yield y = 365 d / (360 - 91 d); public data, committed
TBILL_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTB3'
TBILL_FROM = '2013-01-01'
TBILL_TRIES, TBILL_WAIT = 3, 900     # three tries over 30 minutes

# Implied dividend yield (total-return benchmark): from the curves at this tenor, smoothed
CARRY_TENOR = 30                     # days
CARRY_SMOOTH = 5                     # trading days, trailing median

# Surface grid
TENORS = [7, 14, 30, 60, 91, 182, 273, 365, 547, 730]                 # calendar days
MONEYNESS = [round(0.60 + 0.05 * i, 2) for i in range(15)]           # K/F, 0.60 to 1.30
DAYS_PER_YEAR = 365

# Filters and fits
MIN_DAYS, MAX_DAYS = 1, 800          # time to expiry kept, calendar days
WIDE_BID = 1.0                       # below this bid, ask must be at most WIDE_MULT x bid
WIDE_MULT = 3.0
PARITY_BAND = 0.10                   # strikes within 10% of the at-the-money strike
MIN_PAIRS = 5
D_RANGE = (0.80, 1.01)
RATE_TENOR = 30                      # days: expiry used for the short rate
RATE_SMOOTH = 5                      # trading days, rolling median

# Validation and the JavaScript fixture
VALIDATION_DAYS = 50
FIXTURE_POINTS = 1000
SEED = 7

# Probe
PROBE_DAYS = 20
OI_COST_LIMIT = 2.0                  # dollars, for the open-interest coverage check

# Market episodes shown when inside the data (the same for the three indices)
EVENTS = [('Aug 2015', '2015-08-17', '2015-09-04'), ('Feb 2018', '2018-01-29', '2018-02-16'),
          ('Mar 2020', '2020-02-19', '2020-04-09'), ('2022', '2022-01-03', '2022-12-30')]

UNDERLYINGS = {
    'spx': dict(name='S&P 500', label='SPX', parents=['SPX.OPT', 'SPXW.OPT'],
                prefer_root='SPXW',               # when two roots share an expiry
                settle={'SPX': 'open', 'SPXW': 'close'},
                strike_step=5, exercise='european', live=True, events=EVENTS),
    'ndx': dict(name='Nasdaq-100', label='NDX', parents=['NDX.OPT', 'NDXP.OPT'], prefer_root='NDXP',
                settle={'NDX': 'open', 'NDXP': 'close'}, strike_step=10, exercise='european', live=True, events=EVENTS),
    'rut': dict(name='Russell 2000', label='RUT', parents=['RUT.OPT', 'RUTW.OPT'], prefer_root='RUTW',
                settle={'RUT': 'open', 'RUTW': 'close'}, strike_step=5, exercise='european', live=True, events=EVENTS),
}
