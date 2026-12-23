// main.js — surfclim dashboard: latest values, map and charts.
// Everything comes from data/web/surfclim.json (built by src/build_web_data.py).
(function () {
  'use strict';

  // ---------------- helpers ----------------
  const $ = (q) => document.querySelector(q);
  const h = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const num = (v, d = 1) => (v == null || Number.isNaN(v) ? '—'
    : v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const signed = (v, d = 1) => (v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), d));
  // times in the CSV are shown as they are: parsed and formatted in UTC
  const parseT = (str) => Date.parse(str.length <= 10 ? str + (str.length === 7 ? '-01' : '') : str + 'Z');
  const fDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const fMonthYear = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const fShortMonthYear = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' });
  const fDateTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAY = 864e5;
  const interp = (x, xs, ys) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let i = 1; while (xs[i] < x) i++;
    const f = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return ys[i - 1] + f * (ys[i] - ys[i - 1]);
  };
  // month axis of the CSV (fractional_time): 0 = 1 Jan … 12 = 31 Dec
  const monthAxis = (ms) => {
    const d = new Date(ms), y = d.getUTCFullYear(), mo = d.getUTCMonth();
    const dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return mo + (d.getUTCDate() - 1) / dim;
  };
  // the climatology curves wrap around New Year
  const wrap = (C, key) => ({ x: [C.x[C.x.length - 1] - 12, ...C.x, C.x[0] + 12], y: [C[key][C[key].length - 1], ...C[key], C[key][0]] });

  // Anomaly: blue → light grey → red (RdBu), −3 to +3 °C
  const ANOM_STOPS = [[-3, [33, 102, 172]], [-1.5, [103, 169, 207]], [0, [247, 247, 247]], [1.5, [239, 138, 98]], [3, [178, 24, 43]]];
  function anomColor(a) {
    if (a == null || !isFinite(a)) a = 0;
    a = Math.max(-3, Math.min(3, a));
    let i = 1; while (ANOM_STOPS[i][0] < a) i++;
    const [a0, c0] = ANOM_STOPS[i - 1], [a1, c1] = ANOM_STOPS[i];
    const f = (a - a0) / (a1 - a0);
    return `rgb(${c0.map((c, k) => Math.round(c + f * (c1[k] - c))).join(',')})`;
  }
  const anomClass = (a) => (a >= 0.5 ? 'warm' : a <= -0.5 ? 'cold' : '');

  // Hobday et al. (2016) levels: 0 below p90, 1 moderate … 4 extreme
  const HEAT = [
    { name: 'Below threshold', color: '' },
    { name: 'Moderate', color: '#d68910' },
    { name: 'Strong', color: '#e8590c' },
    { name: 'Severe', color: '#b2182b' },
    { name: 'Extreme', color: '#67000d' },
  ];
  const HEAT_LINE = '#e8590c';
  const TREND = '#6f4aa3';
  const YEAR_COLORS = ['#1f77b4', '#d62728', '#ff7f0e', '#9467bd', '#2ca02c', '#8c564b'];
  const OLD_COLOR = '#9aa5b1';
  const SLATE = '#2c3e50';

  const tipHead = (text) => h('div', 't', text);
  const tipRow = (color, strong, label) => {
    const r = h('div', 'row');
    if (color) { const k = h('i', 'key'); k.style.background = color; r.appendChild(k); }
    r.appendChild(h('strong', null, strong));
    if (label) r.appendChild(h('span', null, label));
    return r;
  };
  const heatRow = (lvl) => (lvl > 0 ? [tipRow(HEAT[lvl].color, HEAT[lvl].name, 'heatwave level')] : []);

  // ---------------- latest values ----------------
  function renderNow(S) {
    const blk = (title, big, unit, ...rest) => {
      const b = h('div', 'blk');
      b.appendChild(h('h3', null, title));
      const g = h('div', 'big', big);
      if (unit) g.appendChild(h('small', null, unit));
      b.appendChild(g);
      for (const r of rest) if (r) b.appendChild(r);
      return b;
    };
    const sub = (strong, rest, cls) => {
      const p = h('div', 'sub' + (cls ? ' ' + cls : ''), strong);
      if (rest) p.appendChild(h('span', null, ' ' + rest));
      return p;
    };
    const anomSub = (a, rest) => sub(`${signed(a)} °C`, rest || 'vs 1970–78', anomClass(a));
    const note = (text) => h('div', 'note', text);

    // gauge: latest value against the 1970–78 P10–P90 range for that date
    const lo = Math.min(S.clim_p10, S.last_temp) - 2, hi = Math.max(S.clim_p90, S.last_temp) + 2;
    const pos = (v) => `${(100 * (v - lo)) / (hi - lo)}%`;
    const gauge = h('div');
    const bar = h('div', 'gauge'), band = h('div', 'band'), dot = h('div', 'dot');
    band.style.left = pos(S.clim_p10); band.style.width = `calc(${pos(S.clim_p90)} - ${pos(S.clim_p10)})`;
    dot.style.left = pos(S.last_temp); dot.style.background = anomColor(S.last_anom);
    bar.append(band, dot);
    const cap = h('div', 'gauge-cap');
    cap.append(h('span', null, `1970–78: ${num(S.clim_p10)}–${num(S.clim_p90)} °C`),
      h('b', null, S.last_temp > S.clim_p90 ? 'above P90' : S.last_temp < S.clim_p10 ? 'below P10' : ''));
    gauge.append(bar, cap);

    const H = S.heat, lvl = HEAT[H.level];
    const heatBlk = blk('Heatwave level', H.level ? lvl.name : 'Below', H.level ? null : 'p90',
      sub(`${signed(H.vs_p90)} °C`, `vs p90 (${num(H.p90)} °C)`),
      note(`Latest day, against CMEMS ${H.source}`));
    heatBlk.classList.add('heat');
    if (H.level) { heatBlk.style.setProperty('--lvl', lvl.color); heatBlk.classList.add('on'); }

    $('#now').replaceChildren(
      blk('Latest reading', num(S.last_temp), '°C', anomSub(S.last_anom), note(fDate.format(parseT(S.last_date))), gauge),
      blk('Month average', num(S.month_temp), '°C', anomSub(S.month_anom),
        note(`${fMonthYear.format(parseT(S.month))} · ${S.month_n} reading${S.month_n === 1 ? '' : 's'}`)),
      blk('Year average', num(S.year_temp), '°C', anomSub(S.year_anom),
        note(`${S.year} · ${S.year_n} readings`)),
      heatBlk,
    );
  }

  // ---------------- map ----------------
  function initMap(D) {
    const map = L.map('map', { scrollWheelZoom: false, zoomSnap: 0.25 });
    L.tileLayer('https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png?key=cb1_48r0_1_cbfcd356ce66b93885df6f4f', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
      maxZoom: 19,
    }).addTo(map);
    map.on('focus', () => map.scrollWheelZoom.enable());
    map.on('blur', () => map.scrollWheelZoom.disable());

    // On touch screens the map does not pan until tapped, so swiping down the
    // page never gets stuck inside the map.
    if (L.Browser.mobile || matchMedia('(pointer: coarse)').matches) {
      map.dragging.disable();
      const hint = h('div', 'map-hint', 'Tap the map to move it');
      $('.map-wrapper').appendChild(hint);
      const unlock = () => { map.dragging.enable(); hint.classList.add('off'); };
      map.on('click popupopen zoomstart', unlock);
      new IntersectionObserver(([en]) => {
        if (!en.isIntersecting) { map.dragging.disable(); hint.classList.remove('off'); }
      }).observe($('#map'));
    }

    const O = D.obs, layer = L.layerGroup().addTo(map), markers = [], ll = [];
    O.t.forEach((ts, i) => {
      if (O.lat[i] == null || O.lon[i] == null) return;
      const t = parseT(ts);
      const mk = L.circleMarker([O.lat[i], O.lon[i]], {
        radius: 6, color: '#fff', weight: 1, fillColor: anomColor(O.anom[i]), fillOpacity: 0.9,
      });
      const pop = h('div', 'pop');
      pop.append(tipHead(fDateTime.format(t)), h('div', 'v', `${num(O.temp[i])} °C`));
      pop.appendChild(h('div', 'a ' + anomClass(O.anom[i]), `${signed(O.anom[i])} °C vs 1970–78`));
      if (O.heat[i] > 0) {
        const lv = h('div', 'lv', `${HEAT[O.heat[i]].name} heatwave level`);
        lv.style.color = HEAT[O.heat[i]].color;
        pop.appendChild(lv);
      }
      mk.bindPopup(pop);
      markers.push({ mk, month: new Date(t).getUTCMonth() });
      layer.addLayer(mk);
      ll.push([O.lat[i], O.lon[i]]);
    });

    map.fitBounds(L.latLngBounds(ll), {
      paddingTopLeft: [24, 24], paddingBottomRight: [24, innerWidth < 768 ? 110 : 60], maxZoom: 12,
    });

    // legend and month filter
    const ctl = L.control({ position: 'bottomleft' });
    ctl.onAdd = () => {
      const div = h('div', 'map-box');
      div.appendChild(h('div', 't', 'Anomaly vs 1970–78'));
      const sc = h('div', 'scale');
      sc.style.background = `linear-gradient(90deg, ${[-3, -1.5, 0, 1.5, 3].map(anomColor).join(',')})`;
      const cap = h('div', 'cap');
      cap.append(h('span', null, '−3 °C'), h('span', null, '0'), h('span', null, '+3 °C'));
      const row = h('div', 'st');
      const sel = h('select');
      sel.setAttribute('aria-label', 'Filter by month');
      sel.appendChild(new Option('all months', 'all'));
      MONTHS_LONG.forEach((name, i) => sel.appendChild(new Option(name, i)));
      sel.addEventListener('change', () => {
        layer.clearLayers();
        for (const o of markers) if (sel.value === 'all' || o.month === +sel.value) layer.addLayer(o.mk);
      });
      row.append(document.createTextNode('Month:'), sel);
      div.append(sc, cap, row);
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      return div;
    };
    ctl.addTo(map);
  }

  // ---------------- time series ----------------
  function initTimeseries(D) {
    const O = D.obs, C = D.clim;
    const pts = O.t.map((ts, i) => ({ x: parseT(ts), y: O.temp[i], a: O.anom[i], lvl: O.heat[i] }))
      .filter((p) => p.y != null).sort((a, b) => a.x - b.x);
    const trend = { x: D.trend.t.map(parseT), y: D.trend.v };
    const tEnd = pts[pts.length - 1].x, tStart = pts[0].x;
    const p10 = wrap(C, 'p10'), p90 = wrap(C, 'p90'), heat = wrap(C, 'mhw_p90');
    let months = 12;

    const chart = SurfChart($('#chartTs'), (W) => {
      const x0 = months ? Math.max(tStart - 5 * DAY, tEnd - months * 30.44 * DAY) : tStart - 5 * DAY;
      const x1 = tEnd + 5 * DAY;
      const bx = [], blo = [], bhi = [], hy = [];
      for (let t = x0 - DAY; t <= x1 + DAY; t += DAY) {
        const f = monthAxis(t);
        bx.push(t); blo.push(interp(f, p10.x, p10.y)); bhi.push(interp(f, p90.x, p90.y)); hy.push(interp(f, heat.x, heat.y));
      }
      return {
        height: W < 600 ? 260 : 340,
        label: 'Time series of seawater temperature',
        x: { domain: [x0, x1] },
        bands: [{ x: bx, lo: blo, hi: bhi, fill: 'rgba(44,62,80,0.10)' }],
        lines: [
          { x: bx, y: hy, color: HEAT_LINE, width: 1.5, dash: '2 3', opacity: 0.9 },
          { ...trend, color: TREND, width: 2.5 },
        ],
        points: pts.map((p) => ({ ...p, color: anomColor(p.a), r: W < 600 ? 3 : 3.6 })),
        tip: (p) => [
          tipHead(fDateTime.format(p.x)),
          tipRow(anomColor(p.a), `${num(p.y, 1)} °C`),
          tipRow(null, `${signed(p.a)} °C`, 'vs 1970–78'),
          ...heatRow(p.lvl),
        ],
      };
    });

    $('#tsTabs').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      months = +b.dataset.months;
      for (const x of $('#tsTabs').children) x.classList.toggle('on', x === b);
      chart.redraw();
    });
  }

  // ---------------- seasonal view ----------------
  function initClimatology(D) {
    const O = D.obs, C = D.clim;
    const yearsAll = [...new Set(O.t.map((t) => +t.slice(0, 4)))].sort();
    const recent = yearsAll.filter((y) => y >= 2025);
    const colorOf = (y) => (y >= 2025 ? YEAR_COLORS[recent.indexOf(y) % YEAR_COLORS.length] : OLD_COLOR);
    const hidden = new Set();

    const pts = O.t.map((ts, i) => ({ x: O.ft[i], y: O.temp[i], a: O.anom[i], lvl: O.heat[i], t: parseT(ts), year: +ts.slice(0, 4) }))
      .filter((p) => p.y != null);

    // legend: one button per year, then the reference curves
    const lg = $('#climLegend');
    for (const y of yearsAll) {
      const b = h('button');
      b.setAttribute('aria-pressed', 'true');
      const k = h('i', 'dot'); k.style.background = colorOf(y);
      b.append(k, document.createTextNode(String(y)));
      b.addEventListener('click', () => {
        hidden.has(y) ? hidden.delete(y) : hidden.add(y);
        b.classList.toggle('off', hidden.has(y));
        b.setAttribute('aria-pressed', String(!hidden.has(y)));
        chart.redraw();
      });
      lg.appendChild(b);
    }
    const item = (cls, color, text) => {
      const s = h('span'), k = h('i', cls);
      if (color) k.style.borderColor = color;
      s.append(k, document.createTextNode(text));
      return s;
    };
    lg.append(
      item('line dashed', SLATE, 'median 1970–78'),
      item('band', null, '1970–78 P10–P90 · P25–P75'),
      item('line', HEAT_LINE + '99', 'median 1991–2020'),
      item('line dotted', HEAT_LINE, 'heatwave threshold'),
      item('band heat', null, 'moderate · strong'),
    );

    const months = SurfChart.MONTHS;
    const W2 = (k) => wrap(C, k);
    const [p10, p25, p50, p75, p90, cmed, mp90, mstr, msev] =
      ['p10', 'p25', 'p50', 'p75', 'p90', 'cmems_median', 'mhw_p90', 'mhw_strong', 'mhw_severe'].map(W2);
    const chart = SurfChart($('#chartClim'), (W) => ({
      height: W < 600 ? 300 : 400,
      label: 'Temperature by time of year compared with 1970–78 and 1991–2020',
      x: {
        domain: [0, 12],
        grid: Array.from({ length: 13 }, (_, i) => i),
        ticks: () => months.map((mth, i) => ({ v: i + 0.5, label: W < 480 ? mth[0] : mth })),
      },
      bands: [
        { x: p10.x, lo: p10.y, hi: p90.y, fill: 'rgba(44,62,80,0.07)' },
        { x: p25.x, lo: p25.y, hi: p75.y, fill: 'rgba(44,62,80,0.09)' },
        { x: mp90.x, lo: mp90.y, hi: mstr.y, fill: 'rgba(232,89,12,0.10)' },
        { x: mstr.x, lo: mstr.y, hi: msev.y, fill: 'rgba(178,24,43,0.10)' },
      ],
      lines: [
        { ...p50, color: SLATE, width: 1.4, dash: true, opacity: 0.8 },
        { ...cmed, color: HEAT_LINE, width: 1.4, opacity: 0.55 },
        { ...mp90, color: HEAT_LINE, width: 1.5, dash: '2 3', opacity: 0.9 },
        ...Object.entries(D.years)
          .filter(([y]) => !hidden.has(+y))
          .map(([y, c]) => ({ x: c.x, y: c.v, color: colorOf(+y), width: 2.5 })),
      ],
      points: pts.filter((p) => !hidden.has(p.year))
        .map((p) => ({ ...p, color: colorOf(p.year), r: W < 600 ? 2.6 : 3.2, opacity: 0.55, stroke: 'none' })),
      tip: (p) => [
        tipHead(fDateTime.format(p.t)),
        tipRow(colorOf(p.year), `${num(p.y, 1)} °C`, String(p.year)),
        tipRow(null, `${signed(p.a)} °C`, 'vs 1970–78'),
        ...heatRow(p.lvl),
      ],
    }));
  }

  // ---------------- nav: highlight the section in view ----------------
  function initNav() {
    const links = [...document.querySelectorAll('.nav-pill.in-page')];
    const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        links.forEach((a) => a.classList.toggle('active', a === byId.get(en.target.id)));
      }
    }, { rootMargin: '-45% 0px -50% 0px' });
    byId.forEach((_, id) => { const el = document.getElementById(id); if (el) io.observe(el); });
    const bar = $('.top-bar');
    addEventListener('scroll', () => bar.classList.toggle('scrolled', scrollY > 10), { passive: true });
  }

  // ---------------- start ----------------
  async function init() {
    initNav();
    let D;
    try {
      const r = await fetch(`data/web/surfclim.json?v=${Math.floor(Date.now() / 3600e3)}`);
      if (!r.ok) throw new Error(r.status);
      D = await r.json();
    } catch (err) {
      console.error('Could not load the data', err);
      $('#now').appendChild(h('p', 'chart-desc', 'Could not load the data.'));
      return;
    }
    renderNow(D.summary);
    initMap(D);
    initTimeseries(D);
    initClimatology(D);
    const S = D.summary;
    $('#updated').textContent = `Latest reading ${fDate.format(parseT(S.last_date))} · ${S.n_obs} readings since ${fShortMonthYear.format(parseT(S.first_date))}`;
    // content now has its final height: if the page was opened at #anchor, go back to it
    if (location.hash.length > 1) {
      const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) requestAnimationFrame(() => target.scrollIntoView());
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
