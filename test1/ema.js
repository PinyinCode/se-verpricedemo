// Đường trung bình luỹ thừa, khởi tạo bằng SMA của "period" nến đầu
export default {
  id: 'ema',
  name: 'EMA',
  shortName: 'EMA',
  description: 'Đường trung bình luỹ thừa theo giá đóng cửa',
  defaults: { period: 50, color: '#60a5fa', lineWidth: 1 },
  calculate(bars, period) {
    const out = [], k = 2 / (period + 1);
    let sum = 0, value = 0;
    for (let i = 0; i < bars.length; i++) {
      if (i < period) {
        sum += bars[i].close;
        if (i < period - 1) continue;
        value = sum / period;
      } else {
        value += (bars[i].close - value) * k;
      }
      out.push({ time: bars[i].time, value });
    }
    return out;
  },
};
