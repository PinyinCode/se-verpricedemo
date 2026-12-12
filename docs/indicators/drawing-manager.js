/**
 * Display-only drawing tools for Lightweight Charts 4.x:
 * trend line, horizontal line and price/time zone (rectangle).
 * No signal generation, order logic, or trade execution.
 *
 * Drawings are stored as {time, price} anchors (so they survive zoom/scroll and
 * new bars), kept per `key` (e.g. "XAUUSD:M15") in localStorage.
 */
const STYLE_ID = "drawing-manager-style";
const DEFAULT_COLORS = { trend: "#facc15", hline: "#38bdf8", zone: "#a78bfa" };
const HIT_PX = 10;
const HANDLE_PX = 16;
const WIDTHS = [1, 2, 3, 4];
const DASHES = { solid: [], dashed: [8, 5], dotted: [2, 4] };
const DASH_KEYS = Object.keys(DASHES);

function hexToRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return `rgba(167,139,250,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export class DrawingManager {
  constructor({ chart, series, container, storagePrefix = "chartDrawings:v1:", onChange = null } = {}) {
    if (!chart || !series || !container) throw new Error("DrawingManager requires chart, series and container");
    this.chart = chart;
    this.series = series;
    this.container = container;
    this.storagePrefix = storagePrefix;
    this.onChange = onChange;

    this.key = "";
    this.drawings = [];
    this.mode = "off";            // off | trend | hline | zone | edit
    this.selectedId = null;
    this.draft = null;            // drawing being created
    this.drag = null;             // active edit drag
    this.color = null;            // null = default colour per tool
    this.width = 1;               // default thickness for new drawings
    this.dash = "solid";          // default line style for new drawings
    this.plotW = 0;
    this.plotH = 0;
    this._bars = [];
    this._barsAt = 0;
    this._sig = "";
    this._raf = 0;
    this._destroyed = false;

    this._buildDom();
    this._bind();
    this._loop();
  }

  /* ------------------------------------------------------------ public API */

  setKey(key) {
    key = String(key || "");
    if (!key || key === this.key) return;
    this.key = key;
    this.selectedId = null;
    this.draft = null;
    this.drag = null;
    this.drawings = this._load();
    this._sig = "";
    this._syncToolbar();
  }

  setMode(mode) {
    if (!["off", "trend", "hline", "zone", "edit"].includes(mode)) mode = "off";
    this.mode = mode;
    this.draft = null;
    this.drag = null;
    if (mode !== "edit" && mode !== "off") this.selectedId = null;
    this.capture.style.display = mode === "off" ? "none" : "block";
    this.capture.style.cursor = mode === "edit" ? "default" : "crosshair";
    this._layout();
    this._syncToolbar();
    this._sig = "";
  }

  list() { return this.drawings.map(d => structuredClone(d)); }

  removeSelected() {
    if (!this.selectedId) return false;
    this.drawings = this.drawings.filter(d => d.id !== this.selectedId);
    this.selectedId = null;
    this._save();
    this._sig = "";
    this._syncToolbar();
    return true;
  }

  clearAll() {
    this.drawings = [];
    this.selectedId = null;
    this._save();
    this._sig = "";
    this._syncToolbar();
  }

  setColor(color) {
    this.color = /^#[0-9a-f]{6}$/i.test(color || "") ? color.toLowerCase() : null;
    const d = this._selected();
    if (d && this.color) { d.color = this.color; this._save(); }
    this._sig = "";
  }

  cycleWidth() {
    const d = this._selected();
    const cur = d ? d.width || 1 : this.width;
    const next = WIDTHS[(Math.max(0, WIDTHS.indexOf(cur)) + 1) % WIDTHS.length];
    this.width = next;
    if (d) { d.width = next; this._save(); }
    this._sig = "";
    this._syncToolbar();
  }

  cycleDash() {
    const d = this._selected();
    const cur = d ? d.dash || "solid" : this.dash;
    const next = DASH_KEYS[(Math.max(0, DASH_KEYS.indexOf(cur)) + 1) % DASH_KEYS.length];
    this.dash = next;
    if (d) { d.dash = next; this._save(); }
    this._sig = "";
    this._syncToolbar();
  }

  toggleExtend() {
    const d = this._selected();
    if (!d || d.type !== "trend") return;
    d.extend = !d.extend;
    this._save();
    this._sig = "";
    this._syncToolbar();
  }

  destroy() {
    this._destroyed = true;
    cancelAnimationFrame(this._raf);
    this._ro?.disconnect();
    document.removeEventListener("keydown", this._onKey);
    this.canvas.remove();
    this.capture.remove();
    this.toolbar?.remove();
    this.topButton?.remove();
  }

  /* ------------------------------------------------------------------- DOM */

  _buildDom() {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
.dm-canvas{position:absolute;left:0;top:0;pointer-events:none;z-index:6}
.dm-capture{position:absolute;left:0;top:0;z-index:7;display:none;touch-action:none;-webkit-user-select:none;user-select:none}
.dm-top-btn{display:inline-flex;align-items:center;justify-content:center;flex:0 0 34px;width:34px;height:34px;padding:0;border:1px solid #40536d;background:#17263a;color:#dce8f7;border-radius:7px;cursor:pointer}
.dm-top-btn svg,.dm-toolbar svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.dm-top-btn.active{border-color:#22c58b;color:#22c58b;background:rgba(34,197,139,.1)}
.dm-toolbar{position:fixed;z-index:2147483002;display:none;align-items:center;gap:4px;padding:4px;border:1px solid #34445c;border-radius:10px;background:rgba(12,23,39,.97);box-shadow:0 10px 28px rgba(0,0,0,.5);max-width:calc(100vw - 16px);flex-wrap:wrap}
.dm-toolbar.open{display:flex}
.dm-toolbar button{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border:1px solid transparent;border-radius:8px;background:transparent;color:#dce8f7;line-height:1;cursor:pointer}
.dm-toolbar button:hover{background:#17263a}
.dm-toolbar button.active{background:rgba(34,197,139,.14);border-color:#22c58b;color:#22c58b}
.dm-toolbar button[disabled]{opacity:.35;pointer-events:none}
.dm-toolbar input[type=color]{width:32px;height:32px;padding:0;border:1px solid #3a516d;border-radius:8px;background:transparent;cursor:pointer}
`;
      document.head.appendChild(style);
    }
    this.canvas = document.createElement("canvas");
    this.canvas.className = "dm-canvas";
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d");

    this.capture = document.createElement("div");
    this.capture.className = "dm-capture";
    this.container.appendChild(this.capture);
    this._layout();
  }

  /**
   * Ready-made UI. `after` = an existing toolbar button (e.g. the ƒx indicator button):
   * a pencil button is inserted right after it and opens a small tool popover below it.
   */
  mountToolbar({ after = null, parent = document.body } = {}) {
    const svg = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "drawingToolsButton";
    btn.className = "dm-top-btn";
    btn.title = "Công cụ vẽ";
    btn.setAttribute("aria-label", "Công cụ vẽ");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = svg('<path d="M4 20 20 4"/><circle cx="4" cy="20" r="2"/><circle cx="20" cy="4" r="2"/>');
    if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
    else this.container.appendChild(btn);
    this.topButton = btn;

    const tb = document.createElement("div");
    tb.className = "dm-toolbar";
    tb.innerHTML = `
      <button type="button" data-mode="trend" title="Đường xu hướng" aria-label="Đường xu hướng">${svg('<path d="M4 18 20 6"/><circle cx="4" cy="18" r="1.6"/><circle cx="20" cy="6" r="1.6"/>')}</button>
      <button type="button" data-mode="hline" title="Đường ngang" aria-label="Đường ngang">${svg('<path d="M3 12h18"/>')}</button>
      <button type="button" data-mode="zone" title="Vùng" aria-label="Vùng">${svg('<rect x="4" y="6" width="16" height="12" rx="1.5"/>')}</button>
      <button type="button" data-mode="edit" title="Chọn / sửa" aria-label="Chọn / sửa">${svg('<path d="M5 3l14 8-6 2-2 6z"/>')}</button>
      <button type="button" data-act="extend" title="Kéo dài đường xu hướng sang phải" aria-label="Kéo dài">${svg('<path d="M4 18 14 8"/><path d="M14 8h6" stroke-dasharray="2 2.5"/>')}</button>
      <button type="button" data-act="width" title="Độ dày nét" aria-label="Độ dày nét"></button>
      <button type="button" data-act="dash" title="Kiểu nét (liền / đứt / chấm)" aria-label="Kiểu nét"></button>
      <input type="color" data-act="color" value="#facc15" title="Màu nét vẽ" aria-label="Màu nét vẽ">
      <button type="button" data-act="delete" title="Xoá nét đang chọn (giữ để xoá tất cả)" aria-label="Xoá">${svg('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>')}</button>`;
    parent.appendChild(tb);
    this.toolbar = tb;

    const place = () => {
      const r = btn.getBoundingClientRect();
      tb.style.top = Math.round(r.bottom + 6) + "px";
      const w = tb.offsetWidth || 280;
      tb.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, Math.round(r.left))) + "px";
    };
    const setOpen = open => {
      tb.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) place(); else this.setMode("off");
      this._syncToolbar();
    };
    btn.addEventListener("click", e => { e.stopPropagation(); setOpen(!tb.classList.contains("open")); });
    window.addEventListener("resize", () => { if (tb.classList.contains("open")) place(); });

    let holdTimer = 0, held = false;
    const del = tb.querySelector('[data-act="delete"]');
    del.addEventListener("pointerdown", () => {
      held = false;
      holdTimer = setTimeout(() => {
        held = true;
        if (this.drawings.length && confirm("Xoá tất cả nét vẽ của biểu đồ này?")) this.clearAll();
      }, 700);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(t => del.addEventListener(t, () => clearTimeout(holdTimer)));

    tb.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.mode) { this.setMode(this.mode === b.dataset.mode ? "off" : b.dataset.mode); return; }
      if (b.dataset.act === "extend") this.toggleExtend();
      else if (b.dataset.act === "width") this.cycleWidth();
      else if (b.dataset.act === "dash") this.cycleDash();
      else if (b.dataset.act === "delete" && !held) this.removeSelected();
    });
    tb.querySelector('[data-act="color"]').addEventListener("input", e => this.setColor(e.target.value));
    this._syncToolbar();
    return btn;
  }

  _syncToolbar() {
    const tb = this.toolbar;
    if (!tb) return;
    tb.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("active", b.dataset.mode === this.mode));
    this.topButton?.classList.toggle("active", tb.classList.contains("open") || this.mode !== "off");
    const sel = this._selected();
    tb.querySelector('[data-act="delete"]').disabled = !sel && this.drawings.length === 0 ? true : false;
    const ext = tb.querySelector('[data-act="extend"]');
    ext.disabled = !(sel && sel.type === "trend");
    ext.classList.toggle("active", !!(sel && sel.extend));
    const w = sel ? sel.width || 1 : this.width, ds = sel ? sel.dash || "solid" : this.dash;
    const line = (sw, dash) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18" stroke-width="${sw}" stroke-dasharray="${dash}" stroke-linecap="${dash ? "butt" : "round"}"/></svg>`;
    const wb = tb.querySelector('[data-act="width"]'), db = tb.querySelector('[data-act="dash"]');
    wb.innerHTML = line(w * 1.4, "");
    wb.title = "Độ dày nét: " + w + " (bấm để đổi)";
    db.innerHTML = line(2.2, ds === "dashed" ? "5 3" : ds === "dotted" ? "1.5 3.5" : "");
    db.title = "Kiểu nét: " + ({ solid: "liền", dashed: "đứt", dotted: "chấm" }[ds]) + " (bấm để đổi)";
    const colorInput = tb.querySelector('[data-act="color"]');
    if (sel) colorInput.value = sel.color;
  }

  /* ------------------------------------------------------------- geometry */

  _layout() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    let psW = 0, tsH = 0;
    try { psW = Math.round(this.chart.priceScale("right").width()) || 0; } catch (_) {}
    try { tsH = Math.round(this.chart.timeScale().height()) || 0; } catch (_) {}
    this.plotW = Math.max(0, w - psW);
    this.plotH = Math.max(0, h - tsH);
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.round(this.plotW * dpr), ch = Math.round(this.plotH * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw; this.canvas.height = ch;
    }
    this.canvas.style.width = this.plotW + "px";
    this.canvas.style.height = this.plotH + "px";
    this.capture.style.width = this.plotW + "px";
    this.capture.style.height = this.plotH + "px";
  }

  _getBars() {
    const now = performance.now();
    if (now - this._barsAt > 250) {
      try { this._bars = this.series.data() || []; } catch (_) { this._bars = []; }
      this._barsAt = now;
    }
    return this._bars;
  }

  _interval(bars) {
    const n = bars.length;
    const v = n >= 2 ? Number(bars[n - 1].time) - Number(bars[n - 2].time) : 0;
    return v > 0 ? v : 60;
  }

  _timeToLogical(t) {
    const bars = this._getBars(), n = bars.length;
    if (!n) return null;
    const first = Number(bars[0].time), last = Number(bars[n - 1].time), iv = this._interval(bars);
    if (t <= first) return (t - first) / iv;
    if (t >= last) return n - 1 + (t - last) / iv;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (Number(bars[mid].time) <= t) lo = mid; else hi = mid;
    }
    const t0 = Number(bars[lo].time), t1 = Number(bars[hi].time);
    return lo + (t1 > t0 ? (t - t0) / (t1 - t0) : 0);
  }

  _logicalToTime(l) {
    const bars = this._getBars(), n = bars.length;
    if (!n) return null;
    const first = Number(bars[0].time), last = Number(bars[n - 1].time), iv = this._interval(bars);
    if (l <= 0) return Math.round(first + l * iv);
    if (l >= n - 1) return Math.round(last + (l - (n - 1)) * iv);
    const i = Math.floor(l), f = l - i;
    return Math.round(Number(bars[i].time) + f * (Number(bars[i + 1].time) - Number(bars[i].time)));
  }

  _toPx(pt) {
    const l = this._timeToLogical(pt.time);
    if (l === null) return null;
    const x = this.chart.timeScale().logicalToCoordinate(l);
    const y = this.series.priceToCoordinate(pt.price);
    if (x === null || y === null || x === undefined || y === undefined) return null;
    return { x, y };
  }

  _fromPx(x, y) {
    const l = this.chart.timeScale().coordinateToLogical(x);
    const price = this.series.coordinateToPrice(y);
    if (l === null || price === null || l === undefined || price === undefined) return null;
    const time = this._logicalToTime(l);
    return time === null ? null : { time, price };
  }

  _eventPx(e) {
    const r = this.capture.getBoundingClientRect();
    return { x: Math.max(0, Math.min(this.plotW, e.clientX - r.left)), y: Math.max(0, Math.min(this.plotH, e.clientY - r.top)) };
  }

  _selected() { return this.drawings.find(d => d.id === this.selectedId) || null; }

  /* --------------------------------------------------------------- render */

  _loop() {
    if (this._destroyed) return;
    this._raf = requestAnimationFrame(() => {
      try { this._tick(); } catch (_) {}
      this._loop();
    });
  }

  _tick() {
    this._layout();
    const ts = this.chart.timeScale();
    let range = null;
    try { range = ts.getVisibleLogicalRange(); } catch (_) {}
    const y0 = this.series.priceToCoordinate(0), y1 = this.series.priceToCoordinate(1000);
    const bars = this._getBars();
    const sig = [range && range.from.toFixed(3), range && range.to.toFixed(3), y0, y1, this.plotW, this.plotH,
      bars.length, bars.length && bars[bars.length - 1].time, this.drawings.length, this.selectedId,
      this.draft && JSON.stringify(this.draft.p2)].join("|");
    if (sig === this._sig) return;
    this._sig = sig;
    this._render();
  }

  _render() {
    const ctx = this.ctx, dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.plotW, this.plotH);
    if (!this._getBars().length) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, this.plotW, this.plotH); ctx.clip();
    for (const d of this.drawings) this._drawOne(ctx, d, d.id === this.selectedId);
    if (this.draft) this._drawOne(ctx, this.draft, false, true);
    ctx.restore();
  }

  _formatPrice(p) {
    try { return this.series.priceFormatter().format(p); } catch (_) { return Number(p).toFixed(5); }
  }

  _drawOne(ctx, d, selected, preview = false) {
    const a = this._toPx(d.p1);
    if (!a) return;
    const color = d.color || DEFAULT_COLORS[d.type];
    const pattern = preview ? [5, 4] : (DASHES[d.dash] || []);
    ctx.lineWidth = (d.width || 1) + (selected ? 0.8 : 0);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.setLineDash(pattern);

    if (d.type === "hline") {
      ctx.beginPath(); ctx.moveTo(0, a.y); ctx.lineTo(this.plotW, a.y); ctx.stroke();
      const label = this._formatPrice(d.p1.price);
      ctx.setLineDash([]);
      ctx.font = "600 11px system-ui,sans-serif";
      const tw = ctx.measureText(label).width + 10;
      ctx.fillRect(this.plotW - tw - 2, a.y - 18, tw, 16);
      ctx.fillStyle = "#0b1422";
      ctx.fillText(label, this.plotW - tw + 3, a.y - 6);
      if (selected) this._handle(ctx, 28, a.y, color);
      return;
    }

    const b = this._toPx(d.p2);
    if (!b) return;
    if (d.type === "zone") {
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
      ctx.fillStyle = hexToRgba(color, 0.16);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    } else {
      let end = b;
      if (d.extend && a.x !== b.x) {
        const [s, e] = a.x < b.x ? [a, b] : [b, a];
        const slope = (e.y - s.y) / (e.x - s.x);
        end = { x: this.plotW + 20, y: s.y + slope * (this.plotW + 20 - s.x) };
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(end.x, end.y); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    if (selected || preview) { this._handle(ctx, a.x, a.y, color); this._handle(ctx, b.x, b.y, color); }
  }

  _handle(ctx, x, y, color) {
    ctx.save();
    ctx.setLineDash([]);
    ctx.fillStyle = "#0b1422";
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  /* ---------------------------------------------------------- interaction */

  _bind() {
    this._ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { this._layout(); this._sig = ""; }) : null;
    this._ro?.observe(this.container);

    const cap = this.capture;
    cap.addEventListener("pointerdown", e => this._down(e));
    cap.addEventListener("pointermove", e => this._move(e));
    cap.addEventListener("pointerup", e => this._up(e));
    cap.addEventListener("pointercancel", () => { this.drag = null; if (this.draft && !this.draft.awaiting) this.draft = null; this._sig = ""; });
    cap.addEventListener("contextmenu", e => e.preventDefault());

    this._onKey = e => {
      if (e.key === "Escape" && this.mode !== "off") { this.setMode("off"); }
      else if ((e.key === "Delete" || e.key === "Backspace") && this.mode === "edit" && this.selectedId &&
        !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) {
        e.preventDefault(); this.removeSelected();
      }
    };
    document.addEventListener("keydown", this._onKey);
  }

  _newDrawing(type, p1, p2) {
    return {
      id: "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type, p1, p2: p2 || null, color: this.color || DEFAULT_COLORS[type], extend: false, width: this.width, dash: this.dash
    };
  }

  _down(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = this._eventPx(e);
    try { this.capture.setPointerCapture(e.pointerId); } catch (_) {}

    if (this.mode === "hline") {
      const p = this._fromPx(x, y);
      if (p) { this._commit(this._newDrawing("hline", p)); }
      return;
    }
    if (this.mode === "trend" || this.mode === "zone") {
      const p = this._fromPx(x, y);
      if (!p) return;
      if (this.draft && this.draft.awaiting) {     // second tap/click
        this.draft.p2 = p;
        this._commit(this.draft);
        return;
      }
      this.draft = { ...this._newDrawing(this.mode, p, p), awaiting: false, startPx: { x, y } };
      this._sig = "";
      return;
    }
    if (this.mode === "edit") this._editDown(x, y);
  }

  _move(e) {
    const { x, y } = this._eventPx(e);
    if (this.draft && (!this.draft.awaiting ? (e.buttons || e.pointerType !== "mouse") : true)) {
      const p = this._fromPx(x, y);
      if (p) { this.draft.p2 = p; this._sig = ""; }
      return;
    }
    if (this.drag) this._editMove(x, y);
  }

  _up(e) {
    try { this.capture.releasePointerCapture(e.pointerId); } catch (_) {}
    const { x, y } = this._eventPx(e);
    if (this.draft && !this.draft.awaiting) {
      const s = this.draft.startPx;
      if (Math.hypot(x - s.x, y - s.y) < 8) {      // simple click → wait for the 2nd point
        this.draft.awaiting = true;
        return;
      }
      const p = this._fromPx(x, y);
      if (p) this.draft.p2 = p;
      this._commit(this.draft);
      return;
    }
    if (this.drag) { this.drag = null; this._save(); }
  }

  _commit(d) {
    delete d.awaiting; delete d.startPx;
    this.drawings.push(d);
    this.draft = null;
    this._save();
    this.setMode("off");      // back to normal chart panning after each drawing
  }

  _hit(x, y) {
    const sel = this._selected();
    if (sel) {            // endpoint handles of the selected drawing win
      for (const key of sel.type === "hline" ? [] : ["p1", "p2"]) {
        const q = this._toPx(sel[key]);
        if (q && Math.hypot(x - q.x, y - q.y) <= HANDLE_PX) return { d: sel, part: key };
      }
    }
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      const a = this._toPx(d.p1);
      if (!a) continue;
      if (d.type === "hline") {
        if (Math.abs(y - a.y) <= HIT_PX) return { d, part: "move" };
        continue;
      }
      const b = this._toPx(d.p2);
      if (!b) continue;
      if (d.type === "zone") {
        const inX = x >= Math.min(a.x, b.x) - HIT_PX && x <= Math.max(a.x, b.x) + HIT_PX;
        const inY = y >= Math.min(a.y, b.y) - HIT_PX && y <= Math.max(a.y, b.y) + HIT_PX;
        if (inX && inY) return { d, part: "move" };
      } else if (distToSegment(x, y, a.x, a.y, b.x, b.y) <= HIT_PX) {
        return { d, part: "move" };
      }
    }
    return null;
  }

  _editDown(x, y) {
    const hit = this._hit(x, y);
    this.selectedId = hit ? hit.d.id : null;
    this._sig = "";
    this._syncToolbar();
    if (!hit) { this.drag = null; return; }
    this.drag = {
      d: hit.d, part: hit.part, x, y,
      a: this._toPx(hit.d.p1), b: hit.d.p2 ? this._toPx(hit.d.p2) : null
    };
  }

  _editMove(x, y) {
    const g = this.drag;
    if (!g) return;
    const dx = x - g.x, dy = y - g.y, d = g.d;
    if (g.part === "p1" || g.part === "p2") {
      const p = this._fromPx(x, y);
      if (p) d[g.part] = p;
    } else {
      const p1 = this._fromPx(g.a.x + (d.type === "hline" ? 0 : dx), g.a.y + dy);
      if (!p1) return;
      d.p1 = p1;
      if (d.p2 && g.b) {
        const p2 = this._fromPx(g.b.x + dx, g.b.y + dy);
        if (p2) d.p2 = p2;
      }
    }
    this._sig = "";
  }

  /* ---------------------------------------------------------- persistence */

  _load() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.storagePrefix + this.key) || "[]");
      return Array.isArray(raw) ? raw.filter(d => d && ["trend", "hline", "zone"].includes(d.type) && d.p1) : [];
    } catch (_) { return []; }
  }

  _save() {
    try { localStorage.setItem(this.storagePrefix + this.key, JSON.stringify(this.drawings)); } catch (_) {}
    this._syncToolbar();
    this.onChange?.(this.list());
  }
}

export default DrawingManager;
