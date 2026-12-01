/**
 * Exponential Moving Average — display-only overlay.
 * Input bars: [{ time, close, ... }]
 */
export default {
  id: "ema",
  name: "EMA",
  description: "Đường trung bình động hàm mũ",
  type: "overlay",
  defaults: { period: 20, color: "#55a7ff", lineWidth: 1 },
  create({ chart, settings, series: pooledSeries = null }) {
    let current = { ...settings };
    const series = pooledSeries || chart.addLineSeries({
      color: current.color,
      lineWidth: current.lineWidth,
      priceLineVisible: false,
      lastValueVisible: current.showValueLabels === true,
      title: current.showValueLabels === true ? "EMA " + current.period : ""
    });
    if (pooledSeries) {
      series.applyOptions({
        visible: true,
        color: current.color,
        lineWidth: Math.max(1, Math.min(4, Number(current.lineWidth) || 1)),
        priceLineVisible: false,
        lastValueVisible: current.showValueLabels === true,
        title: current.showValueLabels === true ? "EMA " + current.period : ""
      });
    }

    function calculate(bars) {
      const period = Math.max(1, Math.floor(Number(current.period) || 20));
      const alpha = 2 / (period + 1);
      const output = [];
      let ema = null;
      for (const bar of bars) {
        const close = Number(bar?.close);
        if (!Number.isFinite(close)) continue;
        ema = ema === null ? close : close * alpha + ema * (1 - alpha);
        output.push({ time: bar.time, value: ema });
      }
      return output;
    }

    return {
      setData(bars) { series.setData(calculate(bars)); },
      setOptions(next) {
        current = { ...next };
        series.applyOptions({
          color: current.color,
          lineWidth: Math.max(1, Math.min(4, Number(current.lineWidth) || 1)),
          lastValueVisible: current.showValueLabels === true,
          title: current.showValueLabels === true ? "EMA " + current.period : ""
        });
      },
      destroy() {
        if (pooledSeries) {
          series.setData([]);
          series.applyOptions({ visible: false });
        } else {
          chart.removeSeries(series);
        }
      }
    };
  }
};
