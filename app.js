/* Draw — a diagram & flowchart editor.
 * No dependencies. Shapes are described once as SVG path data and reused for
 * both canvas rendering (via Path2D) and SVG export, so what you see on screen
 * is what lands in the exported file. */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Constants
   * ------------------------------------------------------------------ */

  const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const HANDLE = 7;            // resize handle size, screen px
  const PORT_R = 4.5;          // connection port radius, screen px
  const GRID = 10;
  const MIN_SIZE = 8;

  const FILLS = ['#ffffff', '#eef2ff', '#e0f2fe', '#dcfce7', '#fef9c3', '#ffe4e6', 'none'];
  const STROKES = ['#1d2129', '#4f46e5', '#0284c7', '#059669', '#b45309', '#dc2626', 'none'];

  const SHAPE_TOOLS = [
    { type: 'process',    tip: 'Process  (R)',      key: 'r', w: 150, h: 72, icon: '<rect x="3" y="6.5" width="18" height="11" rx="2.5"/>' },
    { type: 'terminator', tip: 'Start / End  (T)',  key: 't', w: 140, h: 60, icon: '<rect x="3" y="7" width="18" height="10" rx="5"/>' },
    { type: 'decision',   tip: 'Decision  (D)',     key: 'd', w: 150, h: 100, icon: '<path d="M12 4 20 12 12 20 4 12Z"/>' },
    { type: 'data',       tip: 'Input / Output  (I)', key: 'i', w: 150, h: 72, icon: '<path d="M7 6.5h14l-4 11H3Z"/>' },
    { type: 'database',   tip: 'Database  (B)',     key: 'b', w: 120, h: 96, icon: '<path d="M4 7v10c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5V7"/><ellipse cx="12" cy="6.5" rx="8" ry="2.5"/>' },
    { type: 'document',   tip: 'Document  (M)',     key: 'm', w: 150, h: 88, icon: '<path d="M4 5h16v11c-3 2.6-5.6-1.4-8.6 0S4 16 4 16Z"/>' },
    { type: 'hexagon',    tip: 'Preparation  (H)',  key: 'h', w: 150, h: 80, icon: '<path d="M7 6h10l4 6-4 6H7l-4-6Z"/>' },
    { type: 'ellipse',    tip: 'Ellipse  (O)',      key: 'o', w: 130, h: 100, icon: '<ellipse cx="12" cy="12" rx="9" ry="7"/>' },
    { type: 'rect',       tip: 'Rectangle  (K)',    key: 'k', w: 150, h: 90, icon: '<rect x="3.5" y="5" width="17" height="14"/>' },
    { type: 'note',       tip: 'Note  (N)',         key: 'n', w: 140, h: 100, icon: '<path d="M4 4h11l5 5v11H4Z"/><path d="M15 4v5h5"/>' },
  ];

  const SHAPE_LABELS = {
    process: 'Process', terminator: 'Start / End', decision: 'Decision', data: 'Input / Output',
    database: 'Database', document: 'Document', hexagon: 'Preparation', ellipse: 'Ellipse',
    rect: 'Rectangle', note: 'Note', text: 'Text',
  };

  /* ------------------------------------------------------------------ *
   * Document state
   * ------------------------------------------------------------------ */

  const doc = {
    name: 'Untitled diagram',
    items: [],
    grid: true,
    snap: true,
    exportBg: 'white',
    speed: 1,
  };

  const view = { x: 0, y: 0, scale: 1 };

  // Animation: a shared clock drives flowing connectors and the walkthrough.
  const ACCENT = '#4f46e5';
  const STEP_SHAPE_MS = 700;
  const STEP_CONN_MS = 900;
  const END_PAUSE_MS = 900;
  const anim = { playing: false, raf: null, now: 0, t0: 0, plan: null };

  const ui = {
    tool: 'select',
    selection: new Set(),
    hoverId: null,
    mode: 'idle',
    drag: null,
    editingId: null,
    pendingCreate: null,
    spaceDown: false,
    clipboard: null,
    style: { fill: '#ffffff', stroke: '#1d2129', strokeWidth: 2, fontSize: 14, dash: false },
    connStyle: { route: 'elbow', arrowStart: false, arrowEnd: true, flow: false },
  };

  let uid = 1;
  const nextId = () => 'i' + (uid++) + '-' + Math.random().toString(36).slice(2, 6);

  /* ------------------------------------------------------------------ *
   * DOM
   * ------------------------------------------------------------------ */

  const $ = (sel) => document.querySelector(sel);
  const canvas = $('#canvas');
  const ctx = canvas.getContext('2d');
  const wrap = $('#canvas-wrap');
  const toolsEl = $('#tools');
  const inspectorEl = $('#inspector');
  const nameInput = $('#diagram-name');
  const editor = $('#text-editor');
  const toastEl = $('#toast');
  const hintEl = $('#hint');

  const measureCtx = document.createElement('canvas').getContext('2d');
  // hit tests need an untransformed context: the visible one carries a
  // device-pixel-ratio transform that isPointInPath would apply to the point.
  const hitCtx = document.createElement('canvas').getContext('2d');

  /* ------------------------------------------------------------------ *
   * Small helpers
   * ------------------------------------------------------------------ */

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const round1 = (n) => Math.round(n * 10) / 10;
  const snapVal = (v) => (doc.snap ? Math.round(v / GRID) * GRID : round1(v));
  const isShape = (it) => it.kind === 'shape';
  const isConn = (it) => it.kind === 'connector';
  const byId = (id) => doc.items.find((i) => i.id === id);
  const selected = () => doc.items.filter((i) => ui.selection.has(i.id));

  const toWorld = (px, py) => ({ x: (px - view.x) / view.scale, y: (py - view.y) / view.scale });
  const toScreen = (wx, wy) => ({ x: wx * view.scale + view.x, y: wy * view.scale + view.y });

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  let hintTimer;
  function hint(msg) {
    if (!msg) { hintEl.classList.remove('show'); return; }
    hintEl.textContent = msg;
    hintEl.classList.add('show');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hintEl.classList.remove('show'), 2600);
  }

  /* ------------------------------------------------------------------ *
   * Geometry — shape outlines as SVG path data
   * ------------------------------------------------------------------ */

  const n = (v) => Math.round(v * 100) / 100;

  /** Returns { d, overlay } — `d` is the filled silhouette, `overlay` are
   *  stroke-only detail paths (cylinder rim, note fold). */
  function shapePath(s) {
    const { x, y, w, h } = s;
    const r = x + w, b = y + h, cx = x + w / 2, cy = y + h / 2;
    const P = (...parts) => parts.map(n).join(' ');

    switch (s.type) {
      case 'rect':
        return { d: `M${P(x, y)}H${n(r)}V${n(b)}H${n(x)}Z`, overlay: [] };

      case 'process': {
        const k = Math.min(10, w / 4, h / 4);
        return { d: roundRectD(x, y, w, h, k), overlay: [] };
      }

      case 'terminator':
        return { d: roundRectD(x, y, w, h, Math.min(h / 2, w / 2)), overlay: [] };

      case 'decision':
        return { d: `M${P(cx, y)}L${P(r, cy)}L${P(cx, b)}L${P(x, cy)}Z`, overlay: [] };

      case 'data': {
        const o = Math.min(w * 0.22, 30);
        return { d: `M${P(x + o, y)}L${P(r, y)}L${P(r - o, b)}L${P(x, b)}Z`, overlay: [] };
      }

      case 'hexagon': {
        const o = Math.min(w * 0.2, 28);
        return { d: `M${P(x + o, y)}L${P(r - o, y)}L${P(r, cy)}L${P(r - o, b)}L${P(x + o, b)}L${P(x, cy)}Z`, overlay: [] };
      }

      case 'ellipse': {
        const rx = w / 2, ry = h / 2;
        return {
          d: `M${P(x, cy)}A${P(rx, ry)} 0 0 1 ${P(r, cy)}A${P(rx, ry)} 0 0 1 ${P(x, cy)}Z`,
          overlay: [],
        };
      }

      case 'database': {
        const ry = Math.min(h * 0.16, 16), rx = w / 2;
        return {
          d: `M${P(x, y + ry)}A${P(rx, ry)} 0 0 1 ${P(r, y + ry)}L${P(r, b - ry)}` +
             `A${P(rx, ry)} 0 0 1 ${P(x, b - ry)}Z`,
          overlay: [`M${P(x, y + ry)}A${P(rx, ry)} 0 0 0 ${P(r, y + ry)}`],
        };
      }

      case 'document': {
        const k = Math.min(h * 0.18, 20);
        return {
          d: `M${P(x, y)}H${n(r)}V${n(b - k)}C${P(r - w * 0.28, b - k - k * 1.25)} ` +
             `${P(x + w * 0.3, b - k + k * 1.5)} ${P(x, b - k)}Z`,
          overlay: [],
        };
      }

      case 'note': {
        const f = Math.min(w * 0.28, h * 0.34, 26);
        return {
          d: `M${P(x, y)}L${P(r - f, y)}L${P(r, y + f)}L${P(r, b)}L${P(x, b)}Z`,
          overlay: [`M${P(r - f, y)}L${P(r - f, y + f)}L${P(r, y + f)}`],
        };
      }

      case 'text':
      default:
        return { d: `M${P(x, y)}H${n(r)}V${n(b)}H${n(x)}Z`, overlay: [] };
    }
  }

  function roundRectD(x, y, w, h, k) {
    const r = x + w, b = y + h;
    const P = (...p) => p.map(n).join(' ');
    return `M${P(x + k, y)}H${n(r - k)}A${P(k, k)} 0 0 1 ${P(r, y + k)}V${n(b - k)}` +
           `A${P(k, k)} 0 0 1 ${P(r - k, b)}H${n(x + k)}A${P(k, k)} 0 0 1 ${P(x, b - k)}` +
           `V${n(y + k)}A${P(k, k)} 0 0 1 ${P(x + k, y)}Z`;
  }

  /* ------------------------------------------------------------------ *
   * Text layout (shared by canvas + SVG export)
   * ------------------------------------------------------------------ */

  function wrapText(text, fontSize, maxWidth) {
    measureCtx.font = `${fontSize}px ${FONT_STACK}`;
    const lines = [];
    for (const para of String(text).split('\n')) {
      if (!para) { lines.push(''); continue; }
      let line = '';
      for (const word of para.split(/\s+/)) {
        const test = line ? line + ' ' + word : word;
        if (measureCtx.measureText(test).width > maxWidth && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  const textPad = (s) => (s.type === 'decision' ? 0.62 : s.type === 'ellipse' ? 0.72 : 1) * (s.w - 16);

  function textLayout(s) {
    if (!s.text) return null;
    const fs = s.fontSize || 14;
    const lines = wrapText(s.text, fs, Math.max(24, textPad(s)));
    const lh = fs * 1.3;
    const top = s.y + s.h / 2 - (lines.length * lh) / 2 + lh / 2;
    return { lines, fs, lh, top, cx: s.x + s.w / 2 };
  }

  /* ------------------------------------------------------------------ *
   * Connectors
   * ------------------------------------------------------------------ */

  const DIRS = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }]; // t r b l

  function portPoint(s, i) {
    switch (i) {
      case 0: return { x: s.x + s.w / 2, y: s.y };
      case 1: return { x: s.x + s.w, y: s.y + s.h / 2 };
      case 2: return { x: s.x + s.w / 2, y: s.y + s.h };
      default: return { x: s.x, y: s.y + s.h / 2 };
    }
  }

  /** Resolve one connector end to a point + outward direction. */
  function endpoint(end, other) {
    if (end.id) {
      const s = byId(end.id);
      if (s && isShape(s)) {
        let a = end.anchor;
        if (a == null || a < 0) {
          // auto: pick the side facing the other end
          const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
          const dx = other.x - c.x, dy = other.y - c.y;
          a = Math.abs(dx) * s.h > Math.abs(dy) * s.w ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
        }
        return { p: portPoint(s, a), dir: DIRS[a] };
      }
    }
    // free end, or a bound shape that no longer exists
    return {
      p: { x: Number.isFinite(end.x) ? end.x : 0, y: Number.isFinite(end.y) ? end.y : 0 },
      dir: null,
    };
  }

  function connectorPoints(c) {
    // Rough targets first, so "auto" anchors know which way to face.
    const roughA = c.from.id ? centerOf(c.from.id) : { x: c.from.x, y: c.from.y };
    const roughB = c.to.id ? centerOf(c.to.id) : { x: c.to.x, y: c.to.y };
    const A = endpoint(c.from, roughB);
    const B = endpoint(c.to, roughA);

    if (c.route === 'straight' || (!A.dir && !B.dir)) return [A.p, B.p];

    const pad = 22;
    const a = A.dir ? { x: A.p.x + A.dir.x * pad, y: A.p.y + A.dir.y * pad } : A.p;
    const b = B.dir ? { x: B.p.x + B.dir.x * pad, y: B.p.y + B.dir.y * pad } : B.p;
    const horizA = A.dir ? A.dir.x !== 0 : Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
    const horizB = B.dir ? B.dir.x !== 0 : !horizA;

    let mid;
    if (horizA && horizB) {
      const mx = (a.x + b.x) / 2;
      mid = [{ x: mx, y: a.y }, { x: mx, y: b.y }];
    } else if (!horizA && !horizB) {
      const my = (a.y + b.y) / 2;
      mid = [{ x: a.x, y: my }, { x: b.x, y: my }];
    } else if (horizA) {
      mid = [{ x: b.x, y: a.y }];
    } else {
      mid = [{ x: a.x, y: b.y }];
    }
    return dedupe([A.p, a, ...mid, b, B.p]);
  }

  function centerOf(id) {
    const s = byId(id);
    return s ? { x: s.x + s.w / 2, y: s.y + s.h / 2 } : { x: 0, y: 0 };
  }

  function dedupe(pts) {
    const out = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (!last || Math.abs(last.x - p.x) > 0.5 || Math.abs(last.y - p.y) > 0.5) out.push(p);
    }
    return out.length > 1 ? out : pts.slice(0, 2);
  }

  /** Path data for a connector, honouring its routing style. */
  function connectorD(c, pts) {
    const P = (p) => `${n(p.x)} ${n(p.y)}`;
    if (c.route === 'curved' && pts.length > 2) {
      let d = `M${P(pts[0])}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const cur = pts[i], nx = pts[i + 1];
        d += ` L${P(lerp(pts[i - 1], cur, 0.999))} Q${P(cur)} ${P(lerp(cur, nx, 0.5))}`;
      }
      return d + ` L${P(pts[pts.length - 1])}`;
    }
    if (c.route === 'curved') {
      const [p0, p1] = pts;
      const mx = (p0.x + p1.x) / 2;
      return `M${P(p0)}C${n(mx)} ${n(p0.y)} ${n(mx)} ${n(p1.y)} ${P(p1)}`;
    }
    return `M${P(pts[0])}` + pts.slice(1).map((p) => `L${P(p)}`).join('');
  }

  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

  function arrowD(tip, from, size) {
    const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
    const a1 = ang + Math.PI * 0.83, a2 = ang - Math.PI * 0.83;
    return `M${n(tip.x)} ${n(tip.y)}L${n(tip.x + Math.cos(a1) * size)} ${n(tip.y + Math.sin(a1) * size)}` +
           `L${n(tip.x + Math.cos(a2) * size)} ${n(tip.y + Math.sin(a2) * size)}Z`;
  }

  const midPoint = (pts) => {
    const total = polyLength(pts);
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = dist(pts[i - 1], pts[i]);
      if (acc + seg >= total / 2) return lerp(pts[i - 1], pts[i], (total / 2 - acc) / (seg || 1));
      acc += seg;
    }
    return pts[0];
  };

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const polyLength = (pts) => pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);

  /* ------------------------------------------------------------------ *
   * Rendering
   * ------------------------------------------------------------------ */

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = wrap.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    canvas.style.width = r.width + 'px';
    canvas.style.height = r.height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.width / dpr, h = canvas.height / dpr;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fafbfc';
    ctx.fillRect(0, 0, w, h);
    if (doc.grid) drawGrid(w, h);

    ctx.translate(view.x, view.y);
    ctx.scale(view.scale, view.scale);

    for (const it of doc.items) {
      if (it.id === ui.editingId && it.kind !== 'connector') continue;
      drawItem(ctx, it, { skipText: it.id === ui.editingId });
    }
    if (anim.playing && anim.plan) drawPlayback(ctx, anim.now - anim.t0, anim.plan);

    ctx.restore();

    drawOverlay(w, h);
  }

  function drawGrid(w, h) {
    const step = GRID * view.scale;
    if (step < 6) return;
    const major = step * 5;
    ctx.save();
    ctx.lineWidth = 1;
    for (const [size, color] of [[step, '#eceef2'], [major, '#dfe3e9']]) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (let x = ((view.x % size) + size) % size; x < w; x += size) {
        ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, h);
      }
      for (let y = ((view.y % size) + size) % size; y < h; y += size) {
        ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(w, Math.round(y) + .5);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawItem(c, it, opts = {}) {
    if (isShape(it)) return drawShapeItem(c, it, opts);
    if (isConn(it)) return drawConnector(c, it, opts);
    if (it.kind === 'ink') return drawInk(c, it);
  }

  function drawShapeItem(c, s, opts) {
    if (s.type !== 'text') {
      const { d, overlay } = shapePath(s);
      const p = new Path2D(d);
      if (s.fill && s.fill !== 'none') { c.fillStyle = s.fill; c.fill(p); }
      if (s.stroke && s.stroke !== 'none') {
        c.strokeStyle = s.stroke;
        c.lineWidth = s.strokeWidth;
        c.setLineDash(s.dash ? [7, 5] : []);
        c.lineJoin = 'round';
        c.stroke(p);
        for (const o of overlay) c.stroke(new Path2D(o));
        c.setLineDash([]);
      }
    }
    if (opts.skipText) return;
    const t = textLayout(s);
    if (!t) return;
    c.fillStyle = s.textColor || '#1d2129';
    c.font = `${t.fs}px ${FONT_STACK}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    t.lines.forEach((line, i) => c.fillText(line, t.cx, t.top + i * t.lh));
  }

  function drawConnector(c, con, opts = {}) {
    const pts = connectorPoints(con);
    const color = con.stroke === 'none' ? '#1d2129' : con.stroke;
    c.strokeStyle = color;
    c.fillStyle = color;
    c.lineWidth = con.strokeWidth;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    if (con.flow) {
      // dashes march from the source towards the target
      const period = 14;
      c.setLineDash([8, 6]);
      c.lineDashOffset = -((((opts.clock ?? anim.now) * 0.05 * doc.speed) % period) + period) % period;
    } else {
      c.setLineDash(con.dash ? [7, 5] : []);
    }
    c.stroke(new Path2D(connectorD(con, pts)));
    c.setLineDash([]);
    c.lineDashOffset = 0;

    const size = 5 + con.strokeWidth * 2;
    if (con.arrowEnd) c.fill(new Path2D(arrowD(pts[pts.length - 1], pts[pts.length - 2], size)));
    if (con.arrowStart) c.fill(new Path2D(arrowD(pts[0], pts[1], size)));

    if (con.text && !opts.skipText) {
      const m = midPoint(pts);
      const fs = con.fontSize || 12;
      c.font = `${fs}px ${FONT_STACK}`;
      const lines = String(con.text).split('\n');
      const wdt = Math.max(...lines.map((l) => c.measureText(l).width));
      c.fillStyle = '#fafbfc';
      c.fillRect(m.x - wdt / 2 - 4, m.y - (fs * 1.3 * lines.length) / 2 - 2, wdt + 8, fs * 1.3 * lines.length + 4);
      c.fillStyle = '#1d2129';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      lines.forEach((l, i) => c.fillText(l, m.x, m.y - ((lines.length - 1) * fs * 1.3) / 2 + i * fs * 1.3));
    }
  }

  function drawInk(c, it) {
    if (it.points.length < 2) return;
    c.strokeStyle = it.stroke;
    c.lineWidth = it.strokeWidth;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.stroke(new Path2D(inkD(it)));
  }

  const inkD = (it) =>
    `M${n(it.points[0].x)} ${n(it.points[0].y)}` +
    it.points.slice(1).map((p) => `L${n(p.x)} ${n(p.y)}`).join('');

  /** Selection handles, hover ports, marquee, in-progress connector. */
  function drawOverlay(w, h) {
    const sel = selected();
    ctx.save();
    ctx.lineWidth = 1;

    for (const it of sel) {
      ctx.strokeStyle = '#4f46e5';
      if (isConn(it)) {
        const pts = connectorPoints(it).map((p) => toScreen(p.x, p.y));
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
        ctx.setLineDash([]);
        for (const p of [pts[0], pts[pts.length - 1]]) dot(p.x, p.y, 5, '#fff', '#4f46e5');
      } else {
        const b = bounds(it);
        const a = toScreen(b.x, b.y), z = toScreen(b.x + b.w, b.y + b.h);
        ctx.strokeRect(a.x - .5, a.y - .5, z.x - a.x + 1, z.y - a.y + 1);
      }
    }

    if (sel.length && sel.some(isShape) || sel.length > 1) {
      const b = groupBounds(sel);
      if (b) {
        const a = toScreen(b.x, b.y), z = toScreen(b.x + b.w, b.y + b.h);
        if (sel.length > 1) {
          ctx.strokeStyle = '#4f46e5';
          ctx.setLineDash([5, 4]);
          ctx.strokeRect(a.x - .5, a.y - .5, z.x - a.x + 1, z.y - a.y + 1);
          ctx.setLineDash([]);
        }
        for (const [hx, hy] of handlePositions(a, z)) dot(hx, hy, HANDLE / 2, '#fff', '#4f46e5', true);
      }
    }

    // ports on hovered shape
    const hov = ui.hoverId && byId(ui.hoverId);
    if (hov && isShape(hov) && ui.mode === 'idle' && (ui.tool === 'select' || ui.tool === 'connector')) {
      for (let i = 0; i < 4; i++) {
        const p = toScreen(...Object.values(portPoint(hov, i)));
        dot(p.x, p.y, PORT_R, '#fff', '#4f46e5');
      }
    }

    if (ui.mode === 'marquee' && ui.drag) {
      const a = toScreen(ui.drag.x0, ui.drag.y0), z = toScreen(ui.drag.x1, ui.drag.y1);
      ctx.fillStyle = 'rgba(79,70,229,.09)';
      ctx.strokeStyle = '#4f46e5';
      ctx.setLineDash([4, 3]);
      const x = Math.min(a.x, z.x), y = Math.min(a.y, z.y);
      ctx.fillRect(x, y, Math.abs(z.x - a.x), Math.abs(z.y - a.y));
      ctx.strokeRect(x + .5, y + .5, Math.abs(z.x - a.x), Math.abs(z.y - a.y));
      ctx.setLineDash([]);
    }

    if (ui.mode === 'draw-connector' && ui.drag) {
      ctx.save();
      ctx.translate(view.x, view.y);
      ctx.scale(view.scale, view.scale);
      drawConnector(ctx, ui.drag.ghost);
      ctx.restore();
      if (ui.drag.target) {
        const t = byId(ui.drag.target);
        if (t) {
          const b = bounds(t);
          const a = toScreen(b.x, b.y), z = toScreen(b.x + b.w, b.y + b.h);
          ctx.strokeStyle = '#4f46e5';
          ctx.lineWidth = 2;
          ctx.strokeRect(a.x - 2, a.y - 2, z.x - a.x + 4, z.y - a.y + 4);
        }
      }
    }

    if (ui.mode === 'draw-shape' && ui.drag) {
      ctx.save();
      ctx.translate(view.x, view.y);
      ctx.scale(view.scale, view.scale);
      drawShapeItem(ctx, ui.drag.ghost, {});
      ctx.restore();
    }

    ctx.restore();
  }

  function dot(x, y, r, fill, stroke, square) {
    ctx.beginPath();
    if (square) ctx.rect(x - r, y - r, r * 2, r * 2);
    else ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  const handlePositions = (a, z) => [
    [a.x, a.y], [(a.x + z.x) / 2, a.y], [z.x, a.y],
    [z.x, (a.y + z.y) / 2], [z.x, z.y], [(a.x + z.x) / 2, z.y],
    [a.x, z.y], [a.x, (a.y + z.y) / 2],
  ];

  const HANDLE_DIRS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  const HANDLE_CURSORS = ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize',
    'nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize'];

  /* ------------------------------------------------------------------ *
   * Bounds & hit testing
   * ------------------------------------------------------------------ */

  function bounds(it) {
    if (isShape(it)) return { x: it.x, y: it.y, w: it.w, h: it.h };
    const pts = isConn(it) ? connectorPoints(it) : it.points;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  function groupBounds(items) {
    if (!items.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of items) {
      const b = bounds(it);
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function hitTest(wp) {
    const tol = 6 / view.scale;
    for (let i = doc.items.length - 1; i >= 0; i--) {
      const it = doc.items[i];
      if (isShape(it)) {
        if (it.type === 'text' || it.fill === 'none') {
          const b = bounds(it);
          if (wp.x >= b.x - tol && wp.x <= b.x + b.w + tol && wp.y >= b.y - tol && wp.y <= b.y + b.h + tol) return it;
        } else if (hitCtx.isPointInPath(new Path2D(shapePath(it).d), wp.x, wp.y)) {
          return it;
        }
      } else if (isConn(it)) {
        if (nearPolyline(connectorPoints(it), wp, Math.max(tol, it.strokeWidth))) return it;
      } else if (it.kind === 'ink') {
        if (nearPolyline(it.points, wp, Math.max(tol, it.strokeWidth))) return it;
      }
    }
    return null;
  }

  function nearPolyline(pts, p, tol) {
    for (let i = 1; i < pts.length; i++) if (distToSeg(p, pts[i - 1], pts[i]) <= tol) return true;
    return false;
  }

  function distToSeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len, 0, 1) : 0;
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  function portAt(screenPt) {
    const hov = ui.hoverId && byId(ui.hoverId);
    if (!hov || !isShape(hov)) return null;
    for (let i = 0; i < 4; i++) {
      const w = portPoint(hov, i);
      const s = toScreen(w.x, w.y);
      if (Math.hypot(s.x - screenPt.x, s.y - screenPt.y) <= PORT_R + 3) return { shape: hov, anchor: i };
    }
    return null;
  }

  function handleAt(screenPt) {
    const sel = selected();
    if (!sel.length) return -1;
    const b = groupBounds(sel);
    if (!b || (sel.length === 1 && isConn(sel[0]))) return -1;
    const a = toScreen(b.x, b.y), z = toScreen(b.x + b.w, b.y + b.h);
    const pos = handlePositions(a, z);
    for (let i = 0; i < pos.length; i++) {
      if (Math.abs(pos[i][0] - screenPt.x) <= HANDLE && Math.abs(pos[i][1] - screenPt.y) <= HANDLE) return i;
    }
    return -1;
  }

  function endpointAt(screenPt) {
    for (const it of selected()) {
      if (!isConn(it)) continue;
      const pts = connectorPoints(it);
      for (const [idx, p] of [[0, pts[0]], [1, pts[pts.length - 1]]]) {
        const s = toScreen(p.x, p.y);
        if (Math.hypot(s.x - screenPt.x, s.y - screenPt.y) <= 7) return { conn: it, which: idx ? 'to' : 'from' };
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * History
   * ------------------------------------------------------------------ */

  const history = { past: [], future: [] };

  const snapshot = () => JSON.stringify({ name: doc.name, items: doc.items });

  function commit() {
    history.past.push(snapshot());
    if (history.past.length > 120) history.past.shift();
    history.future.length = 0;
    persist();
    refreshUndo();
  }

  function restore(json) {
    const data = JSON.parse(json);
    doc.name = data.name;
    doc.items = data.items;
    nameInput.value = doc.name;
    ui.selection = new Set([...ui.selection].filter((id) => byId(id)));
    persist();
    renderInspector();
    draw();
  }

  function undo() {
    if (!history.past.length) return;
    history.future.push(snapshot());
    restore(history.past.pop());
    refreshUndo();
  }

  function redo() {
    if (!history.future.length) return;
    history.past.push(snapshot());
    restore(history.future.pop());
    refreshUndo();
  }

  function refreshUndo() {
    $('#btn-undo').disabled = !history.past.length;
    $('#btn-redo').disabled = !history.future.length;
  }

  const persist = () => {
    syncClock();
    try {
      localStorage.setItem('draw.doc', JSON.stringify({
        name: doc.name, items: doc.items, grid: doc.grid, snap: doc.snap,
        exportBg: doc.exportBg, speed: doc.speed,
      }));
    } catch (_) { /* storage may be unavailable — not fatal */ }
  };

  /* ------------------------------------------------------------------ *
   * Item factories
   * ------------------------------------------------------------------ */

  function makeShape(type, x, y, w, h) {
    return {
      id: nextId(), kind: 'shape', type,
      x, y, w, h,
      text: '',
      fill: type === 'text' ? 'none' : ui.style.fill,
      stroke: type === 'text' ? 'none' : ui.style.stroke,
      strokeWidth: ui.style.strokeWidth,
      dash: ui.style.dash,
      fontSize: ui.style.fontSize,
      textColor: '#1d2129',
    };
  }

  function makeConnector(from, to) {
    return {
      id: nextId(), kind: 'connector',
      from, to,
      route: ui.connStyle.route,
      arrowStart: ui.connStyle.arrowStart,
      arrowEnd: ui.connStyle.arrowEnd,
      stroke: ui.style.stroke === 'none' ? '#1d2129' : ui.style.stroke,
      strokeWidth: Math.max(1.5, ui.style.strokeWidth),
      dash: false,
      flow: ui.connStyle.flow,
      text: '',
      fontSize: 12,
    };
  }

  /* ------------------------------------------------------------------ *
   * Pointer interaction
   * ------------------------------------------------------------------ */

  function localPoint(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (ui.editingId) commitEditor();
    canvas.setPointerCapture(e.pointerId);
    const sp = localPoint(e);
    const wp = toWorld(sp.x, sp.y);

    if (e.button === 1 || ui.spaceDown || ui.tool === 'hand') {
      ui.mode = 'pan';
      ui.drag = { sx: sp.x, sy: sp.y, vx: view.x, vy: view.y };
      canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;

    if (ui.tool === 'select') {
      const ep = endpointAt(sp);
      if (ep) {
        ui.mode = 'endpoint';
        ui.drag = { ...ep, before: snapshot() };
        return;
      }
      const hIdx = handleAt(sp);
      if (hIdx >= 0) {
        const items = selected();
        ui.mode = 'resize';
        ui.drag = {
          handle: hIdx,
          start: groupBounds(items),
          originals: items.map(cloneGeom),
          before: snapshot(),
        };
        return;
      }
      const port = portAt(sp);
      if (port) return startConnector(port.shape, port.anchor, wp);

      const hit = hitTest(wp);
      if (hit) {
        if (e.shiftKey) {
          ui.selection.has(hit.id) ? ui.selection.delete(hit.id) : ui.selection.add(hit.id);
        } else if (!ui.selection.has(hit.id)) {
          ui.selection = new Set([hit.id]);
        }
        renderInspector();
        ui.mode = 'move';
        ui.drag = {
          wx: wp.x, wy: wp.y, moved: false,
          originals: selected().map(cloneGeom),
          before: snapshot(),
        };
        draw();
        return;
      }
      if (!e.shiftKey) ui.selection.clear();
      ui.mode = 'marquee';
      ui.drag = { x0: wp.x, y0: wp.y, x1: wp.x, y1: wp.y, add: e.shiftKey, base: new Set(ui.selection) };
      renderInspector();
      draw();
      return;
    }

    if (ui.tool === 'connector') {
      const port = portAt(sp);
      const hit = port ? port.shape : hitTest(wp);
      if (hit && isShape(hit)) return startConnector(hit, port ? port.anchor : -1, wp);
      ui.mode = 'draw-connector';
      ui.drag = { from: { x: snapVal(wp.x), y: snapVal(wp.y) }, ghost: null, target: null };
      ui.drag.ghost = makeConnector({ ...ui.drag.from }, { x: wp.x, y: wp.y });
      return;
    }

    if (ui.tool === 'pen') {
      ui.mode = 'pen';
      const ink = {
        id: nextId(), kind: 'ink', points: [{ x: wp.x, y: wp.y }],
        stroke: ui.style.stroke === 'none' ? '#1d2129' : ui.style.stroke,
        strokeWidth: Math.max(1.5, ui.style.strokeWidth),
      };
      doc.items.push(ink);
      ui.drag = { ink, before: snapshot() };
      return;
    }

    if (ui.tool === 'text') {
      const before = snapshot();
      const s = makeShape('text', snapVal(wp.x - 60), snapVal(wp.y - 14), 120, 28);
      s.text = '';
      doc.items.push(s);
      ui.pendingCreate = before;   // only enters history once it has content
      ui.selection = new Set([s.id]);
      setTool('select');
      draw();
      openEditor(s);
      return;
    }

    // shape tools: click to place at default size, or drag to size
    const def = SHAPE_TOOLS.find((t) => t.type === ui.tool);
    if (def) {
      ui.mode = 'draw-shape';
      const start = { x: snapVal(wp.x), y: snapVal(wp.y) };
      ui.drag = { start, def, ghost: makeShape(def.type, start.x, start.y, 0, 0), dragged: false };
      return;
    }
  });

  function startConnector(shape, anchor, wp) {
    ui.mode = 'draw-connector';
    ui.drag = {
      from: { id: shape.id, anchor },
      target: null,
      ghost: makeConnector({ id: shape.id, anchor }, { x: wp.x, y: wp.y }),
    };
    draw();
  }

  const cloneGeom = (it) => {
    if (isShape(it)) return { id: it.id, x: it.x, y: it.y, w: it.w, h: it.h, fontSize: it.fontSize };
    if (it.kind === 'ink') return { id: it.id, points: it.points.map((p) => ({ ...p })) };
    return {
      id: it.id,
      from: { ...it.from },
      to: { ...it.to },
    };
  };

  canvas.addEventListener('pointermove', (e) => {
    const sp = localPoint(e);
    const wp = toWorld(sp.x, sp.y);

    if (ui.mode === 'idle') {
      const hit = hitTest(wp);
      const id = hit ? hit.id : null;
      const cur = cursorFor(sp, hit);
      if (canvas.style.cursor !== cur) canvas.style.cursor = cur;
      if (id !== ui.hoverId) { ui.hoverId = id; draw(); }
      return;
    }

    switch (ui.mode) {
      case 'pan':
        view.x = ui.drag.vx + (sp.x - ui.drag.sx);
        view.y = ui.drag.vy + (sp.y - ui.drag.sy);
        draw();
        break;

      case 'marquee':
        ui.drag.x1 = wp.x; ui.drag.y1 = wp.y;
        applyMarquee();
        draw();
        break;

      case 'move': {
        let dx = wp.x - ui.drag.wx, dy = wp.y - ui.drag.wy;
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        if (doc.snap && ui.drag.originals.length) {
          const o = ui.drag.originals[0];
          if (o.x !== undefined) {
            dx = Math.round((o.x + dx) / GRID) * GRID - o.x;
            dy = Math.round((o.y + dy) / GRID) * GRID - o.y;
          }
        }
        if (dx || dy) ui.drag.moved = true;
        for (const o of ui.drag.originals) {
          const it = byId(o.id);
          if (!it) continue;
          if (isShape(it)) { it.x = o.x + dx; it.y = o.y + dy; }
          else if (it.kind === 'ink') it.points = o.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
          else {
            for (const end of ['from', 'to']) {
              if (o[end].id == null) { it[end].x = o[end].x + dx; it[end].y = o[end].y + dy; }
            }
          }
        }
        draw();
        break;
      }

      case 'resize': {
        applyResize(wp, e.shiftKey);
        draw();
        break;
      }

      case 'endpoint': {
        const { conn, which } = ui.drag;
        const hit = hitTest(wp);
        const port = portAt(sp);
        if (port) conn[which] = { id: port.shape.id, anchor: port.anchor };
        else if (hit && isShape(hit) && hit.id !== (which === 'from' ? conn.to.id : conn.from.id)) {
          conn[which] = { id: hit.id, anchor: -1 };
        } else {
          conn[which] = { x: snapVal(wp.x), y: snapVal(wp.y) };
        }
        ui.hoverId = hit ? hit.id : null;
        draw();
        break;
      }

      case 'draw-shape': {
        const d = ui.drag;
        const x = snapVal(Math.min(d.start.x, wp.x)), y = snapVal(Math.min(d.start.y, wp.y));
        const w = Math.abs(snapVal(wp.x) - d.start.x), h = Math.abs(snapVal(wp.y) - d.start.y);
        if (w > 4 || h > 4) d.dragged = true;
        Object.assign(d.ghost, { x, y, w, h });
        draw();
        break;
      }

      case 'draw-connector': {
        const hit = hitTest(wp);
        const port = portAt(sp);
        const fromId = ui.drag.from.id;
        if (port && port.shape.id !== fromId) {
          ui.drag.ghost.to = { id: port.shape.id, anchor: port.anchor };
          ui.drag.target = port.shape.id;
        } else if (hit && isShape(hit) && hit.id !== fromId) {
          ui.drag.ghost.to = { id: hit.id, anchor: -1 };
          ui.drag.target = hit.id;
        } else {
          ui.drag.ghost.to = { x: wp.x, y: wp.y };
          ui.drag.target = null;
        }
        ui.hoverId = hit && hit.id !== fromId ? hit.id : null;
        draw();
        break;
      }

      case 'pen':
        ui.drag.ink.points.push({ x: wp.x, y: wp.y });
        draw();
        break;
    }
  });

  function cursorFor(sp, hit) {
    if (ui.spaceDown || ui.tool === 'hand') return 'grab';
    if (ui.tool === 'select') {
      const h = handleAt(sp);
      if (h >= 0) return HANDLE_CURSORS[h];
      if (endpointAt(sp)) return 'move';
      if (portAt(sp)) return 'crosshair';
      return hit ? 'move' : 'default';
    }
    return 'crosshair';
  }

  canvas.addEventListener('pointerup', (e) => {
    const sp = localPoint(e);
    const wp = toWorld(sp.x, sp.y);
    const mode = ui.mode;
    const d = ui.drag;
    ui.mode = 'idle';
    ui.drag = null;
    canvas.style.cursor = 'default';

    switch (mode) {
      case 'move':
        if (d.moved) { history.past.push(d.before); history.future.length = 0; persist(); refreshUndo(); }
        break;

      case 'resize':
      case 'endpoint':
        history.past.push(d.before);
        history.future.length = 0;
        persist();
        refreshUndo();
        break;

      case 'pen':
        if (d.ink.points.length < 2) doc.items.pop();
        else { history.past.push(d.before); history.future.length = 0; persist(); refreshUndo(); }
        break;

      case 'draw-shape': {
        const g = d.ghost;
        if (!d.dragged) {
          g.w = d.def.w; g.h = d.def.h;
          g.x = snapVal(d.start.x - g.w / 2);
          g.y = snapVal(d.start.y - g.h / 2);
        }
        g.w = Math.max(MIN_SIZE, g.w);
        g.h = Math.max(MIN_SIZE, g.h);
        doc.items.push(g);
        commit();
        ui.selection = new Set([g.id]);
        setTool('select');
        renderInspector();
        draw();
        openEditor(g);
        return;
      }

      case 'draw-connector': {
        const c = d.ghost;
        const endsAtShape = c.to.id != null;
        if (!endsAtShape) {
          c.to = { x: snapVal(wp.x), y: snapVal(wp.y) };
          const from = endpoint(c.from, c.to).p;
          if (dist(from, c.to) < 12) { draw(); return; }   // stray click, no connector
        }
        doc.items.push(c);
        commit();
        ui.selection = new Set([c.id]);
        renderInspector();
        break;
      }

      case 'marquee':
        renderInspector();
        break;
    }
    draw();
  });

  canvas.addEventListener('pointercancel', () => { ui.mode = 'idle'; ui.drag = null; draw(); });

  function applyMarquee() {
    const d = ui.drag;
    const r = {
      x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1),
      w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0),
    };
    ui.selection = new Set(d.add ? d.base : []);
    for (const it of doc.items) {
      const b = bounds(it);
      if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) ui.selection.add(it.id);
    }
  }

  function applyResize(wp, keepRatio) {
    const d = ui.drag;
    const [hx, hy] = HANDLE_DIRS[d.handle];
    const s = d.start;
    let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h;

    if (hx < 0) x0 = Math.min(snapVal(wp.x), x1 - MIN_SIZE);
    if (hx > 0) x1 = Math.max(snapVal(wp.x), x0 + MIN_SIZE);
    if (hy < 0) y0 = Math.min(snapVal(wp.y), y1 - MIN_SIZE);
    if (hy > 0) y1 = Math.max(snapVal(wp.y), y0 + MIN_SIZE);

    let sx = (x1 - x0) / (s.w || 1), sy = (y1 - y0) / (s.h || 1);
    if (keepRatio && hx && hy) {
      const k = Math.max(sx, sy);
      sx = sy = k;
      if (hx < 0) x0 = x1 - s.w * k; else x1 = x0 + s.w * k;
      if (hy < 0) y0 = y1 - s.h * k; else y1 = y0 + s.h * k;
    }
    if (!hx) { sx = 1; x0 = s.x; }
    if (!hy) { sy = 1; y0 = s.y; }

    const mapX = (v) => x0 + (v - s.x) * sx;
    const mapY = (v) => y0 + (v - s.y) * sy;

    for (const o of d.originals) {
      const it = byId(o.id);
      if (!it) continue;
      if (isShape(it)) {
        it.x = mapX(o.x); it.y = mapY(o.y);
        it.w = Math.max(MIN_SIZE, o.w * sx);
        it.h = Math.max(MIN_SIZE, o.h * sy);
      } else if (it.kind === 'ink') {
        it.points = o.points.map((p) => ({ x: mapX(p.x), y: mapY(p.y) }));
      } else {
        for (const end of ['from', 'to']) {
          if (o[end].id == null) { it[end].x = mapX(o[end].x); it[end].y = mapY(o[end].y); }
        }
      }
    }
  }

  /* zoom ------------------------------------------------------------- */

  wrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      zoomAt(localPoint(e), Math.pow(0.99, e.deltaY));
    } else if (e.shiftKey) {
      view.x -= e.deltaY; draw();
    } else {
      view.x -= e.deltaX; view.y -= e.deltaY; draw();
    }
  }, { passive: false });

  function zoomAt(pt, factor) {
    const before = toWorld(pt.x, pt.y);
    view.scale = clamp(view.scale * factor, 0.1, 6);
    const after = toWorld(pt.x, pt.y);
    view.x += (after.x - before.x) * view.scale;
    view.y += (after.y - before.y) * view.scale;
    updateZoomLabel();
    draw();
  }

  function zoomCenter(factor) {
    zoomAt({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }, factor);
  }

  function zoomFit() {
    const b = groupBounds(doc.items);
    if (!b) { view.scale = 1; view.x = 0; view.y = 0; updateZoomLabel(); draw(); return; }
    const pad = 60;
    const sx = (canvas.clientWidth - pad * 2) / (b.w || 1);
    const sy = (canvas.clientHeight - pad * 2) / (b.h || 1);
    view.scale = clamp(Math.min(sx, sy), 0.1, 2);
    view.x = canvas.clientWidth / 2 - (b.x + b.w / 2) * view.scale;
    view.y = canvas.clientHeight / 2 - (b.y + b.h / 2) * view.scale;
    updateZoomLabel();
    draw();
  }

  const updateZoomLabel = () => { $('#zoom-level').textContent = Math.round(view.scale * 100) + '%'; };

  /* ------------------------------------------------------------------ *
   * Text editing
   * ------------------------------------------------------------------ */

  canvas.addEventListener('dblclick', (e) => {
    const wp = toWorld(...Object.values(localPoint(e)));
    const hit = hitTest(wp);
    if (!hit || hit.kind === 'ink') return;
    ui.selection = new Set([hit.id]);
    renderInspector();
    openEditor(hit);
  });

  function openEditor(item) {
    ui.editingId = item.id;
    const isC = isConn(item);
    const fs = (item.fontSize || 14) * view.scale;

    let box;
    if (isC) {
      const m = midPoint(connectorPoints(item));
      const s = toScreen(m.x, m.y);
      box = { x: s.x - 60, y: s.y - fs, w: 120, h: fs * 2 };
    } else {
      const a = toScreen(item.x, item.y);
      box = { x: a.x, y: a.y, w: item.w * view.scale, h: item.h * view.scale };
    }

    editor.hidden = false;
    editor.value = item.text || '';
    editor.style.left = box.x + 'px';
    editor.style.top = box.y + 'px';
    editor.style.width = box.w + 'px';
    editor.style.height = box.h + 'px';
    editor.style.font = `${fs}px ${FONT_STACK}`;
    editor.style.lineHeight = fs * 1.3 + 'px';
    editor.style.paddingTop = isC ? '0' : Math.max(0, (box.h - fs * 1.3) / 2) + 'px';
    draw();
    // The browser moves focus to the canvas as the default action of the very
    // pointer event that opened this editor, so claim focus after that lands.
    requestAnimationFrame(() => {
      if (ui.editingId !== item.id) return;
      editor.focus();
      editor.select();
    });
  }

  function commitEditor() {
    const item = byId(ui.editingId);
    const pending = ui.pendingCreate;
    ui.pendingCreate = null;
    ui.editingId = null;
    editor.hidden = true;
    if (!item) { draw(); return; }

    const val = editor.value.replace(/\s+$/, '');
    const isTextBox = item.kind === 'shape' && item.type === 'text';
    const before = pending || snapshot();
    let record = false;

    if (isTextBox && !val) {
      // an empty text box has nothing to show — drop it
      doc.items = doc.items.filter((i) => i.id !== item.id);
      ui.selection.delete(item.id);
      record = !pending;            // a brand new one never entered history
      persist();
    } else if (val !== (item.text || '') || pending) {
      item.text = val;
      if (isTextBox) fitTextBox(item);
      record = true;
    }

    if (record) {
      history.past.push(before);
      history.future.length = 0;
      persist();
      refreshUndo();
    }
    renderInspector();
    draw();
  }

  function fitTextBox(s) {
    const fs = s.fontSize || 14;
    measureCtx.font = `${fs}px ${FONT_STACK}`;
    const lines = String(s.text).split('\n');
    s.w = Math.max(40, ...lines.map((l) => measureCtx.measureText(l).width + 12));
    s.h = Math.max(fs * 1.4, lines.length * fs * 1.3 + 8);
  }

  editor.addEventListener('blur', () => { if (ui.editingId) commitEditor(); });
  editor.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      commitEditor();
      canvas.focus();
    }
  });

  /* ------------------------------------------------------------------ *
   * Commands
   * ------------------------------------------------------------------ */

  function deleteSelection() {
    if (!ui.selection.size) return;
    const before = snapshot();
    const ids = new Set(ui.selection);
    doc.items = doc.items.filter((it) => {
      if (ids.has(it.id)) return false;
      if (isConn(it) && (ids.has(it.from.id) || ids.has(it.to.id))) return false;
      return true;
    });
    ui.selection.clear();
    history.past.push(before);
    history.future.length = 0;
    persist();
    refreshUndo();
    renderInspector();
    draw();
  }

  function duplicateSelection(dx = 20, dy = 20) {
    const items = selected();
    if (!items.length) return;
    const before = snapshot();
    const map = new Map();
    const copies = items.map((it) => {
      const c = JSON.parse(JSON.stringify(it));
      c.id = nextId();
      map.set(it.id, c.id);
      return c;
    });
    for (const c of copies) {
      if (isShape(c)) { c.x += dx; c.y += dy; }
      else if (c.kind === 'ink') c.points = c.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      else {
        for (const end of ['from', 'to']) {
          if (c[end].id != null) c[end].id = map.get(c[end].id) ?? c[end].id;
          else { c[end].x += dx; c[end].y += dy; }
        }
      }
    }
    doc.items.push(...copies);
    ui.selection = new Set(copies.map((c) => c.id));
    history.past.push(before);
    history.future.length = 0;
    persist();
    refreshUndo();
    renderInspector();
    draw();
  }

  function arrange(dir) {
    const items = selected();
    if (!items.length) return;
    const before = snapshot();
    const set = new Set(items.map((i) => i.id));
    const rest = doc.items.filter((i) => !set.has(i.id));
    const moved = doc.items.filter((i) => set.has(i.id));
    doc.items = dir === 'front' ? [...rest, ...moved] : [...moved, ...rest];
    history.past.push(before);
    history.future.length = 0;
    persist();
    refreshUndo();
    draw();
  }

  function applyToSelection(fn, styleKey, value) {
    const items = selected();
    if (!items.length) {
      if (styleKey) { ui.style[styleKey] = value; renderInspector(); }
      return;
    }
    const before = snapshot();
    items.forEach(fn);
    if (styleKey) ui.style[styleKey] = value;
    history.past.push(before);
    history.future.length = 0;
    persist();
    refreshUndo();
    renderInspector();
    draw();
  }

  function nudge(dx, dy) {
    const items = selected();
    if (!items.length) return;
    const before = snapshot();
    for (const it of items) {
      if (isShape(it)) { it.x += dx; it.y += dy; }
      else if (it.kind === 'ink') it.points.forEach((p) => { p.x += dx; p.y += dy; });
      else for (const end of ['from', 'to']) if (it[end].id == null) { it[end].x += dx; it[end].y += dy; }
    }
    history.past.push(before);
    history.future.length = 0;
    persist();
    refreshUndo();
    draw();
  }

  /* ------------------------------------------------------------------ *
   * Keyboard
   * ------------------------------------------------------------------ */

  window.addEventListener('keydown', (e) => {
    if (e.target === nameInput || e.target === editor) return;
    if (ui.editingId) {                 // editor is open but focus hasn't landed yet
      if (e.key === 'Escape') commitEditor();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;

    if (e.code === 'Space' && !ui.spaceDown) {
      ui.spaceDown = true;
      canvas.style.cursor = 'grab';
      e.preventDefault();
      return;
    }

    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      ui.selection = new Set(doc.items.map((i) => i.id));
      renderInspector();
      draw();
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection(); return; }
    if (mod && e.key.toLowerCase() === 'c') { ui.clipboard = selected().map((i) => JSON.parse(JSON.stringify(i))); return; }
    if (mod && e.key.toLowerCase() === 'v') {
      if (!ui.clipboard || !ui.clipboard.length) return;
      const keep = new Set(ui.selection);
      ui.selection = new Set(ui.clipboard.map((i) => i.id));
      const existing = new Set(doc.items.map((i) => i.id));
      const missing = ui.clipboard.filter((i) => !existing.has(i.id));
      doc.items.push(...missing);
      duplicateSelection(24, 24);
      doc.items = doc.items.filter((i) => !missing.some((m) => m.id === i.id));
      if (!ui.selection.size) ui.selection = keep;
      draw();
      return;
    }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); download('json'); return; }
    if (mod && e.key === '0') { e.preventDefault(); view.scale = 1; updateZoomLabel(); draw(); return; }

    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    if (e.key === 'Escape') { ui.selection.clear(); setTool('select'); renderInspector(); draw(); return; }
    if (e.key === 'Enter' && ui.selection.size === 1) {
      const it = selected()[0];
      if (it && it.kind !== 'ink') { e.preventDefault(); openEditor(it); }
      return;
    }

    const step = e.shiftKey ? GRID : 1;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (arrows[e.key]) { e.preventDefault(); nudge(...arrows[e.key]); return; }

    if (mod || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'v') return setTool('select');
    if (k === 'c') return setTool('connector');
    if (k === 'p') return setTool('pen');
    if (k === 'x') return setTool('text');
    if (k === 'g') { doc.grid = !doc.grid; persist(); renderInspector(); draw(); return; }
    if (k === 'a') { togglePlayback(); renderInspector(); return; }
    const st = SHAPE_TOOLS.find((t) => t.key === k);
    if (st) setTool(st.type);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') { ui.spaceDown = false; canvas.style.cursor = 'default'; }
  });

  /* ------------------------------------------------------------------ *
   * Toolbar
   * ------------------------------------------------------------------ */

  const ICONS = {
    select: '<path d="M5 3.5 18 11l-5.6 1.6L10.6 18Z"/>',
    hand: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-1.5a1.5 1.5 0 0 1 3 0V12m0-1a1.5 1.5 0 0 1 3 0v4a5 5 0 0 1-5 5h-1.2a4 4 0 0 1-3.1-1.5L5 15.5a1.6 1.6 0 0 1 2.4-2L8 14"/>',
    connector: '<path d="M4 20 20 4"/><path d="M20 10V4h-6"/>',
    text: '<path d="M5 6h14"/><path d="M12 6v13"/>',
    pen: '<path d="M4 20s2-6 5-9 6-5 8-5 3 3 1 5-8 4-9 7 4 2 6 1"/>',
  };

  function buildTools() {
    const groups = [
      [{ type: 'select', tip: 'Select  (V)', icon: ICONS.select }, { type: 'hand', tip: 'Pan  (hold Space)', icon: ICONS.hand }],
      SHAPE_TOOLS,
      [
        { type: 'connector', tip: 'Connector  (C)', icon: ICONS.connector },
        { type: 'text', tip: 'Text  (X)', icon: ICONS.text },
        { type: 'pen', tip: 'Freehand  (P)', icon: ICONS.pen },
      ],
    ];
    toolsEl.innerHTML = groups.map((g, i) =>
      (i ? '<div class="group-label">' + (i === 1 ? 'Shapes' : 'Draw') + '</div>' : '') +
      g.map((t) => `<button class="tool" data-tool="${t.type}" data-tip="${t.tip}"
          aria-pressed="false" aria-label="${t.tip}"><svg viewBox="0 0 24 24">${t.icon}</svg></button>`).join('')
    ).join('');
    toolsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tool');
      if (btn) setTool(btn.dataset.tool);
    });
  }

  function setTool(tool) {
    ui.tool = tool;
    for (const b of toolsEl.querySelectorAll('.tool')) {
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    }
    canvas.style.cursor = tool === 'select' ? 'default' : tool === 'hand' ? 'grab' : 'crosshair';
    if (tool === 'connector') hint('Drag from a shape edge to another shape to connect them');
    if (tool === 'text') hint('Click anywhere to place a text label');
    draw();
  }

  /* ------------------------------------------------------------------ *
   * Inspector
   * ------------------------------------------------------------------ */

  function renderInspector() {
    const sel = selected();
    const shapes = sel.filter(isShape);
    const conns = sel.filter(isConn);
    const inks = sel.filter((i) => i.kind === 'ink');

    if (!sel.length) return renderDocPanel();

    const parts = [`<h2>${sel.length === 1 ? label(sel[0]) : sel.length + ' items selected'}</h2>`];

    if (shapes.length) {
      parts.push(field('Fill', swatches(FILLS, shapes[0].fill, 'fill')));
    }
    if (shapes.length || conns.length || inks.length) {
      parts.push(field(shapes.length ? 'Border & lines' : 'Line', swatches(STROKES, (shapes[0] || conns[0] || inks[0]).stroke, 'stroke')));
      parts.push(field('Thickness', `
        <div class="row">
          <input type="range" id="p-width" min="1" max="10" step="0.5"
                 value="${(shapes[0] || conns[0] || inks[0]).strokeWidth}">
          <output id="p-width-out">${(shapes[0] || conns[0] || inks[0]).strokeWidth}</output>
        </div>`));
    }
    if (shapes.length || conns.length) {
      parts.push(field('Dashed', seg([
        { v: 'solid', label: 'Solid' }, { v: 'dash', label: 'Dashed' },
      ], (shapes[0] || conns[0]).dash ? 'dash' : 'solid', 'dash')));
    }
    if (shapes.length) {
      parts.push(field('Text size', `
        <div class="row">
          <input type="range" id="p-font" min="9" max="42" step="1" value="${shapes[0].fontSize || 14}">
          <output id="p-font-out">${shapes[0].fontSize || 14}</output>
        </div>`));
    }
    if (conns.length) {
      parts.push(field('Routing', seg([
        { v: 'elbow', label: 'Elbow' }, { v: 'straight', label: 'Straight' }, { v: 'curved', label: 'Curved' },
      ], conns[0].route, 'route')));
      parts.push(field('Arrows', seg([
        { v: 'end', label: '→' }, { v: 'both', label: '↔' }, { v: 'start', label: '←' }, { v: 'none', label: '—' },
      ], arrowMode(conns[0]), 'arrows')));
      parts.push(field('Motion', seg([
        { v: 'flow', label: 'Flowing' }, { v: 'static', label: 'Static' },
      ], conns[0].flow ? 'flow' : 'static', 'flow')));
    }

    parts.push(`<div class="field"><div class="stack">
      <button data-cmd="front">Bring to front</button>
      <button data-cmd="back">Send to back</button>
      <button data-cmd="duplicate">Duplicate <span style="margin-left:auto;color:var(--muted);font-size:11px">Ctrl+D</span></button>
      <button data-cmd="delete" class="danger">Delete <span style="margin-left:auto;font-size:11px">Del</span></button>
    </div></div>`);

    inspectorEl.innerHTML = parts.join('');
    bindInspector();
  }

  const label = (it) =>
    isConn(it) ? 'Connector' : it.kind === 'ink' ? 'Freehand' : (SHAPE_LABELS[it.type] || 'Shape');

  const arrowMode = (c) =>
    c.arrowStart && c.arrowEnd ? 'both' : c.arrowStart ? 'start' : c.arrowEnd ? 'end' : 'none';

  function renderDocPanel() {
    const shapes = doc.items.filter(isShape).length;
    const conns = doc.items.filter(isConn).length;
    inspectorEl.innerHTML = `
      <h2>Diagram</h2>
      <div class="field">
        <label>Canvas</label>
        <div class="stack">
          <button data-toggle="grid" aria-pressed="${doc.grid}">${doc.grid ? '✓' : '○'} Show grid</button>
          <button data-toggle="snap" aria-pressed="${doc.snap}">${doc.snap ? '✓' : '○'} Snap to grid</button>
        </div>
      </div>
      <div class="field">
        <label>Export background</label>
        ${seg([{ v: 'white', label: 'White' }, { v: 'transparent', label: 'None' }], doc.exportBg, 'exportbg')}
      </div>
      <div class="field">
        <label>Default style</label>
        ${swatches(FILLS, ui.style.fill, 'fill')}
        <div style="height:6px"></div>
        ${swatches(STROKES, ui.style.stroke, 'stroke')}
      </div>
      <div class="field">
        <label>Animation</label>
        <div class="stack">
          <button data-cmd="play">${anim.playing ? '■ Stop walkthrough' : '▶ Play walkthrough'}</button>
          <button data-cmd="flow">${hasFlow() ? 'Stop connectors flowing' : 'Make connectors flow'}</button>
        </div>
        <div class="row" style="margin-top:7px">
          <input type="range" id="p-speed" min="0.5" max="2.5" step="0.25" value="${doc.speed}"
                 aria-label="Animation speed">
          <output id="p-speed-out">${doc.speed}&times;</output>
        </div>
      </div>
      <div class="field">
        <label>Contents</label>
        <p class="empty-note">${shapes} shape${shapes === 1 ? '' : 's'}, ${conns} connector${conns === 1 ? '' : 's'}.</p>
      </div>
      <div class="field">
        <label>Shortcuts</label>
        <p class="empty-note">
          <span><kbd>V</kbd> select</span> &middot; <span><kbd>C</kbd> connector</span> &middot; <span><kbd>X</kbd> text</span><br>
          <span><kbd>R</kbd> process</span> &middot; <span><kbd>D</kbd> decision</span><br>
          <span><kbd>T</kbd> start/end</span> &middot; <span><kbd>N</kbd> note</span><br>
          Double-click a shape to label it.<br>
          Hold <span><kbd>Space</kbd> to pan</span>, <span><kbd>Ctrl</kbd>+scroll</span> to zoom.
        </p>
      </div>
      <div class="field"><div class="stack">
        <button data-cmd="clear" class="danger">Clear canvas</button>
      </div></div>`;
    bindInspector();
  }

  const field = (labelText, html) => `<div class="field"><label>${labelText}</label>${html}</div>`;

  const swatches = (colors, active, kind) => `<div class="swatches" data-swatch="${kind}">` +
    colors.map((c) => `<button class="swatch${c === 'none' ? ' none' : ''}" data-color="${c}"
      aria-pressed="${c === active}" aria-label="${c}"
      ${c === 'none' ? '' : `style="background:${c}"`}></button>`).join('') + '</div>';

  const seg = (opts, active, kind) => `<div class="seg" data-seg="${kind}">` +
    opts.map((o) => `<button data-value="${o.v}" aria-pressed="${o.v === active}">${o.label}</button>`).join('') + '</div>';

  function bindInspector() {
    inspectorEl.querySelectorAll('[data-swatch]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('.swatch');
        if (!b) return;
        const kind = el.dataset.swatch;
        const color = b.dataset.color;
        applyToSelection((it) => {
          if (kind === 'fill') { if (isShape(it)) it.fill = color; }
          else if (color !== 'none' || isShape(it)) it.stroke = color;
        }, kind, color);
      });
    });

    inspectorEl.querySelectorAll('[data-seg]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const kind = el.dataset.seg, v = b.dataset.value;
        if (kind === 'exportbg') { doc.exportBg = v; persist(); renderInspector(); return; }
        if (kind === 'dash') return applyToSelection((it) => { it.dash = v === 'dash'; }, 'dash', v === 'dash');
        if (kind === 'flow') {
          ui.connStyle.flow = v === 'flow';
          return applyToSelection((it) => { if (isConn(it)) it.flow = ui.connStyle.flow; });
        }
        if (kind === 'route') {
          ui.connStyle.route = v;
          return applyToSelection((it) => { if (isConn(it)) it.route = v; });
        }
        if (kind === 'arrows') {
          ui.connStyle.arrowStart = v === 'both' || v === 'start';
          ui.connStyle.arrowEnd = v === 'both' || v === 'end';
          return applyToSelection((it) => {
            if (isConn(it)) { it.arrowStart = ui.connStyle.arrowStart; it.arrowEnd = ui.connStyle.arrowEnd; }
          });
        }
      });
    });

    const width = inspectorEl.querySelector('#p-width');
    if (width) {
      const out = inspectorEl.querySelector('#p-width-out');
      width.addEventListener('input', () => { out.value = width.value; liveStyle('strokeWidth', +width.value); });
      width.addEventListener('change', () => commitLive());
    }

    const font = inspectorEl.querySelector('#p-font');
    if (font) {
      const out = inspectorEl.querySelector('#p-font-out');
      font.addEventListener('input', () => { out.value = font.value; liveStyle('fontSize', +font.value); });
      font.addEventListener('change', () => commitLive());
    }

    const speed = inspectorEl.querySelector('#p-speed');
    if (speed) {
      const out = inspectorEl.querySelector('#p-speed-out');
      speed.addEventListener('input', () => {
        doc.speed = +speed.value;
        out.innerHTML = doc.speed + '&times;';
        if (anim.playing) startPlayback();            // rebuild the plan at the new pace
        persist();
      });
    }

    inspectorEl.querySelectorAll('[data-toggle]').forEach((b) => {
      b.addEventListener('click', () => {
        const k = b.dataset.toggle;
        doc[k] = !doc[k];
        persist();
        renderInspector();
        draw();
      });
    });

    inspectorEl.querySelectorAll('[data-cmd]').forEach((b) => {
      b.addEventListener('click', () => {
        switch (b.dataset.cmd) {
          case 'play':
            togglePlayback();
            return renderInspector();
          case 'flow': {
            const on = !hasFlow();
            const conns = doc.items.filter(isConn);
            if (!conns.length) return toast('Connect a couple of shapes first.');
            const before = snapshot();
            conns.forEach((c) => { c.flow = on; });
            ui.connStyle.flow = on;
            history.past.push(before);
            history.future.length = 0;
            persist();
            refreshUndo();
            renderInspector();
            draw();
            return;
          }
          case 'front': return arrange('front');
          case 'back': return arrange('back');
          case 'duplicate': return duplicateSelection();
          case 'delete': return deleteSelection();
          case 'clear':
            if (!doc.items.length) return;
            if (!confirm('Remove everything from this diagram?')) return;
            { const before = snapshot();
              doc.items = [];
              ui.selection.clear();
              history.past.push(before);
              history.future.length = 0;
              persist(); refreshUndo(); renderInspector(); draw(); }
            return;
        }
      });
    });
  }

  let liveBefore = null;
  function liveStyle(key, value) {
    if (!liveBefore) liveBefore = snapshot();
    ui.style[key] = value;
    for (const it of selected()) {
      if (key === 'fontSize' && !isShape(it)) continue;
      it[key] = value;
      if (key === 'fontSize' && it.type === 'text') fitTextBox(it);
    }
    draw();
  }

  function commitLive() {
    if (!liveBefore) return;
    history.past.push(liveBefore);
    liveBefore = null;
    history.future.length = 0;
    persist();
    refreshUndo();
  }

  /* ------------------------------------------------------------------ *
   * Animation
   * ------------------------------------------------------------------ */

  const hasFlow = () => doc.items.some((i) => isConn(i) && i.flow);
  const needsClock = () => anim.playing || hasFlow();

  function tick(now) {
    anim.raf = null;
    anim.now = now;
    if (anim.playing && anim.plan && now - anim.t0 >= anim.plan.total) anim.t0 = now;
    draw();
    if (needsClock()) anim.raf = requestAnimationFrame(tick);
  }

  /** Start the clock if anything on screen moves, stop it when nothing does. */
  function syncClock() {
    if (needsClock()) {
      if (anim.raf == null) anim.raf = requestAnimationFrame(tick);
    } else if (anim.raf != null) {
      cancelAnimationFrame(anim.raf);
      anim.raf = null;
      anim.now = 0;
    }
  }

  /** Order the diagram into a walkthrough: follow connectors out of each
   *  start shape, visiting every shape and every link exactly once. */
  function buildPlan() {
    const shapes = doc.items.filter((i) => isShape(i) && i.type !== 'text');
    const links = doc.items.filter((i) => isConn(i) && i.from.id && i.to.id);
    if (!shapes.length) return null;

    const targets = new Set(links.map((c) => c.to.id));
    const roots = shapes.filter((s) => !targets.has(s.id));
    const steps = [];
    const seenShape = new Set(), seenLink = new Set();

    const walk = (s) => {
      if (!seenShape.has(s.id)) {
        seenShape.add(s.id);
        steps.push({ kind: 'shape', id: s.id, dur: STEP_SHAPE_MS });
      }
      for (const c of links) {
        if (c.from.id !== s.id || seenLink.has(c.id)) continue;
        seenLink.add(c.id);
        steps.push({ kind: 'conn', id: c.id, dur: STEP_CONN_MS });
        const next = byId(c.to.id);
        if (!next) continue;
        if (seenShape.has(next.id)) steps.push({ kind: 'shape', id: next.id, dur: STEP_SHAPE_MS });
        else walk(next);
      }
    };

    (roots.length ? roots : [shapes[0]]).forEach(walk);
    for (const s of shapes) {
      if (seenShape.has(s.id)) continue;      // islands with no inbound link
      seenShape.add(s.id);
      walk(s);
    }
    if (!steps.length) return null;

    let t = 0;
    for (const st of steps) {
      st.dur = st.dur / doc.speed;
      st.start = t;
      t += st.dur;
    }
    return { steps, total: t + END_PAUSE_MS / doc.speed };
  }

  function startPlayback() {
    const plan = buildPlan();
    if (!plan) return toast('Add a shape or two first.');
    anim.plan = plan;
    anim.playing = true;
    anim.t0 = performance.now();
    anim.now = anim.t0;
    updatePlayButton();
    syncClock();
  }

  function stopPlayback() {
    anim.playing = false;
    anim.plan = null;
    updatePlayButton();
    syncClock();
    draw();
  }

  const togglePlayback = () => (anim.playing ? stopPlayback() : startPlayback());

  function updatePlayButton() {
    const b = $('#btn-play');
    if (!b) return;
    b.setAttribute('aria-pressed', String(anim.playing));
    b.querySelector('.label').textContent = anim.playing ? 'Stop' : 'Play';
    b.querySelector('svg path').setAttribute('d',
      anim.playing ? 'M7 6h3.5v12H7zM13.5 6H17v12h-3.5z' : 'M8 5.5v13l11-6.5z');
    b.title = anim.playing ? 'Stop the walkthrough (A)' : 'Play the diagram through (A)';
  }

  /* point and partial polyline at a fraction along a connector ---------- */

  function pointAlong(pts, t) {
    const total = polyLength(pts) * clamp(t, 0, 1);
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = dist(pts[i - 1], pts[i]);
      if (acc + seg >= total) return lerp(pts[i - 1], pts[i], seg ? (total - acc) / seg : 0);
      acc += seg;
    }
    return pts[pts.length - 1];
  }

  function sliceAlong(pts, t) {
    const total = polyLength(pts) * clamp(t, 0, 1);
    const out = [pts[0]];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = dist(pts[i - 1], pts[i]);
      if (acc + seg >= total) {
        out.push(lerp(pts[i - 1], pts[i], seg ? (total - acc) / seg : 0));
        break;
      }
      out.push(pts[i]);
      acc += seg;
    }
    return out;
  }

  const fade = (p) => (p < 0.15 ? p / 0.15 : p > 0.85 ? (1 - p) / 0.15 : 1);

  /** Draw the walkthrough highlight for a moment in time, in world space. */
  function drawPlayback(g, elapsed, plan) {
    const el = ((elapsed % plan.total) + plan.total) % plan.total;
    for (const st of plan.steps) {
      if (el < st.start || el > st.start + st.dur) continue;
      const it = byId(st.id);
      if (!it) continue;
      const p = clamp((el - st.start) / st.dur, 0, 1);

      g.save();
      g.globalAlpha = fade(p);
      g.strokeStyle = ACCENT;
      g.fillStyle = ACCENT;
      g.lineJoin = 'round';
      g.lineCap = 'round';

      if (st.kind === 'shape') {
        g.lineWidth = (it.strokeWidth || 2) + 2.5;
        g.stroke(new Path2D(shapePath(it).d));
      } else {
        const pts = connectorPoints(it);
        const trail = sliceAlong(pts, p);
        g.lineWidth = (it.strokeWidth || 2) + 1.5;
        if (trail.length > 1) {
          g.beginPath();
          trail.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
          g.stroke();
        }
        const head = pointAlong(pts, p);
        g.beginPath();
        g.arc(head.x, head.y, 4 + (it.strokeWidth || 2), 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }
  }

  /** Render the whole diagram into any context — used by canvas, PNG, video. */
  function renderScene(g, b, elapsed, plan) {
    g.save();
    if (doc.exportBg === 'white') {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, b.w, b.h);
    } else {
      g.clearRect(0, 0, b.w, b.h);
    }
    g.translate(-b.x, -b.y);
    for (const it of doc.items) drawItem(g, it, { clock: elapsed });
    if (plan) drawPlayback(g, elapsed, plan);
    g.restore();
  }

  /* ------------------------------------------------------------------ *
   * Export
   * ------------------------------------------------------------------ */

  const safeName = () =>
    (doc.name || 'diagram').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').slice(0, 80) || 'diagram';

  function contentBounds(pad = 32) {
    const b = groupBounds(doc.items);
    if (!b) return null;
    return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
  }

  function download(fmt) {
    if (!doc.items.length && fmt !== 'json') return toast('Nothing to export yet — draw something first.');
    if (fmt === 'json') return saveBlob(
      new Blob([JSON.stringify({ format: 'draw.v1', name: doc.name, items: doc.items }, null, 2)],
        { type: 'application/json' }),
      safeName() + '.json');
    if (fmt === 'svg') return saveBlob(new Blob([buildSVG(false)], { type: 'image/svg+xml' }), safeName() + '.svg');
    if (fmt === 'svga') return saveBlob(new Blob([buildSVG(true)], { type: 'image/svg+xml' }),
      safeName() + '-animated.svg');
    if (fmt === 'webm') return exportWebM();
    exportPNG();
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('Saved ' + filename);
  }

  function exportPNG() {
    const b = contentBounds();
    const scale = 2;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.w * scale));
    c.height = Math.max(1, Math.round(b.h * scale));
    const g = c.getContext('2d');
    if (doc.exportBg === 'white') {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, c.width, c.height);
    }
    g.scale(scale, scale);
    renderScene(g, b, 0, null);
    c.toBlob((blob) => saveBlob(blob, safeName() + '.png'), 'image/png');
  }

  /** Record one loop of the walkthrough straight off a canvas. */
  function exportWebM() {
    if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
      return toast('This browser cannot record video — try the animated SVG.');
    }
    const plan = buildPlan();
    if (!plan) return toast('Add a shape or two first.');

    const b = contentBounds();
    const scale = clamp(Math.min(1600 / b.w, 1200 / b.h), 1, 2);
    const c = document.createElement('canvas');
    c.width = Math.round(b.w * scale / 2) * 2;      // even dimensions encode cleanly
    c.height = Math.round(b.h * scale / 2) * 2;
    const g = c.getContext('2d');
    g.scale(c.width / b.w, c.height / b.h);

    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      .find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) return toast('This browser cannot record video — try the animated SVG.');

    const rec = new MediaRecorder(c.captureStream(30), { mimeType: mime, videoBitsPerSecond: 6e6 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => saveBlob(new Blob(chunks, { type: mime }), safeName() + '.webm');

    toast('Recording the walkthrough…');
    renderScene(g, b, 0, plan);
    rec.start();
    const t0 = performance.now();
    const frame = (now) => {
      const elapsed = now - t0;
      renderScene(g, b, Math.min(elapsed, plan.total - 1), plan);
      if (elapsed < plan.total) requestAnimationFrame(frame);
      else rec.stop();
    };
    requestAnimationFrame(frame);
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  /** keyTimes must be non-decreasing and span 0..1 exactly. */
  function keyTimes(values) {
    let prev = 0;
    const out = values.map((v) => {
      const t = Math.max(prev, Math.min(1, Math.max(0, v)));
      prev = t;
      return Math.round(t * 10000) / 10000;
    });
    out[0] = 0;
    out[out.length - 1] = 1;
    return out.join(';');
  }

  /** SMIL layer that replays the walkthrough inside the exported file. */
  function svgWalkthrough(plan) {
    const T = plan.total / 1000;
    const dur = `${round1(T)}s`;
    const parts = [`<g fill="none" stroke="${ACCENT}">`];

    for (const st of plan.steps) {
      const it = byId(st.id);
      if (!it) continue;
      const a = st.start / plan.total;
      const z = (st.start + st.dur) / plan.total;
      const inT = a + 0.1 * (z - a), outT = z - 0.1 * (z - a);
      const opacity = `<animate attributeName="opacity" values="0;0;1;1;0;0" ` +
        `keyTimes="${keyTimes([0, a, inT, outT, z, 1])}" dur="${dur}" repeatCount="indefinite"/>`;

      if (st.kind === 'shape') {
        parts.push(`<path d="${shapePath(it).d}" stroke-width="${(it.strokeWidth || 2) + 2.5}" ` +
          `stroke-linejoin="round" opacity="0">${opacity}</path>`);
      } else {
        const pts = connectorPoints(it);
        parts.push(`<circle r="${4 + (it.strokeWidth || 2)}" fill="${ACCENT}" stroke="none" opacity="0">` +
          opacity +
          `<animateMotion path="${connectorD(it, pts)}" dur="${dur}" repeatCount="indefinite" ` +
          `calcMode="linear" keyPoints="0;0;1;1" keyTimes="${keyTimes([0, a, z, 1])}"/></circle>`);
      }
    }
    return parts.join('\n') + '\n</g>';
  }

  function buildSVG(animated) {
    const b = contentBounds();
    const body = [];

    if (doc.exportBg === 'white') {
      body.push(`<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="#ffffff"/>`);
    }

    for (const it of doc.items) {
      if (isShape(it)) {
        if (it.type !== 'text') {
          const { d, overlay } = shapePath(it);
          const stroke = it.stroke === 'none' ? 'none' : it.stroke;
          const dash = it.dash ? ` stroke-dasharray="7 5"` : '';
          body.push(`<path d="${d}" fill="${it.fill === 'none' ? 'none' : it.fill}" stroke="${stroke}" stroke-width="${it.strokeWidth}" stroke-linejoin="round"${dash}/>`);
          for (const o of overlay) {
            body.push(`<path d="${o}" fill="none" stroke="${stroke}" stroke-width="${it.strokeWidth}"${dash}/>`);
          }
        }
        const t = textLayout(it);
        if (t) {
          const tspans = t.lines.map((line, i) =>
            `<tspan x="${n(t.cx)}" y="${n(t.top + i * t.lh)}">${esc(line)}</tspan>`).join('');
          body.push(`<text font-family="${esc(FONT_STACK)}" font-size="${t.fs}" fill="${it.textColor || '#1d2129'}" text-anchor="middle" dominant-baseline="central">${tspans}</text>`);
        }
      } else if (isConn(it)) {
        const pts = connectorPoints(it);
        const color = it.stroke === 'none' ? '#1d2129' : it.stroke;
        const flowing = animated && it.flow;
        const dash = flowing ? ` stroke-dasharray="8 6"` : it.dash ? ` stroke-dasharray="7 5"` : '';
        const march = flowing
          ? `<animate attributeName="stroke-dashoffset" values="14;0" dur="${round1(1 / doc.speed)}s" repeatCount="indefinite"/>`
          : '';
        body.push(`<path d="${connectorD(it, pts)}" fill="none" stroke="${color}" stroke-width="${it.strokeWidth}" stroke-linejoin="round" stroke-linecap="round"${dash}>${march}</path>`);
        const size = 5 + it.strokeWidth * 2;
        if (it.arrowEnd) body.push(`<path d="${arrowD(pts[pts.length - 1], pts[pts.length - 2], size)}" fill="${color}"/>`);
        if (it.arrowStart) body.push(`<path d="${arrowD(pts[0], pts[1], size)}" fill="${color}"/>`);
        if (it.text) {
          const m = midPoint(pts);
          const fs = it.fontSize || 12;
          const lines = String(it.text).split('\n');
          const tspans = lines.map((l, i) =>
            `<tspan x="${n(m.x)}" y="${n(m.y - ((lines.length - 1) * fs * 1.3) / 2 + i * fs * 1.3)}">${esc(l)}</tspan>`).join('');
          body.push(`<text font-family="${esc(FONT_STACK)}" font-size="${fs}" fill="#1d2129" text-anchor="middle" dominant-baseline="central" paint-order="stroke" stroke="${doc.exportBg === 'white' ? '#ffffff' : '#fafbfc'}" stroke-width="4">${tspans}</text>`);
        }
      } else if (it.kind === 'ink' && it.points.length > 1) {
        body.push(`<path d="${inkD(it)}" fill="none" stroke="${it.stroke}" stroke-width="${it.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
    }

    if (animated) {
      const plan = buildPlan();
      if (plan) body.push(svgWalkthrough(plan));
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${n(b.w)}" height="${n(b.h)}" viewBox="${n(b.x)} ${n(b.y)} ${n(b.w)} ${n(b.h)}">
<title>${esc(doc.name)}</title>
${body.join('\n')}
</svg>`;
  }

  /* import ----------------------------------------------------------- */

  function importJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch { return toast('That file is not valid JSON.'); }
    if (!data || !Array.isArray(data.items)) return toast('That file is not a Draw diagram.');
    const before = snapshot();
    doc.name = data.name || 'Untitled diagram';
    doc.items = data.items;
    nameInput.value = doc.name;
    document.title = doc.name + ' — Draw';
    ui.selection.clear();
    history.past.push(before);
    history.future.length = 0;
    persist();
    refreshUndo();
    renderInspector();
    zoomFit();
    toast('Opened “' + doc.name + '”');
  }

  /* ------------------------------------------------------------------ *
   * Wiring
   * ------------------------------------------------------------------ */

  nameInput.addEventListener('input', () => {
    doc.name = nameInput.value;
    document.title = (doc.name || 'Untitled diagram') + ' — Draw';
    persist();
  });
  nameInput.addEventListener('change', commit);
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });

  $('#btn-play').addEventListener('click', () => { togglePlayback(); renderInspector(); });
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-redo').addEventListener('click', redo);

  const dlBtn = $('#btn-download');
  const dlMenu = $('#download-menu');
  dlBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = dlMenu.hidden;
    dlMenu.hidden = !open;
    dlBtn.setAttribute('aria-expanded', String(open));
  });
  dlMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]');
    if (!b) return;
    dlMenu.hidden = true;
    dlBtn.setAttribute('aria-expanded', 'false');
    download(b.dataset.fmt);
  });
  document.addEventListener('click', () => {
    if (!dlMenu.hidden) { dlMenu.hidden = true; dlBtn.setAttribute('aria-expanded', 'false'); }
  });

  const fileInput = $('#file-input');
  $('#btn-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const f = fileInput.files[0];
    if (!f) return;
    f.text().then(importJSON);
    fileInput.value = '';
  });

  wrap.addEventListener('dragover', (e) => e.preventDefault());
  wrap.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f && /\.json$/i.test(f.name)) f.text().then(importJSON);
  });

  $('#zoom-in').addEventListener('click', () => zoomCenter(1.2));
  $('#zoom-out').addEventListener('click', () => zoomCenter(1 / 1.2));
  $('#zoom-fit').addEventListener('click', zoomFit);
  $('#zoom-level').addEventListener('click', () => { view.scale = 1; updateZoomLabel(); draw(); });

  window.addEventListener('resize', resize);
  window.addEventListener('beforeunload', persist);

  /* ------------------------------------------------------------------ *
   * Boot
   * ------------------------------------------------------------------ */

  function loadSaved() {
    let raw = null;
    try { raw = localStorage.getItem('draw.doc'); } catch (_) { /* ignore */ }
    if (!raw) return false;
    try {
      const data = JSON.parse(raw);
      if (!Array.isArray(data.items)) return false;
      doc.name = data.name || doc.name;
      doc.items = data.items;
      if (typeof data.grid === 'boolean') doc.grid = data.grid;
      if (typeof data.snap === 'boolean') doc.snap = data.snap;
      if (data.exportBg) doc.exportBg = data.exportBg;
      if (data.speed) doc.speed = data.speed;
      return true;
    } catch { return false; }
  }

  function starterDiagram() {
    doc.name = 'Untitled diagram';
    const mk = (type, x, y, w, h, text) => {
      const s = makeShape(type, x, y, w, h);
      s.text = text;
      if (type === 'terminator') s.fill = '#eef2ff';
      if (type === 'decision') s.fill = '#fef9c3';
      doc.items.push(s);
      return s;
    };
    const start = mk('terminator', 240, 60, 140, 60, 'Start');
    const step = mk('process', 235, 180, 150, 70, 'Do the work');
    const check = mk('decision', 230, 310, 160, 100, 'Looks good?');
    const done = mk('terminator', 240, 470, 140, 60, 'Done');
    const fix = mk('process', 460, 330, 140, 70, 'Revise');

    const link = (a, b, text, aAnchor = 2, bAnchor = 0) => {
      const c = makeConnector({ id: a.id, anchor: aAnchor }, { id: b.id, anchor: bAnchor });
      c.text = text || '';
      doc.items.push(c);
    };
    link(start, step);
    link(step, check);
    link(check, done, 'yes');
    link(check, fix, 'no', 1, 3);
    const back = makeConnector({ id: fix.id, anchor: 0 }, { id: step.id, anchor: 1 });
    doc.items.push(back);
  }

  function init() {
    buildTools();
    setTool('select');
    if (!loadSaved()) starterDiagram();
    nameInput.value = doc.name;
    document.title = doc.name + ' — Draw';
    refreshUndo();
    updatePlayButton();
    renderInspector();
    updateZoomLabel();
    resize();
    zoomFit();
    hint('Double-click a shape to name it · drag from a shape edge to connect');
  }

  init();
})();
