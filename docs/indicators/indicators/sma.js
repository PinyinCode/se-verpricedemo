// Đường trung bình đơn giản
export default {
  id: 'sma',
  name: 'SMA',
  shortName: 'SMA',
  description: 'Đường trung bình đơn giản theo giá đóng cửa',
  defaults: { period: 20, color: '#f5c451', lineWidth: 1 },
  calculate(bars, period) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= period) sum -= bars[i - period].close;
      if (i >= period - 1) out.push({ time: bars[i].time, value: sum / period });
    }
    return out;
  },
};
