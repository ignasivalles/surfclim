// charts.js — Dependency-free SVG charts (same look as the AGL buoy site and pom-cost).
//
//   const c = SurfChart(el, (width) => spec);  // draws, and redraws when the width changes
//   c.redraw();                                // after changing state used by spec
//
// spec = {
//   height,                         // px
//   x: { domain: [x0, x1], ticks: (x0, x1, W) => [{ v, label }], grid: [v...] },
//   y: { domain: [lo, hi] },        // optional: fitted to what is visible otherwise
//   bands:  [{ x: [], lo: [], hi: [], fill }],
//   lines:  [{ x: [], y: [], color, width, dash, opacity }],   // null breaks the line
//   points: [{ x, y, color, r, stroke, sw }],
//   labels: [{ x, y, text, color, anchor, dx, dy, bold }],
//   tip: (point) => [Node...],      // tooltip content for the nearest point
// }
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  function niceTicks(min, max, n = 4) {
    const span = max - min || 1, mag = 10 ** Math.floor(Math.log10(span / n));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => span / x <= n + 0.5) || mag * 10;
    const out = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = 864e5;

  // Time ticks (ms UTC): days, months or years depending on the space available
  function timeTicks(x0, x1, W) {
    const maxN = Math.max(2, Math.floor(W / 62));
    const spanDays = (x1 - x0) / DAY;
    const out = [];
    if (spanDays / 7 <= maxN) {
      const step = spanDays / 7 <= maxN / 2 ? 7 : 14;
      for (let t = Math.ceil(x0 / DAY) * DAY; t <= x1; t += step * DAY) {
        const d = new Date(t);
        out.push({ v: t, label: `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` });
      }
      return out;
    }
    const step = [1, 2, 3, 6, 12, 24, 60, 120].find((st) => spanDays / 30.44 / st <= maxN) || 120;
    const d0 = new Date(x0);
    for (let k = d0.getUTCFullYear() * 12 + d0.getUTCMonth(); ; k++) {
      const yy = Math.floor(k / 12), mm = k % 12, t = Date.UTC(yy, mm, 1);
      if (t > x1) break;
      if (t < x0) continue;
      const ok = step < 12 ? mm % step === 0 : mm === 0 && yy % (step / 12) === 0;
      if (ok) out.push({ v: t, label: mm === 0 || step >= 12 ? String(yy) : MONTHS[mm] });
    }
    return out;
  }

  const tooltipEl = () => document.getElementById('tooltip');

  function placeTooltip(e) {
    const tip = tooltipEl();
    tip.hidden = false;
    const w = tip.offsetWidth, hh = tip.offsetHeight;
    let x = e.clientX + 14, y = e.clientY - hh - 14;
    if (x + w > innerWidth - 8) x = e.clientX - w - 14;
    if (y < 60) y = e.clientY + 18;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTooltip() { const t = tooltipEl(); if (t) t.hidden = true; }

  function render(el, sp) {
    el.replaceChildren();
    const W = Math.max(240, el.clientWidth || 600), H = sp.height;
    const m = Object.assign({ l: 34, r: 8, t: 8, b: 20 }, sp.margin);
    const [x0, x1] = sp.x.domain;
    const inX = (x) => x >= x0 && x <= x1;
    const X = (x) => m.l + ((x - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);

    // vertical domain: the given one or what is visible
    let lo, hi;
    if (sp.y && sp.y.domain) [lo, hi] = sp.y.domain;
    else {
      lo = Infinity; hi = -Infinity;
      const see = (v) => { if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
      for (const p of sp.points || []) if (inX(p.x)) see(p.y);
      for (const l of sp.lines || []) l.x.forEach((x, i) => inX(x) && see(l.y[i]));
      for (const b of sp.bands || []) b.x.forEach((x, i) => { if (inX(x)) { see(b.lo[i]); see(b.hi[i]); } });
      if (!isFinite(lo)) { lo = 0; hi = 1; }
      const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
    }
    const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);

    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': sp.label || 'chart' });
    svg.style.height = H + 'px';
    const clipId = 'c' + Math.random().toString(36).slice(2, 8);
    const defs = s('defs'), clip = s('clipPath', { id: clipId });
    clip.appendChild(s('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H - m.b }));
    defs.appendChild(clip); svg.appendChild(defs);

    const grid = s('g', { class: 'grid' }), axis = s('g', { class: 'axis' });
    for (const v of niceTicks(lo, hi, H > 220 ? 5 : 4)) {
      grid.appendChild(s('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }));
      const tx = s('text', { x: m.l - 6, y: Y(v) + 3.5, 'text-anchor': 'end' });
      tx.textContent = v.toLocaleString('en-GB');
      axis.appendChild(tx);
    }
    for (const v of sp.x.grid || []) if (inX(v)) grid.appendChild(s('line', { x1: X(v), x2: X(v), y1: m.t, y2: H - m.b }));
    for (const tk of (sp.x.ticks ? sp.x.ticks(x0, x1, W) : timeTicks(x0, x1, W))) {
      if (!inX(tk.v)) continue;
      const tx = s('text', { x: X(tk.v), y: H - 5, 'text-anchor': 'middle' });
      tx.textContent = tk.label;
      axis.appendChild(tx);
    }
    svg.append(grid);

    const plot = s('g', { 'clip-path': `url(#${clipId})` });
    for (const b of sp.bands || []) {
      const idx = b.x.map((_, i) => i).filter((i) => b.lo[i] != null && b.hi[i] != null);
      if (idx.length < 2) continue;
      const top = idx.map((i, k) => `${k ? 'L' : 'M'}${X(b.x[i]).toFixed(1)},${Y(b.hi[i]).toFixed(1)}`).join('');
      const bot = idx.slice().reverse().map((i) => `L${X(b.x[i]).toFixed(1)},${Y(b.lo[i]).toFixed(1)}`).join('');
      plot.appendChild(s('path', { d: top + bot + 'Z', fill: b.fill || 'rgba(44,62,80,0.08)' }));
    }
    for (const l of sp.lines || []) {
      let d = '', pen = false;
      l.x.forEach((x, i) => {
        const v = l.y[i];
        if (v == null) { pen = false; return; }
        d += (pen ? 'L' : 'M') + X(x).toFixed(1) + ',' + Y(v).toFixed(1);
        pen = true;
      });
      if (d) plot.appendChild(s('path', {
        d, fill: 'none', stroke: l.color, 'stroke-width': l.width || 2, opacity: l.opacity ?? 1,
        'stroke-dasharray': l.dash === true ? '5 4' : l.dash || 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      }));
    }
    const shown = [];
    const dots = s('g');
    for (const p of sp.points || []) {
      if (!inX(p.x) || p.y == null) continue;
      const cx = X(p.x), cy = Y(p.y);
      dots.appendChild(s('circle', {
        cx: cx.toFixed(1), cy: cy.toFixed(1), r: p.r || 3, fill: p.color,
        'fill-opacity': p.opacity ?? 0.85, stroke: p.stroke || 'rgba(0,0,0,0.25)', 'stroke-width': p.sw || 0.6,
      }));
      shown.push({ p, cx, cy });
    }
    plot.appendChild(dots);
    svg.append(plot, axis);
    for (const lb of sp.labels || []) {
      if (!inX(lb.x)) continue;
      const tx = s('text', {
        x: X(lb.x) + (lb.dx || 0), y: Y(lb.y) + (lb.dy || 0), class: 'lbl',
        'text-anchor': lb.anchor || 'middle', fill: lb.color || 'currentColor', 'font-weight': lb.bold ? 700 : 400,
      });
      tx.textContent = lb.text;
      svg.appendChild(tx);
    }

    const hl = s('circle', { class: 'hl', r: 6, visibility: 'hidden' });
    svg.appendChild(hl);
    el.appendChild(svg);

    if (!sp.tip || !shown.length) return;
    const onMove = (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W, py = ((e.clientY - r.top) / r.height) * H;
      // fingers are less precise: larger search radius
      const reach = e.pointerType === 'touch' ? 40 : 28;
      let best = null, bd = reach * reach;
      for (const q of shown) {
        const dd = (q.cx - px) ** 2 + (q.cy - py) ** 2;
        if (dd < bd) { bd = dd; best = q; }
      }
      if (!best) { hl.setAttribute('visibility', 'hidden'); hideTooltip(); return; }
      hl.setAttribute('cx', best.cx); hl.setAttribute('cy', best.cy); hl.setAttribute('visibility', 'visible');
      tooltipEl().replaceChildren(...sp.tip(best.p));
      placeTooltip(e);
    };
    const hide = () => { hl.setAttribute('visibility', 'hidden'); hideTooltip(); };
    svg.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') onMove(e); });
    svg.addEventListener('pointerdown', (e) => { active = { svg, hide }; onMove(e); });
    // mouse: hide on leave; touch: stays until a tap elsewhere or a scroll
    svg.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });
  }

  // one pair of global listeners closes the touch tooltip
  let active = null;
  document.addEventListener('pointerdown', (e) => {
    if (active && !active.svg.contains(e.target)) { active.hide(); active = null; }
  }, { passive: true });
  addEventListener('scroll', () => { if (active) { active.hide(); active = null; } }, { passive: true });

  window.SurfChart = function (el, specFn) {
    const redraw = () => render(el, specFn(el.clientWidth));
    let lastW = 0, timer = null;
    new ResizeObserver(() => {
      if (el.clientWidth === lastW) return;
      lastW = el.clientWidth;
      clearTimeout(timer);
      timer = setTimeout(redraw, 60);
    }).observe(el);
    redraw();
    return { redraw };
  };
  window.SurfChart.MONTHS = MONTHS;
})();
