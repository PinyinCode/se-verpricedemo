/**
 * Display-only indicator plugin manager for Lightweight Charts 4.x.
 * No signal generation, order logic, or trade execution.
 */
export class IndicatorManager {
  constructor({ chart, panelChartFactory = null, onChange = null, seriesPool = {} } = {}) {
    if (!chart) throw new Error("IndicatorManager requires a price chart");
    this.chart = chart;
    this.panelChartFactory = panelChartFactory;
    this.onChange = onChange;
    this.seriesPool = seriesPool || {};
    this.registry = new Map();
    this.instances = new Map();
    this.data = [];
  }

  register(definition) {
    if (!definition || !definition.id || typeof definition.create !== "function") {
      throw new TypeError("Indicator must define id and create()");
    }
    if (this.registry.has(definition.id)) throw new Error("Duplicate indicator: " + definition.id);
    this.registry.set(definition.id, definition);
    return definition;
  }

  list() {
    return [...this.registry.values()].map(({ id, name, description, type, defaults }) => ({
      id, name, description: description || "", type: type || "overlay",
      defaults: structuredClone(defaults || {})
    }));
  }

  add(id, options = {}) {
    const definition = this.registry.get(id);
    if (!definition) throw new Error("Unknown indicator: " + id);
    if (this.instances.has(id)) return this.instances.get(id);
    const settings = { ...(definition.defaults || {}), ...options };
    const hostChart = (definition.type === "oscillator" && this.panelChartFactory)
      ? this.panelChartFactory(definition, settings)
      : this.chart;
    const instance = definition.create({ chart: hostChart, settings, data: this.data, series: hostChart === this.chart ? this.seriesPool[id] || null : null });
    const record = { id, definition, settings, chart: hostChart, instance };
    this.instances.set(id, record);
    if (this.data.length && typeof instance.setData === "function") instance.setData(this.data);
    this.onChange?.(this.getActive());
    return record;
  }

  remove(id) {
    const record = this.instances.get(id);
    if (!record) return false;
    try { record.instance?.destroy?.(); } finally {
      if (record.chart !== this.chart) record.chart?.remove?.();
      this.instances.delete(id);
    }
    this.onChange?.(this.getActive());
    return true;
  }

  setOptions(id, patch = {}) {
    const record = this.instances.get(id);
    if (!record) throw new Error("Indicator is not active: " + id);
    record.settings = { ...record.settings, ...patch };
    record.instance?.setOptions?.(record.settings);
    if (typeof record.instance?.setData === "function") record.instance.setData(this.data);
    this.onChange?.(this.getActive());
    return record.settings;
  }

  setData(bars) {
    this.data = Array.isArray(bars) ? bars.slice() : [];
    for (const record of this.instances.values()) {
      record.instance?.setData?.(this.data);
    }
  }

  getActive() {
    return [...this.instances.values()].map(({ id, settings }) => ({ id, settings: { ...settings } }));
  }

  destroy() {
    for (const id of [...this.instances.keys()]) this.remove(id);
    this.registry.clear();
    this.data = [];
  }
}
