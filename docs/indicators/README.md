# Indicator plugins (display only)

Thư mục này chứa các chỉ báo hiển thị độc lập cho biểu đồ Lightweight Charts 4.2.2.
Các module chỉ nhận dữ liệu nến đã tải sẵn; không gọi API, không tạo tín hiệu giao dịch,
không đặt/sửa/đóng lệnh.

## Cấu trúc

- `indicator-manager.js`: đăng ký, bật/tắt, cập nhật thông số và chuyển dữ liệu nến.
- `indicators/`: mỗi chỉ báo là một ES module độc lập.
- `SMA`, `EMA`: ví dụ overlay trên biểu đồ giá.

## Hợp đồng module

Mỗi module export một object:

```js
export default {
  id: "example",
  name: "Example",
  description: "Mô tả ngắn",
  type: "overlay", // hoặc "oscillator"
  defaults: { period: 14, color: "#55a7ff" },
  create({ chart, settings, data }) {
    return {
      setData(bars) {},
      setOptions(settings) {},
      destroy() {}
    };
  }
};
```

Overlay dùng chart giá hiện tại. Với `type: "oscillator"`, manager sẽ gọi
`panelChartFactory(definition, settings)` nếu trang HTML cung cấp factory tạo panel.

## Tích hợp vào index.html

Sau khi tạo `priceChart` và `candleSeries`, trang có thể nạp manager bằng dynamic import:

```js
const { IndicatorManager } = await import("./indicators/indicator-manager.js");
const indicatorManager = new IndicatorManager({ chart: priceChart });
const modules = await Promise.all([
  import("./indicators/indicators/sma.js"),
  import("./indicators/indicators/ema.js")
]);
modules.forEach(module => indicatorManager.register(module.default));

// Khi dữ liệu nến được tải hoặc cập nhật:
indicatorManager.setData(bars);
```

Để bật/tắt và chỉnh chu kỳ/màu/độ dày, giao diện gọi `add(id, options)`,
`remove(id)` và `setOptions(id, patch)`. Không dùng eval hoặc thực thi mã người dùng.
