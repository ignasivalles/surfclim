"""
climatology.py — Daily reference climatologies.

1970–78 (Sardinero + Magdalena, bucket sampling, data/muestreoCubo1970_78.xlsx)
    One value per day of the year: percentiles of every 1970–78 measurement taken
    within ±WINDOW days of that date (circular, so late December and early January
    are neighbours), smoothed with a SMOOTH-day running mean. The median (p50) is the
    reference for Temperature_Anomaly; the other percentiles draw the bands on the web.

    Why not monthly medians: the previous version put each month's median on the 1st
    of the month, so the reference ran about half a month early and anomalies came
    out ~1 °C too warm in autumn and ~1 °C too cold in spring and summer.

CMEMS 1991–2020 (data/cmems_climatology.json, marine-heatwave thresholds)
    If the JSON holds daily values (key "daily", written by fetch_cmems_climatology.py)
    they are used as they are. Otherwise the monthly values are placed at mid-month
    and interpolated linearly (circularly) to every day of the year.

Days are counted on a 365-day calendar: 29 February counts as 28 February.
"""

import json

import numpy as np
import pandas as pd

WINDOW = 15                       # ± days around each day of the year
SMOOTH = 15                       # running mean (days) applied to each percentile
PERCENTILES = (10, 25, 50, 75, 90)
MID_MONTH = np.array([16, 45.5, 75, 105.5, 136, 166.5, 197, 228, 258.5, 289, 319.5, 350])


def load_historical(path):
    """1970–78 measurements: Date, station, temp."""
    df = pd.read_excel(path).rename(columns={
        'Numero estacion': 'station', 'año': 'year', 'mes': 'month', 'dia': 'day',
        'temperatura agua': 'temp',
    })
    df['Date'] = pd.to_datetime(df[['year', 'month', 'day']])
    return df.dropna(subset=['temp'])[['Date', 'station', 'temp']]


def day365(dates):
    """Day of year 1..365 (29 Feb → 59, the same day as 28 Feb)."""
    d = pd.DatetimeIndex(pd.to_datetime(dates))
    doy = d.dayofyear.values
    return doy - (d.is_leap_year & (doy > 59)).astype(int)


def circular_smooth(vals, n=SMOOTH):
    k, half = np.ones(n) / n, n // 2
    return np.convolve(np.concatenate([vals[-half:], vals, vals[:half]]), k, 'valid')


def window_percentiles(doy, values, percentiles=PERCENTILES):
    """Percentiles of values within ±WINDOW days of each day 1..365, smoothed."""
    days = np.arange(1, 366)
    out = {}
    for q in percentiles:
        vals = np.empty(365)
        for i, d in enumerate(days):
            dist = np.abs(doy - d)
            dist = np.minimum(dist, 365 - dist)
            vals[i] = np.percentile(values[dist <= WINDOW], q)
        out[f'p{q}'] = circular_smooth(vals)
    return pd.DataFrame(out, index=pd.Index(days, name='doy'))


def daily_climatology(hist):
    """1970–78: DataFrame indexed by day 1..365 with columns p10, p25, p50, p75, p90."""
    return window_percentiles(day365(hist['Date']), hist['temp'].values)


def reference(dates, clim):
    """1970–78 median for each date."""
    return clim['p50'].values[day365(dates) - 1]


def cmems_daily(path):
    """CMEMS 1991–2020: DataFrame indexed by day 1..365 with columns median, p90, delta."""
    raw = json.loads(path.read_text())
    days = np.arange(1, 366)
    if 'daily' in raw:
        d = raw['daily']
        out = pd.DataFrame({'median': d['median'], 'p90': d['p90']}, index=days)
    else:
        def interp(key):
            v = np.array([raw[str(m)][key] for m in range(1, 13)])
            xp = np.concatenate([[MID_MONTH[-1] - 365], MID_MONTH, [MID_MONTH[0] + 365]])
            fp = np.concatenate([[v[-1]], v, [v[0]]])
            return np.interp(days, xp, fp)
        out = pd.DataFrame({'median': interp('median'), 'p90': interp('p90')}, index=days)
    out.index.name = 'doy'
    out['delta'] = out['p90'] - out['median']
    return out, raw.get('_meta', {}).get('period', '1991–2020')


CATEGORIES = ('None', 'Moderate', 'Strong', 'Severe', 'Extreme')


def heat_category(temp, dates, cm):
    """Hobday et al. (2016) intensity level of each reading: 0 below p90 … 4 extreme.

    This is the level of a single reading; a marine heatwave also needs at least
    five consecutive days above p90, which sporadic surf sessions cannot show.
    """
    i = day365(dates) - 1
    p90, delta = cm['p90'].values[i], cm['delta'].values[i]
    temp = np.asarray(temp, dtype=float)
    level = np.zeros(len(temp), dtype=int)
    for n in range(4):
        level[temp >= p90 + n * delta] = n + 1
    return level
