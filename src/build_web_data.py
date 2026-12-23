"""
build_web_data.py — Build data/web/surfclim.json, the only data file the dashboard reads.

Run from the repo root (process_all.py calls it at the end):
    python src/build_web_data.py

The page (assets/charts.js + assets/main.js) draws every chart in SVG from this
file, so no plotting library is needed, neither here nor in the browser.

Contents:
    summary   latest day, latest month, latest year, heatwave level of the latest day
    obs       every observation: time, temp, anomaly, month axis, lat, lon, heat level
    trend     smoothed daily curve of the time series (since 2025)
    clim      by day of year (365-day calendar), also on the month axis of fractional_time:
              1970–78 Sardinero + Magdalena percentiles (p10 … p90) and
              CMEMS 1991–2020 median and heatwave thresholds (p90, p90 + Δ, p90 + 2Δ)
    years     smoothed curve per year (2025 onwards) on the same month axis
"""

import json
import pathlib
import datetime as dt

import numpy as np
import pandas as pd
from scipy.interpolate import UnivariateSpline

import sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from climatology import (load_historical, daily_climatology, day365,
                         cmems_daily, heat_category, CATEGORIES)

ROOT       = pathlib.Path(__file__).parent.parent
DATA       = ROOT / 'data' / 'individual_data.csv'
DATA_XLS   = ROOT / 'data' / 'muestreoCubo1970_78.xlsx'
CMEMS_JSON = ROOT / 'data' / 'cmems_climatology.json'
OUT        = ROOT / 'data' / 'web' / 'surfclim.json'

TREND_START  = '2025-01-01'   # 2024 has too few points for a trend
MAX_GAP_DAYS = 21             # do not draw smoothed curves farther than this from data


def r(x, d=2):
    """Round for JSON; NaN → None."""
    if x is None or not np.isfinite(x):
        return None
    return round(float(x), d)


def smooth_spline(x, y, x_out, s_factor):
    """Smoothing spline of y(x) evaluated at x_out (duplicated x are averaged)."""
    ok = np.isfinite(x) & np.isfinite(y)
    x, y = x[ok], y[ok]
    ux, inv = np.unique(x, return_inverse=True)
    if len(ux) < 6:
        return np.full(len(x_out), np.nan)
    uy = np.bincount(inv, weights=y) / np.bincount(inv)
    spl = UnivariateSpline(ux, uy, s=len(ux) * s_factor, k=3)
    out = spl(x_out)
    # hide the curve where there is no data nearby
    dist = np.min(np.abs(x_out[:, None] - ux[None, :]), axis=1)
    out[dist > MAX_GAP_DAYS] = np.nan
    out[(x_out < ux.min()) | (x_out > ux.max())] = np.nan
    return out


def climatology(clim, cm):
    dates = pd.Timestamp('2001-01-01') + pd.to_timedelta(clim.index - 1, unit='D')  # 365-day year
    x = (dates.month - 1) + (dates.day - 1) / dates.days_in_month
    out = {'doy': clim.index.tolist(), 'x': [r(v, 3) for v in x]}
    for k in clim.columns:
        out[k] = [r(v) for v in clim[k]]
    out['cmems_median'] = [r(v) for v in cm['median']]
    out['mhw_p90'] = [r(v) for v in cm['p90']]
    out['mhw_strong'] = [r(v) for v in cm['p90'] + cm['delta']]
    out['mhw_severe'] = [r(v) for v in cm['p90'] + 2 * cm['delta']]
    return out


def trend(obs):
    df = obs[obs['Date'] >= TREND_START]
    t0 = df['Date'].min().normalize()
    days = (df['Date'] - t0).dt.total_seconds().values / 86400
    grid = np.arange(0, np.ceil(days.max()) + 1)
    v = smooth_spline(days, df['Temperature'].values, grid, s_factor=0.4)
    dates = [(t0 + pd.Timedelta(days=int(g))).strftime('%Y-%m-%d') for g in grid]
    return {'t': dates, 'v': [r(x) for x in v]}


def year_curves(obs):
    df = obs[obs['Date'].dt.year >= 2025]
    out = {}
    for year, g in df.groupby(df['Date'].dt.year):
        days = g['fractional_time'].values * 365 / 12
        grid = np.arange(0, 366, 2.0)
        v = smooth_spline(days, g['Temperature'].values, grid, s_factor=0.3)
        out[str(year)] = {'x': [r(d * 12 / 365, 3) for d in grid], 'v': [r(z) for z in v]}
    return out


def summary(obs, clim, cm, source):
    last_day = obs['Date'].dt.date.max()
    last = obs[obs['Date'].dt.date == last_day]
    ts = pd.Timestamp(last_day)
    i = day365([ts])[0] - 1
    temp = last['Temperature'].mean()
    level = int(heat_category([temp], [ts], cm)[0])
    month = obs[obs['Date'].dt.to_period('M') == ts.to_period('M')]
    year = obs[obs['Date'].dt.year == ts.year]
    return {
        'last_date': last_day.isoformat(),
        'last_temp': r(temp, 1),
        'last_anom': r(last['Temperature_Anomaly'].mean(), 1),
        'last_clim': r(last['climatology_temp'].mean(), 1),
        'clim_p10': clim['p10'].iloc[i].round(2),
        'clim_p90': clim['p90'].iloc[i].round(2),
        'month': ts.strftime('%Y-%m'),
        'month_temp': r(month['Temperature'].mean(), 1),
        'month_anom': r(month['Temperature_Anomaly'].mean(), 1),
        'month_n': int(len(month)),
        'year': ts.year,
        'year_temp': r(year['Temperature'].mean(), 1),
        'year_anom': r(year['Temperature_Anomaly'].mean(), 1),
        'year_n': int(len(year)),
        'heat': {
            'level': level,
            'category': CATEGORIES[level],
            'p90': r(cm['p90'].iloc[i]),
            'delta': r(cm['delta'].iloc[i]),
            'vs_p90': r(temp - cm['p90'].iloc[i]),
            'source': source,
        },
        'n_obs': int(len(obs)),
        'first_date': obs['Date'].min().date().isoformat(),
    }


def main():
    obs = pd.read_csv(DATA, parse_dates=['Date']).sort_values('Date').reset_index(drop=True)
    clim = daily_climatology(load_historical(DATA_XLS))
    cm, source = cmems_daily(CMEMS_JSON)
    heat = heat_category(obs['Temperature'], obs['Date'], cm)

    data = {
        'updated': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
        'summary': summary(obs, clim, cm, source),
        'obs': {
            't':    obs['Date'].dt.strftime('%Y-%m-%dT%H:%M').tolist(),
            'temp': [r(x) for x in obs['Temperature']],
            'anom': [r(x) for x in obs['Temperature_Anomaly']],
            'ft':   [r(x, 3) for x in obs['fractional_time']],
            'lat':  [r(x, 5) for x in obs['Latitude']],
            'lon':  [r(x, 5) for x in obs['Longitude']],
            'heat': heat.tolist(),
        },
        'trend': trend(obs),
        'clim': climatology(clim, cm),
        'years': year_curves(obs),
    }

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    s = data['summary']
    print(f"✓ {OUT.relative_to(ROOT)}  ({OUT.stat().st_size / 1024:.0f} KB)")
    print(f"  {s['n_obs']} obs · last {s['last_date']} {s['last_temp']} °C "
          f"(anomaly {s['last_anom']:+.1f}, P10–P90 {s['clim_p10']}–{s['clim_p90']}) · "
          f"heat level {s['heat']['category']} ({s['heat']['vs_p90']:+.2f} vs p90 {s['heat']['p90']})")
    print(f"  readings at or above p90: {int((heat > 0).sum())}")


if __name__ == '__main__':
    main()
