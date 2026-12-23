// story_chart.js — "The Summer Spiral": wind, Coastal Upwelling Index and surf sensor,
// three SVG panels on a shared time axis. Needs charts.js (SurfChart or PomChart).
//
//   storyChart(element, data, 'en' | 'es')      // data = chart_data.json
//
// The same file is used by surfclim (English) and Poniendo Ojos al Mar (Spanish).
(function () {
  'use strict';

  const T = {
    en: {
      locale: 'en-GB',
      wind: 'Wind', windU: 'm/s · ERA5, every 6 h, Asturias–Cantabria box',
      speed: 'speed', east: 'easterly component (drives upwelling)',
      cui: 'Coastal Upwelling Index', cuiU: '°C · offshore minus coastal SST, CMEMS',
      cuiKey: 'offshore − coastal', above: 'colder coast',
      obs: 'Surf sensor', obsU: '°C · coldest reading of each session',
      episode: 'upwelling episode',
      peak: (v) => `peak +${v} °C`,
      min: (v, sat) => `${v} °C · satellite ${sat} °C`,
      readings: (n) => (n === 1 ? '1 reading' : `${n} readings`),
      speedTip: 'wind speed', eastTip: 'easterly', cuiTip: 'offshore − coastal', minTip: 'session minimum',
    },
    es: {
      locale: 'es-ES',
      wind: 'Viento', windU: 'm/s · ERA5, cada 6 h, Asturias–Cantabria',
      speed: 'velocidad', east: 'componente del este (favorece el afloramiento)',
      cui: 'Índice de afloramiento costero', cuiU: '°C · SST mar adentro menos SST costera, CMEMS',
      cuiKey: 'mar adentro − costa', above: 'costa más fría',
      obs: 'Sensor de surf', obsU: '°C · lectura más fría de cada sesión',
      episode: 'episodio de afloramiento',
      peak: (v) => `máximo +${v} °C`,
      min: (v, sat) => `${v} °C · satélite ${sat} °C`,
      readings: (n) => (n === 1 ? '1 lectura' : `${n} lecturas`),
      speedTip: 'velocidad del viento', eastTip: 'componente del este', cuiTip: 'mar adentro − costa', minTip: 'mínimo de la sesión',
    },
  };

  const CSS = `
.sc-panel + .sc-panel { margin-top: 14px; }
.sc-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; margin-bottom: 2px; font-size: 0.82rem; }
.sc-head b { font-weight: 700; }
.sc-head .u { color: rgba(44,62,80,0.6); font-size: 0.76rem; }
.sc-head .k { margin-left: auto; display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: 0.74rem; font-weight: 600; color: rgba(44,62,80,0.65); }
.sc-head .k i { display: inline-block; width: 14px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
.sc-head .k i.ln { height: 0; border-top: 2px solid; border-radius: 0; vertical-align: middle; }
.sc-head .k i.dash { height: 0; border-top: 1.5px dashed; border-radius: 0; vertical-align: middle; }
@media (max-width: 600px) { .sc-head .k { margin-left: 0; } }
`;

  // RdBu, 17 → 23 °C
  const STOPS = [[17, [33, 102, 172]], [18.5, [103, 169, 207]], [20, [247, 247, 247]], [21.5, [239, 138, 98]], [23, [178, 24, 43]]];
  function tempColor(v) {
    v = Math.max(17, Math.min(23, v));
    let i = 1; while (STOPS[i][0] < v) i++;
    const [a0, c0] = STOPS[i - 1], [a1, c1] = STOPS[i];
    const f = (v - a0) / (a1 - a0);
    return `rgb(${c0.map((c, k) => Math.round(c + f * (c1[k] - c))).join(',')})`;
  }

  const EPISODE = 'rgba(0,170,140,0.09)';
  const MINLINE = 'rgba(192,57,43,0.55)';

  window.storyChart = function (root, D, lang) {
    const L = T[lang] || T.en;
    const Chart = window.SurfChart || window.PomChart;
    if (!document.getElementById('sc-css')) {
      const st = document.createElement('style'); st.id = 'sc-css'; st.textContent = CSS;
      document.head.appendChild(st);
    }
    if (!document.getElementById('tooltip')) {
      const tip = document.createElement('div'); tip.id = 'tooltip'; tip.className = 'tooltip'; tip.hidden = true;
      document.body.appendChild(tip);
    }

    const h = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
    const num = (v, d = 1) => v.toLocaleString(L.locale, { minimumFractionDigits: d, maximumFractionDigits: d });
    const parse = (s) => Date.parse((s.length === 10 ? s + 'T00:00' : s) + 'Z');
    const fDay = new Intl.DateTimeFormat(L.locale, { timeZone: 'UTC', day: 'numeric', month: 'short' });
    const fHour = new Intl.DateTimeFormat(L.locale, { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const tipHead = (text) => h('div', 't', text);
    const tipRow = (color, strong, label) => {
      const r = h('div', 'row');
      if (color) { const k = h('i', 'key'); k.style.background = color; r.appendChild(k); }
      r.appendChild(h('strong', null, strong));
      if (label) r.appendChild(h('span', null, label));
      return r;
    };
    const key = (cls, style, text) => {
      const s = h('span'), i = h('i', cls);
      Object.assign(i.style, style);
      s.append(i, document.createTextNode(text));
      return s;
    };
    const panel = (title, unit, keys) => {
      const p = h('div', 'sc-panel'), head = h('div', 'sc-head');
      head.append(h('b', null, title), h('span', 'u', unit));
      const k = h('span', 'k'); k.append(...keys); head.appendChild(k);
      const c = h('div', 'chart');
      p.append(head, c);
      root.appendChild(p);
      return c;
    };

    const wt = D.wind.t.map(parse);
    const x0 = wt[0], x1 = wt[wt.length - 1];
    const [e0, e1] = D.upwelling.map(parse);
    const tMin = parse(D.min_date);
    const episode = (lo, hi) => ({ x: [e0, e1], lo: [lo, lo], hi: [hi, hi], fill: EPISODE });
    const vline = (lo, hi) => ({ x: [tMin, tMin], y: [lo, hi], color: MINLINE, width: 1.5, dash: '5 4' });
    // ticks every week, or every two weeks on narrow screens
    const ticks = (a, b, W) => {
      const out = [], step = (W < 600 ? 14 : 7) * 864e5;
      for (let t = Math.ceil(a / 864e5) * 864e5; t <= b; t += step) out.push({ v: t, label: fDay.format(t) });
      return out;
    };
    const xAxis = { domain: [x0, x1], ticks };
    const height = (W, big) => (W < 600 ? (big ? 190 : 150) : (big ? 220 : 180));
    const episodeKey = key('', { background: 'rgba(0,170,140,0.22)' }, L.episode);
    root.replaceChildren();

    // 1 — wind
    const sp = D.wind.speed, ea = D.wind.east;
    const wTop = Math.ceil(Math.max(...sp) + 0.5);
    Chart(panel(L.wind, L.windU, [
      key('', { background: 'rgba(150,155,190,0.45)' }, L.speed),
      key('', { background: 'rgba(215,85,20,0.45)' }, L.east),
      episodeKey.cloneNode(true),
    ]), (W) => ({
      height: height(W),
      label: L.wind,
      x: xAxis,
      y: { domain: [0, wTop] },
      bands: [
        episode(0, wTop),
        { x: wt, lo: wt.map(() => 0), hi: sp, fill: 'rgba(170,175,205,0.32)' },
        { x: wt, lo: wt.map(() => 0), hi: ea, fill: 'rgba(215,85,20,0.32)' },
      ],
      lines: [
        { x: wt, y: sp, color: 'rgba(110,115,150,0.7)', width: 1 },
        { x: wt, y: ea, color: 'rgba(200,70,10,0.8)', width: 1.2 },
        vline(0, wTop),
      ],
      points: wt.map((x, i) => ({ x, y: sp[i], e: ea[i], color: 'none', opacity: 0, stroke: 'none' })),
      tip: (p) => [
        tipHead(fHour.format(p.x)),
        tipRow('rgba(110,115,150,0.8)', `${num(p.y)} m/s`, L.speedTip),
        tipRow('rgb(215,85,20)', `${num(p.e)} m/s`, L.eastTip),
      ],
    }));

    // 2 — Coastal Upwelling Index
    const ct = D.cui.t.map(parse), cv = D.cui.v;
    const cLo = Math.floor((Math.min(...cv) - 0.1) * 4) / 4, cHi = Math.ceil((Math.max(...cv) + 0.45) * 4) / 4;
    const ip = cv.indexOf(Math.max(...cv));
    Chart(panel(L.cui, L.cuiU, [
      key('ln', { borderColor: '#0096c7' }, `${L.cuiKey} (> 0: ${L.above})`),
    ]), (W) => ({
      height: height(W),
      label: L.cui,
      x: xAxis,
      y: { domain: [cLo, cHi] },
      bands: [
        episode(cLo, cHi),
        { x: ct, lo: ct.map(() => 0), hi: cv, fill: 'rgba(0,150,199,0.13)' },
      ],
      lines: [
        { x: [x0, x1], y: [0, 0], color: 'rgba(0,0,0,0.3)', width: 1, dash: '2 3' },
        vline(cLo, cHi),
        { x: ct, y: cv, color: '#0096c7', width: 2.5 },
      ],
      points: ct.map((x, i) => ({ x, y: cv[i], color: '#0096c7', r: 2.4, stroke: '#fff', sw: 0.8, opacity: 1 })),
      labels: [{
        x: ct[ip], y: cv[ip], dy: -9, anchor: 'end', color: '#0077a8', bold: true,
        text: L.peak(num(cv[ip])),
      }],
      tip: (p) => [tipHead(fDay.format(p.x)), tipRow('#0096c7', `${p.y > 0 ? '+' : ''}${num(p.y, 2)} °C`, L.cuiTip)],
    }));

    // 3 — surf sensor
    const ot = D.obs.t.map(parse), ov = D.obs.min, on = D.obs.n;
    const oLo = Math.floor(Math.min(...ov) - 0.8), oHi = Math.ceil(Math.max(...ov) + 0.8);
    const im = ov.indexOf(Math.min(...ov));
    Chart(panel(L.obs, L.obsU, [
      key('', { background: 'linear-gradient(90deg,#2166ac,#f7f7f7,#b2182b)', width: '26px' }, '17–23 °C'),
      key('dash', { borderColor: MINLINE }, fDay.format(tMin)),
    ]), (W) => ({
      height: height(W, true),
      label: L.obs,
      x: xAxis,
      y: { domain: [oLo, oHi] },
      bands: [episode(oLo, oHi)],
      lines: [
        vline(oLo, oHi),
        { x: ot, y: ov, color: 'rgba(140,140,145,0.45)', width: 1.5 },
      ],
      points: ot.map((x, i) => ({ x, y: ov[i], n: on[i], color: tempColor(ov[i]), r: W < 600 ? 5 : 6, stroke: '#fff', sw: 1, opacity: 0.95 })),
      labels: [{ x: ot[im], y: ov[im], dx: W < 600 ? -10 : 11, dy: W < 600 ? 18 : 4, anchor: W < 600 ? 'end' : 'start', color: '#c0392b', bold: true, text: L.min(num(ov[im]), num(D.coastal_sst_on_min_date)) }],
      tip: (p) => [tipHead(fDay.format(p.x)), tipRow(tempColor(p.y), `${num(p.y)} °C`, `${L.minTip} · ${L.readings(p.n)}`)],
    }));
  };
})();
