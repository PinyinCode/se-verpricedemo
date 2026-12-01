/**
 * Simple Moving Average — display-only overlay.
 * Input bars: [{ time, close, ... }]
 */
export default {
  id: "sma",
  name: "SMA",
  description: "Đường trung bình động đơn giản",
  type: "overlay",
  defaults: { period: 20, color: "#f5c451", lineWidth: 1 },
  create({ chart, settings, series: pooledSeries = null }) {
    let current = { ...settings };
    const series = pooledSeries || chart.addLineSeries({
      color: current.color,
      lineWidth: current.lineWidth,
      priceLineVisible: false,
      lastValueVisible: current.showValueLabels === true,
      title: current.showValueLabels === true ? "SMA " + current.period : ""
    });
    if (pooledSeries) {
      series.applyOptions({
        visible: true,
        color: current.color,
        lineWidth: Math.max(1, Math.min(4, Number(current.lineWidth) || 1)),
        priceLineVisible: false,
        lastValueVisible: current.showValueLabels === true,
        title: current.showValueLabels === true ? "SMA " + current.period : ""
      });
    }

    function calculate(bars) {
      const period = Math.max(1, Math.floor(Number(current.period) || 20));
      const output = [];
      for (let i = period - 1; i < bars.length; i++) {
        let sum = 0, valid = true;
        for (let j = i - period + 1; j <= i; j++) {
          const close = Number(bars[j]?.close);
          if (!Number.isFinite(close)) { valid = false; break; }
          sum += close;
        }
        if (valid) output.push({ time: bars[i].time, value: sum / period });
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
          title: current.showValueLabels === true ? "SMA " + current.period : ""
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
