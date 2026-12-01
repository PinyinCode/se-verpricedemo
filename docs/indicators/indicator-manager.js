// Quản lý chỉ báo hiển thị: mỗi chỉ báo là MỘT đường line mặc định của Lightweight Charts
// (không tự vẽ canvas/SVG nên không thể tô nền đè lên nến).
export class IndicatorManager {
  constructor({ chart }) {
    this.chart = chart;
    this.defs = new Map();
    this.active = new Map();   // id -> { series, options }
    this.bars = [];
  }

  register(def) { this.defs.set(def.id, def); }
  list() { return [...this.defs.values()]; }
  getActive() { return [...this.active].map(([id, item]) => ({ id, options: { ...item.options } })); }

  add(id, options = {}) {
    const def = this.defs.get(id);
    if (!def) return;
    if (this.active.has(id)) { this.setOptions(id, options); return; }
    const merged = { ...def.defaults, ...options };
    const series = this.chart.addLineSeries({
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => null,   // chỉ báo không làm co/giãn thang giá của nến
    });
    const item = { series, options: merged };
    this.active.set(id, item);
    this._style(def, item);
    this._render(def, item);
  }

  remove(id) {
    const item = this.active.get(id);
    if (!item) return;
    this.chart.removeSeries(item.series);
    this.active.delete(id);
  }

  setOptions(id, partial) {
    const def = this.defs.get(id), item = this.active.get(id);
    if (!def || !item) return;
    item.options = { ...item.options, ...partial };
    this._style(def, item);
    this._render(def, item);
  }

  setData(bars) {
    this.bars = Array.isArray(bars) ? bars : [];
    for (const [id, item] of this.active) this._render(this.defs.get(id), item);
  }

  _period(def, item) {
    return Math.max(1, Math.min(500, Math.round(Number(item.options.period) || def.defaults.period)));
  }

  _style(def, item) {
    item.series.applyOptions({
      color: item.options.color || def.defaults.color,
      lineWidth: Math.max(1, Math.min(4, Math.round(Number(item.options.lineWidth) || 1))),
      title: def.shortName + ' ' + this._period(def, item),
    });
  }

  _render(def, item) {
    const bars = this.bars.filter(b => Number.isFinite(b.close));
    // Lấy số chữ số thập phân theo giá nến (EURUSD 5, XAUUSD 2...)
    let digits = 0;
    for (const b of bars.slice(-100)) {
      const text = String(Number(b.close.toFixed(8)));
      const dot = text.indexOf('.');
      if (dot >= 0) digits = Math.max(digits, text.length - dot - 1);
    }
    if (bars.length) item.series.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: Math.pow(10, -digits) } });
    item.series.setData(def.calculate(bars, this._period(def, item)));
  }
}
