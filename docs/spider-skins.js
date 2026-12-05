/* Spider Skins: hình dáng + dáng chân của mọi con nhện, và bảng tuỳ chọn.
 * Nạp TRƯỚC spider-chart.js.
 * Thêm mẫu mới: thêm một mục vào SP_SKINS (name, desc, leg, canvasBody, svgBody)
 * và, nếu muốn, một khối CSS trong spSkinCss().
 * Bảng chọn skin nằm trong hộp "Cài đặt giao dịch" (index.html, #spiderSkinSettings).
 */
const SP_LEG_X = [2.4, 0.9, -0.7, -2.2], SP_LEG_B = [-0.75, -0.3, 0.2, 0.65];
const SP_OPT_KEY = 'spiderOptions';
const spOptions = (() => {
  const base = { skin: 'classic', fx: true, auto: false, size: 1 };
  try { return Object.assign(base, JSON.parse(localStorage.getItem(SP_OPT_KEY) || '{}')); } catch (_) { return base; }
})();
// Tự đổi con vật theo trạng thái lệnh
const SP_AUTO_SKINS = { buy: 'bull', sell: 'bear' };   // muốn dùng con khác thì đổi id ở đây
let spForcedState;          // do spSetTradeState() đặt; undefined = tự dò theo lớp hiệu ứng
let spAutoSkin = null;      // con đang được chế độ tự động chọn; null = dùng con người dùng chọn
// Kích thước con vật do người dùng chọn (1 = 100%)
const SP_SIZE_MIN = 0.5, SP_SIZE_MAX = 3;
function spSize() { return Math.min(SP_SIZE_MAX, Math.max(SP_SIZE_MIN, Number(spOptions.size) || 1)); }
function spApplySize() {
  document.documentElement.style.setProperty('--sp-size', spSize());
  document.querySelectorAll('.sp-size').forEach(el => el.setAttribute('transform', 'scale(' + spSize() + ')'));
}
function spStoreLocal() { try { localStorage.setItem(SP_OPT_KEY, JSON.stringify(spOptions)); } catch (_) {} }
let spCloudSave = null, spCloudTimer = 0, spRefreshPicker = null;
function spSaveOptions() {
  spOptions.updatedAt = Date.now();
  spStoreLocal();
  spQueueCloudSave();
}
// Gom các lần đổi liên tiếp (kéo thanh kích thước) thành một lần ghi
function spQueueCloudSave() {
  clearTimeout(spCloudTimer);
  if (spCloudSave) spCloudTimer = setTimeout(() => spCloudSave && spCloudSave(spCloudData()), 600);
}
function spCloudData() {
  return { skin: spOptions.skin, fx: !!spOptions.fx, auto: !!spOptions.auto, size: spSize(), updatedAt: spOptions.updatedAt || 0 };
}
// spider-sync.js gọi: đặt hàm ghi lên mây (null = ngắt đồng bộ)
function spSetCloudSave(save) { spCloudSave = save; clearTimeout(spCloudTimer); }
// spider-sync.js gọi mỗi khi đọc được dữ liệu trên mây (null = trên mây chưa có gì). Bản mới hơn thắng.
function spReceiveCloud(data) {
  if (!data || (spOptions.updatedAt || 0) > (data.updatedAt || 0)) { spQueueCloudSave(); return; }
  if ((data.updatedAt || 0) === (spOptions.updatedAt || 0) && spOptions.updatedAt) return;
  ['skin', 'fx', 'auto', 'size', 'updatedAt'].forEach(k => { if (data[k] !== undefined) spOptions[k] = data[k]; });
  spStoreLocal();
  spAutoSkin = spOptions.auto ? SP_AUTO_SKINS[spTradeState()] || null : null;
  spApplyOptions();
  if (spRefreshPicker) spRefreshPicker();
}

// Chân theo từng loài. Mỗi hàm trả về [gốc, khớp 1, khớp 2, bàn chân] (8 số) hoặc null nếu ô đó không có chân.
// k = 0..3 (trước -> sau), side = ±1, sw = độ đưa chân, lift = nhấc chân. Đầu con vật hướng về +x.
const spMirror = (side, p) => p.map((v, i) => i % 2 ? v * side : v);
const SP_GAITS = {
  spider(k, side, sw, lift) {
    const a = Math.PI / 2 + SP_LEG_B[k] + sw;
    const hx = SP_LEG_X[k], hy = side * 1.6;
    const mx = hx + 1.6 * Math.cos(a - 0.5), my = hy + side * (1.6 * Math.sin(a - 0.5) + 0.6);
    const kx = mx + 3.4 * Math.cos(a), ky = my + side * 3.4 * Math.sin(a);
    const a2 = a + 0.85 + lift * 0.4;
    return [hx, hy, mx, my, kx, ky, kx + 3.6 * Math.cos(a2), ky + side * 3.6 * Math.sin(a2)];
  },
  // Cua: 3 đôi chân bò ngắn phía sau, nhường chỗ cho 2 càng to
  crab(k, side, sw) {
    if (k === 0) return null;
    const x = [0, 0.2, -1.5, -3][k], d = [0, 0.4, -0.7, -1.8][k] + sw * 1.6;
    return spMirror(side, [x, 2.8, x + d * 0.4, 4.6, x + d * 0.8, 5.9, x + d * 1.1 - 0.5, 7.2]);
  },
  // Ong, bọ rùa: 3 đôi chân tí hon thu dưới bụng (bay bằng cánh)
  tiny(k, side, sw) {
    if (k === 3) return null;
    const x = [1.4, -0.4, -2.2][k], d = sw * 0.5 - 0.5;
    return spMirror(side, [x, 1.5, x + d * 0.4, 2.4, x + d, 3.1, x + d - 0.8, 3.4]);
  },
  // Thỏ, sóc (nhìn ngang): 2 chân sau gập hình chữ Z, cùng đạp để nhảy
  hop(k, side, sw) {
    if (k !== 3) return null;
    const e = Math.max(0, Math.min(1, sw * 2.2)), f = side < 0 ? 1 : 0;   // e: độ duỗi chân
    return [-2.2 + f, 1, -0.4 - e * 1.8 + f, 2.8 - f * .2, -3.2 - e * 1.8 + f, 4.3 - e * .5 - f * .3, -1.2 - e * 2.4 + f, 4.5 + e * .4 - f * .3];
  },
  // Mèo (nhìn ngang): 2 chân trước, 2 chân sau
  paws(k, side, sw) {
    if (k === 1 || k === 2) return null;
    const f = side < 0 ? 1 : 0, x = (k ? -3 : 1.4) + f * .9, d = sw * 3.2, y = 4.6 - f * .3;
    return [x, 1, x + d * .3 + (k ? .5 : 0), 2.5, x + d * .7 - (k ? .4 : 0), 3.7, x + d + .5, y - Math.max(0, d) * .35];
  },
  none() { return null; },
};
function spLegGeom(k, side, sw, lift = 0, skinId) {
  const gait = SP_GAITS[spSkin(skinId).gait || 'spider'];
  return gait(k, side, sw, lift) || [0, 0, 0, 0, 0, 0, 0, 0];   // chân thừa thu vào giữa thân (ẩn)
}
// Thỏ/sóc nhảy: hai chân cùng pha; các loài khác bước so le
function spLegPhase(skinId, k, side, phase) {
  return spSkin(skinId).gait === 'hop' ? phase : phase + k * Math.PI / 2 + (side > 0 ? Math.PI : 0);
}

// Ma trận bù để hình luôn đứng thẳng (đầu ở trên), chỉ lật trái/phải theo flip
function spUprightMatrix(m, flip) {
  const lu = Math.hypot(m.a, m.b), lv = Math.hypot(m.c, m.d);
  if (!lu || !lv) return null;
  // chỉ khử xoay/lật (ma trận trực giao), giữ nguyên độ co giãn của nhóm cha
  return [flip * m.a / lu, flip * m.c / lv, m.b / lu, m.d / lv];
}

// ---------- Công cụ vẽ canvas ----------
function spShape(ctx, pts, fill, stroke = 'rgba(236,254,255,.8)', width = 0.5) {
  ctx.beginPath();
  pts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p[0], p[1]));
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke();
}
function spDot(ctx, x, y, r, fill, glow = 0) {
  ctx.save();
  if (glow) { ctx.shadowColor = fill; ctx.shadowBlur = glow; }
  ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function spShadeAt(ctx, color, cx, cy, r, lite = '#ffffff') {
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, 0.2, cx, cy, r * 1.2);
  g.addColorStop(0, lite); g.addColorStop(0.55, color); g.addColorStop(1, '#06121f');
  return g;
}
function spShade(ctx, color, cx, r, lite = '#ffffff') { return spShadeAt(ctx, color, cx, 0, r, lite); }
function spEllipse(ctx, cx, cy, rx, ry, color, lite = '#ffffff', stroke = 'rgba(236,254,255,.75)') {
  ctx.fillStyle = spShadeAt(ctx, color, cx, cy, Math.max(rx, ry), lite);
  ctx.strokeStyle = stroke; ctx.lineWidth = 0.55;
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}
const spHex = (cx, rx, ry) => [[cx - rx, 0], [cx - rx / 2, -ry], [cx + rx / 2, -ry], [cx + rx, 0], [cx + rx / 2, ry], [cx - rx / 2, ry]];

// ---------- Công cụ vẽ SVG: thân chính mang class/fill để CSS từng ngữ cảnh vẫn đổi màu được ----------
function spPaint(o, part) {
  const fill = part === 'abd' ? o.abdFill : o.headFill;
  return fill ? ' fill="' + fill + '" stroke="rgba(236,254,255,.8)" stroke-width=".55"'
    : ' class="sp-shot-' + (part === 'abd' ? 'abdomen' : 'body') + ' sp-bodyx"';
}

// ---------- Hình dạng path dùng chung cho canvas và SVG ----------
function spPath(ctx, d, fill, stroke = 'rgba(236,254,255,.8)', width = 0.45) {
  const p = new Path2D(d);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (fill) { ctx.fillStyle = fill; ctx.fill(p); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(p); }
}
function spD(d, fill, stroke = 'rgba(236,254,255,.8)', width = 0.45, extra = '') {
  return '<path d="' + d + '" fill="' + (fill || 'none') + '" stroke="' + (stroke || 'none') + '" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round"' + extra + '/>';
}
// Thân đổi màu theo ngữ cảnh + lớp đổ bóng
const spBodyPath = (o, d, part) => '<path d="' + d + '"' + spPaint(o, part) + '/><path d="' + d + '" class="sp-sh"/>';
const spOval = (cx, cy, rx, ry) => 'M' + (cx - rx) + ' ' + cy + 'a' + rx + ' ' + ry + ' 0 1 0 ' + 2 * rx + ' 0a' + rx + ' ' + ry + ' 0 1 0 ' + -2 * rx + ' 0Z';
const spC = (cx, cy, r, fill) => '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + fill + '"/>';

const SP_CLAW_UP = 'M-.6 -.7 C.6 -2.4 3.2 -2.2 4.4 -.3 L2.6 -.7 L1.2 0 Z';     // ngón càng trên
const SP_CLAW_LO = 'M-.6 .7 C.6 2.4 3.2 2.2 4.4 .3 L2.6 .7 L1.2 0 Z';          // ngón càng dưới
const SP_CRAB_BODY = 'M3 -2.2 C2 -4.2 -2.6 -4.4 -4 -2.4 C-5 -.9 -5 .9 -4 2.4 C-2.6 4.4 2 4.2 3 2.2 C3.7 .8 3.7 -.8 3 -2.2 Z';
const SP_ELYTRON = s => 'M1.6 0 C1.4 ' + s * 3.6 + ' -4.8 ' + s * 4.2 + ' -5.2 ' + s * 0.5 + ' C-3.6 0 -.6 0 1.6 0 Z';
const SP_BEE_ABD = 'M-.4 0 C-.8 -3.4 -5 -3.2 -6.6 0 C-5 3.2 -.8 3.4 -.4 0 Z';
const SP_WING_F = s => 'M0 0 C.6 ' + s * 3 + ' -1.2 ' + s * 6.8 + ' -3 ' + s * 6.4 + ' C-4.4 ' + s * 5.6 + ' -2.6 ' + s * 1.8 + ' 0 0 Z';
const SP_WING_B = s => 'M0 0 C-1.6 ' + s * 1.4 + ' -4.8 ' + s * 4 + ' -4.6 ' + s * 5 + ' C-3.4 ' + s * 5.6 + ' -.8 ' + s * 2.4 + ' 0 0 Z';
const SP_SQ_TAIL = 'M-3 2 C-6.4 3.4 -9 .8 -8.4 -2.6 C-7.8 -6.4 -4 -7.8 -1.8 -5.8 C-.6 -4.4 -1.8 -2.8 -3.2 -3.6 C-4.8 -4.4 -5.6 -2.6 -4.8 -1 C-4.2 0 -3 0 -2.4 .4 Z';
const SP_SQ_STRIPE = 'M-4.2 1.4 C-6.4 1 -7.4 -1 -6.8 -3.2 C-6.2 -5.2 -4.4 -6 -3 -5.2';
const SP_SQ_BODY = 'M-3.8 .6 C-3.8 -2 -1.4 -2.8 .4 -2.2 C2 -1.6 2.6 .2 1.8 1.6 C.8 3 -3.6 3.2 -3.8 .6 Z';
const SP_RAB_BODY = 'M-5 .4 C-5 -2.6 -2 -3.4 .2 -2.4 C1.8 -1.7 2.8 -.2 2.4 1.3 C1.8 2.9 -4.6 3.6 -5 .4 Z';
const SP_RAB_EAR = 'M0 0 C-1.6 -1 -3.4 -4 -2.8 -5.2 C-1.4 -5.8 .8 -2.6 1.1 -.4 Z';
const SP_RAB_EAR_IN = 'M0 -.8 C-1 -1.8 -2.4 -4 -2.2 -4.6 C-1.4 -4.7 .1 -2.4 .4 -.9 Z';
const SP_CAT_BODY = 'M-4.6 0 C-4.4 -2.2 -2 -2.2 -.4 -1.8 C1.2 -2.2 2.8 -1.2 2.6 .6 C2.2 2.4 -.2 2 -1.6 2.1 C-3.6 2.6 -4.8 1.8 -4.6 0 Z';
const SP_CAT_TAIL = 'M0 0 C-2.6 .2 -3.6 -2 -2.8 -4.2';

const SP_DF_WINGS = [
  [1.4, s => 'M0 0 C.8 ' + s * 2.4 + ' .6 ' + s * 7 + ' -.6 ' + s * 7.4 + ' C-1.8 ' + s * 7 + ' -1.2 ' + s * 2.4 + ' 0 0 Z'],
  [0, s => 'M0 0 C-.6 ' + s * 1.8 + ' -2.6 ' + s * 6.2 + ' -4 ' + s * 6.2 + ' C-5 ' + s * 5.4 + ' -2.2 ' + s * 1.6 + ' 0 0 Z'],
];
const SP_CRANE_BODY = 'M-4.2 .2 C-2.8 -1.8 1 -2 2.6 -.8 C3.2 .4 1.4 1.8 -.6 1.8 C-2.4 1.8 -3.4 1.2 -4.2 .2 Z';
const SP_CRANE_NECK = 'M1.8 -.4 C4.4 .2 3.2 -3.6 5.8 -3.9';
const SP_CRANE_WING = 'M1.4 0 C.8 -3.4 -1.6 -6.6 -5.4 -7.4 L-4.4 -5.8 L-5.6 -5.4 L-4 -4.2 C-3.4 -2 -2.4 -.4 -1.4 .2 Z';
const SP_CRANE_TIP = 'M-2.4 -5.4 L-5.4 -7.4 L-4.4 -5.8 L-5.6 -5.4 L-4 -4.2 Z';
const SP_CRANE_TAIL = 'M-3.4 -.4 L-6.4 -.4 L-5.4 .4 L-6 1.4 L-3.2 .9 Z';
const SP_CRANE_LEGS = 'M-1.8 1.4 L-4.4 2.4 L-8.4 2.8 L-9.4 3.4 M-.8 1.6 L-3.2 3 L-7.2 3.6 L-8.2 4.2';

// ---------- Các mẫu ----------
const SP_SKINS = {
  classic: {
    name: 'Nhện thường', desc: 'Cổ điển',
    leg: { width: 1.0, tibWidth: 0.65, tib: '#ecfeff', joint: 'dot' },
    canvasBody(ctx, color) {
      const body = (cx, rx, ry) => {
        ctx.fillStyle = spShade(ctx, color, cx, Math.max(rx, ry)); ctx.strokeStyle = 'rgba(236,254,255,.75)'; ctx.lineWidth = 0.55;
        ctx.beginPath(); ctx.ellipse(cx, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      };
      body(-2.1, 3.5, 2.7);
      spShape(ctx, [[-4.2, -1.1], [-2.1, 0], [-4.2, 1.1], [-0.2, 0]], 'rgba(5,13,24,.55)', 'transparent');
      body(2.7, 2.2, 2.0);
      [-1, 1].forEach(s => { spDot(ctx, 3.7, s, 0.8, '#ffffff', 3); spDot(ctx, 3.95, s, 0.38, '#06121f'); });
      ctx.strokeStyle = '#ecfeff'; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.moveTo(4.7, -0.5); ctx.lineTo(5.6, -0.3); ctx.moveTo(4.7, 0.5); ctx.lineTo(5.6, 0.3); ctx.stroke();
    },
    svgBody(o) {
      return '<ellipse cx="-2.1" cy="0" rx="3.5" ry="2.7"' + spPaint(o, 'abd') + '/><ellipse cx="-2.1" cy="0" rx="3.5" ry="2.7" class="sp-sh"/>'
        + '<path class="sp-mk" d="M-4.2 -1.1 L-2.1 0 L-4.2 1.1 L-0.2 0 Z"/>'
        + '<ellipse class="sp-sheen" cx="-3" cy="-1.1" rx="1.4" ry=".6" transform="rotate(-18 -3 -1.1)"/>'
        + '<circle cx="2.7" cy="0" r="2.1"' + spPaint(o, 'head') + '/><circle cx="2.7" cy="0" r="2.1" class="sp-sh"/>'
        + '<circle class="sp-eyex" cx="3.7" cy="-1" r=".8" fill="#fff"/><circle class="sp-eyex" cx="3.7" cy="1" r=".8" fill="#fff"/>'
        + '<g class="sp-shot-pupils"><circle cx="3.95" cy="-1" r=".38" fill="#06121f"/><circle cx="3.95" cy="1" r=".38" fill="#06121f"/></g>'
        + '<path class="sp-fang" d="M4.7 -.5 L5.6 -.3 M4.7 .5 L5.6 .3"/>';
    },
  },

  mech: {
    name: 'Nhện máy', desc: 'Bánh răng quay',
    leg: { width: 1.35, tibWidth: 0.9, tib: '#cbd5e1', joint: 'bolt' },
    canvasBody(ctx, color, t) {
      spShape(ctx, spHex(-2.4, 3.9, 3), spShade(ctx, color, -2.4, 3.9, '#e2e8f0'), '#e2e8f0', 0.6);
      // bánh răng quay trên lưng
      ctx.save(); ctx.translate(-2.4, 0); ctx.rotate(t / 500);
      ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 0.55;
      ctx.beginPath(); ctx.arc(0, 0, 1.35, 0, Math.PI * 2);
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.moveTo(Math.cos(a) * 1.35, Math.sin(a) * 1.35); ctx.lineTo(Math.cos(a) * 2.1, Math.sin(a) * 2.1); }
      ctx.stroke(); ctx.restore();
      spDot(ctx, -2.4, 0, 0.5, '#06121f');
      spShape(ctx, [[1.2, -1.9], [3.6, -1.6], [4.8, 0], [3.6, 1.6], [1.2, 1.9]], spShade(ctx, color, 2.8, 2.2, '#e2e8f0'), '#e2e8f0', 0.55);
      spDot(ctx, 3.6, 0, 0.95, '#fb923c', 4);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 0.6;   // càng kẹp
      ctx.beginPath(); ctx.moveTo(4.6, -0.8); ctx.lineTo(6, -1.2); ctx.lineTo(6.4, -0.4); ctx.moveTo(4.6, 0.8); ctx.lineTo(6, 1.2); ctx.lineTo(6.4, 0.4); ctx.stroke();
    },
    svgBody(o) {
      return '<path d="M-6.3 0 L-4.35 -3 L-.45 -3 L1.5 0 L-.45 3 L-4.35 3 Z"' + spPaint(o, 'abd') + '/>'
        + '<path d="M-6.3 0 L-4.35 -3 L-.45 -3 L1.5 0 L-.45 3 L-4.35 3 Z" class="sp-sh"/>'
        + '<g transform="translate(-2.4 0)"><g class="sp-gear"><circle r="1.35" fill="none" stroke="#f8fafc" stroke-width=".55"/>'
        + '<path d="M1.35 0H2.1M-1.35 0H-2.1M.68 1.17L1.05 1.82M-.68 -1.17L-1.05 -1.82M-.68 1.17L-1.05 1.82M.68 -1.17L1.05 -1.82" stroke="#f8fafc" stroke-width=".55"/></g><circle r=".5" fill="#06121f"/></g>'
        + '<path d="M1.2 -1.9 L3.6 -1.6 L4.8 0 L3.6 1.6 L1.2 1.9 Z"' + spPaint(o, 'head') + '/>'
        + '<circle class="sp-eyex" cx="3.6" cy="0" r=".95" fill="#fb923c"/>'
        + '<path class="sp-fang" d="M4.6 -.8 L6 -1.2 L6.4 -.4 M4.6 .8 L6 1.2 L6.4 .4"/>';
    },
  },

  robot: {
    name: 'Nhện robot', desc: 'Mắt quét',
    leg: { width: 1.15, tibWidth: 0.75, tib: '#67e8f9', joint: 'led' },
    canvasBody(ctx, color, t) {
      const box = (x, y, w, h, r) => {
        ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
        ctx.fillStyle = spShade(ctx, color, x + w / 2, Math.max(w, h) / 1.6); ctx.fill();
        ctx.strokeStyle = '#cffafe'; ctx.lineWidth = 0.55; ctx.stroke();
      };
      box(-5.8, -2.8, 6.4, 5.6, 1.8);
      spDot(ctx, -2.6, 0, 1.1 + Math.sin(t / 220) * 0.25, '#67e8f9', 5);          // lõi năng lượng
      box(0.8, -2.3, 4, 4.6, 1.3);
      ctx.fillStyle = '#04111d'; ctx.beginPath(); ctx.roundRect(2.7, -1.7, 1.7, 3.4, 0.6); ctx.fill();   // kính che mắt
      spDot(ctx, 3.55, Math.sin(t / 260) * 1.05, 0.6, '#22d3ee', 4);                 // mắt quét
      ctx.strokeStyle = '#cffafe'; ctx.lineWidth = 0.4;                              // ăng-ten
      ctx.beginPath(); ctx.moveTo(1.2, -2.2); ctx.lineTo(-0.2, -4.6); ctx.moveTo(1.2, 2.2); ctx.lineTo(-0.2, 4.6); ctx.stroke();
      spDot(ctx, -0.2, -4.6, 0.55, '#f472b6', 3); spDot(ctx, -0.2, 4.6, 0.55, '#f472b6', 3);
    },
    svgBody(o) {
      return '<rect x="-5.8" y="-2.8" width="6.4" height="5.6" rx="1.8"' + spPaint(o, 'abd') + '/><rect x="-5.8" y="-2.8" width="6.4" height="5.6" rx="1.8" class="sp-sh"/>'
        + '<circle class="sp-core" cx="-2.6" cy="0" r="1.2" fill="#67e8f9"/>'
        + '<rect x=".8" y="-2.3" width="4" height="4.6" rx="1.3"' + spPaint(o, 'head') + '/>'
        + '<rect x="2.7" y="-1.7" width="1.7" height="3.4" rx=".6" fill="#04111d"/>'
        + '<circle class="sp-scan-eye" cx="3.55" cy="0" r=".6" fill="#22d3ee"/>'
        + '<path class="sp-fang" d="M1.2 -2.2 L-.2 -4.6 M1.2 2.2 L-.2 4.6"/>'
        + '<circle cx="-.2" cy="-4.6" r=".55" fill="#f472b6"/><circle cx="-.2" cy="4.6" r=".55" fill="#f472b6"/>';
    },
  },

  // ===== Các mẫu không phải nhện =====

  // Cua: mai rộng, mắt cuống, hai càng kẹp đóng mở liên tục
  crab: {
    name: 'Cua đỏ', desc: 'Hai càng to', gait: 'crab',
    leg: { width: 1.2, tibWidth: 0.8, tib: '#ffe4e6', joint: 'none' },
    canvasBody(ctx, color, t) {
      const snap = Math.abs(Math.sin(t / 260)) * 0.3;
      [-1, 1].forEach(s => {
        spPath(ctx, 'M1.8 ' + s * 2.8 + ' Q2.4 ' + s * 5 + ' 4.2 ' + s * 4.8, null, color, 1.7);
        ctx.save(); ctx.translate(4.6, s * 4.8); ctx.rotate(-s * 0.25);
        [[SP_CLAW_UP, -1], [SP_CLAW_LO, 1]].forEach(([d, p]) => {
          ctx.save(); ctx.rotate(p * snap); spPath(ctx, d, color); ctx.restore();
        });
        spDot(ctx, 0, 0, 1.1, color);
        ctx.restore();
      });
      spPath(ctx, SP_CRAB_BODY, spShadeAt(ctx, color, -0.6, 0, 4.4, '#fecdd3'));
      spDot(ctx, -1.6, -1.4, 0.45, 'rgba(255,255,255,.5)'); spDot(ctx, -2.4, 1, 0.35, 'rgba(255,255,255,.4)');
      [-1, 1].forEach(s => {
        spPath(ctx, 'M3 ' + s * .8 + ' L4.4 ' + s * 1.3, null, '#ffe4e6', 0.6);
        spDot(ctx, 4.5, s * 1.35, 0.8, '#ffffff', 2); spDot(ctx, 4.8, s * 1.35, 0.4, '#06121f');
      });
    },
    svgBody(o) {
      const claw = s => {
        const arm = 'M1.8 ' + s * 2.8 + ' Q2.4 ' + s * 5 + ' 4.2 ' + s * 4.8, pr = spPaint(o, 'head');
        return '<path d="' + arm + '" fill="none"' + (o.headFill ? ' stroke="' + o.headFill + '"' : ' class="sp-claw-arm"') + ' stroke-width="1.7" stroke-linecap="round"/>'
          + '<g transform="translate(4.6 ' + s * 4.8 + ') rotate(' + -s * 14 + ')">'
          + '<g class="sp-prong-a"><path d="' + SP_CLAW_UP + '"' + pr + '/></g>'
          + '<g class="sp-prong-b"><path d="' + SP_CLAW_LO + '"' + pr + '/></g>'
          + '<circle r="1.1"' + pr + '/></g>';
      };
      const eye = s => spD('M3 ' + s * .8 + ' L4.4 ' + s * 1.3, null, '#ffe4e6', .6) + spC(4.5, s * 1.35, .8, '#fff') + spC(4.8, s * 1.35, .4, '#06121f');
      return claw(-1) + claw(1) + spBodyPath(o, SP_CRAB_BODY, 'abd')
        + spC(-1.6, -1.4, .45, 'rgba(255,255,255,.5)') + spC(-2.4, 1, .35, 'rgba(255,255,255,.4)') + eye(-1) + eye(1);
    },
  },

  // Bọ rùa đang bay: hai vỏ đốm xoè chữ V, cánh mỏng đập liên tục
  beetle: {
    name: 'Bọ rùa', desc: 'Xoè cánh bay', gait: 'tiny',
    leg: { width: 0.7, tibWidth: 0.55, tib: '#475569', joint: 'none' },
    canvasBody(ctx, color, t) {
      const flap = Math.sin(t / 30) * 0.28;
      [-1, 1].forEach(s => {                                        // cánh mỏng
        ctx.save(); ctx.translate(0.4, s * 0.8); ctx.rotate(s * flap);
        spPath(ctx, SP_WING_F(s), 'rgba(226,240,255,.5)', 'rgba(255,255,255,.85)', 0.3);
        ctx.restore();
      });
      spEllipse(ctx, -1.8, 0, 2.8, 1.9, '#1e293b', '#64748b');       // bụng
      [-1, 1].forEach(s => {                                        // vỏ cứng xoè ra
        ctx.save(); ctx.translate(1.6, 0); ctx.rotate(-s * 0.42); ctx.translate(-1.6, 0);
        spPath(ctx, SP_ELYTRON(s), spShadeAt(ctx, color, -1.8, s * 1.6, 3.6, '#fecaca'));
        spDot(ctx, -3.4, s * 1.7, 0.7, '#0b1220'); spDot(ctx, -1.1, s * 2.2, 0.6, '#0b1220'); spDot(ctx, -1.3, s * 0.8, 0.45, '#0b1220');
        ctx.restore();
      });
      spEllipse(ctx, 2.3, 0, 1.4, 2.1, '#111827', '#64748b');        // ngực
      spEllipse(ctx, 3.9, 0, 1.2, 1.4, '#111827', '#64748b');        // đầu
      [-1, 1].forEach(s => {
        spDot(ctx, 2.6, s * 1.3, 0.45, '#ffffff');
        spDot(ctx, 4.4, s * 0.75, 0.45, '#ffffff'); spDot(ctx, 4.55, s * 0.75, 0.22, '#0b1220');
        spPath(ctx, 'M4.8 ' + s * .5 + ' Q6 ' + s * .6 + ' 6.4 ' + s * 1.8, null, '#e2e8f0', 0.35);
        spDot(ctx, 6.4, s * 1.8, 0.35, '#e2e8f0');
      });
    },
    svgBody(o) {
      const wing = s => '<g transform="translate(.4 ' + s * .8 + ')"><g class="' + (s < 0 ? 'sp-bwL2' : 'sp-bwR2') + '"><path class="sp-bee-wing" d="' + SP_WING_F(s) + '"/></g></g>';
      const half = s => '<g transform="translate(1.6 0) rotate(' + -s * 24 + ') translate(-1.6 0)">' + spBodyPath(o, SP_ELYTRON(s), 'abd')
        + spC(-3.4, s * 1.7, .7, '#0b1220') + spC(-1.1, s * 2.2, .6, '#0b1220') + spC(-1.3, s * .8, .45, '#0b1220') + '</g>';
      const face = s => spC(2.6, s * 1.3, .45, '#fff') + spC(4.4, s * .75, .45, '#fff') + spC(4.55, s * .75, .22, '#0b1220')
        + spD('M4.8 ' + s * .5 + ' Q6 ' + s * .6 + ' 6.4 ' + s * 1.8, null, '#e2e8f0', .35) + spC(6.4, s * 1.8, .35, '#e2e8f0');
      return wing(-1) + wing(1) + spD(spOval(-1.8, 0, 2.8, 1.9), '#1e293b') + half(-1) + half(1)
        + spD(spOval(2.3, 0, 1.4, 2.1), '#111827') + spD(spOval(3.9, 0, 1.2, 1.4), '#111827') + face(-1) + face(1);
    },
  },

  // Đĩa bay: đĩa kim loại, vòng đèn quay, mái vòm kính có người ngoài hành tinh
  ufo: {
    name: 'Đĩa bay', desc: 'Đèn xoay', gait: 'none',
    leg: { width: 0.9, tibWidth: 0.6, tib: '#a5f3fc', joint: 'led' },
    canvasBody(ctx, color, t) {
      spEllipse(ctx, -0.3, 0, 5.3, 3.9, color, '#e0e7ff');
      ctx.strokeStyle = 'rgba(224,231,255,.6)'; ctx.lineWidth = 0.45;
      ctx.beginPath(); ctx.arc(-0.3, 0, 3.0, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 8; i++) {                                 // vòng đèn quay và nhấp nháy
        const a = i * Math.PI / 4 + t / 700, pulse = (Math.sin(t / 180 + i * 0.9) + 1) / 2;
        spDot(ctx, -0.3 + Math.cos(a) * 3.0, Math.sin(a) * 3.0, 0.4 + 0.25 * pulse, i % 2 ? '#f9a8d4' : '#fde68a', 4);
      }
      const g = ctx.createRadialGradient(0.1, -0.5, 0.2, 0.3, 0, 1.9);   // mái vòm kính
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, 'rgba(103,232,249,.9)'); g.addColorStop(1, 'rgba(14,116,144,.95)');
      ctx.fillStyle = g; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.arc(0.3, 0, 1.9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      spDot(ctx, 0.5, 0, 0.65, '#86efac');                          // người ngoài hành tinh
      spDot(ctx, 0.95, -0.25, 0.2, '#052e16'); spDot(ctx, 0.95, 0.25, 0.2, '#052e16');
      spDot(ctx, 5.1, 0, 0.55 + 0.15 * Math.sin(t / 150), '#fef3c7', 6);   // đèn pha phía trước
    },
    svgBody(o) {
      let ring = '';
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        ring += '<circle cx="' + (Math.cos(a) * 3).toFixed(2) + '" cy="' + (Math.sin(a) * 3).toFixed(2) + '" r=".5" fill="' + (i % 2 ? '#f9a8d4' : '#fde68a') + '"/>';
      }
      return '<ellipse cx="-.3" cy="0" rx="5.3" ry="3.9"' + spPaint(o, 'abd') + '/><ellipse cx="-.3" cy="0" rx="5.3" ry="3.9" class="sp-sh"/>'
        + '<circle cx="-.3" cy="0" r="3" fill="none" stroke="rgba(224,231,255,.6)" stroke-width=".45"/>'
        + '<g transform="translate(-.3 0)"><g class="sp-ufo-ring">' + ring + '</g></g>'
        + '<circle cx=".3" cy="0" r="1.9"' + spPaint(o, 'head') + '/><circle cx=".3" cy="0" r="1.9" class="sp-sh"/>'
        + '<ellipse class="sp-sheen" cx="-.2" cy="-.9" rx=".9" ry=".45" transform="rotate(-20 -.2 -.9)"/>'
        + '<circle cx=".5" cy="0" r=".65" fill="#86efac"/><circle cx=".95" cy="-.25" r=".2" fill="#052e16"/><circle cx=".95" cy=".25" r=".2" fill="#052e16"/>'
        + '<circle class="sp-ufo-head" cx="5.1" cy="0" r=".6" fill="#fef3c7"/>';
    },
  },

  // ===== Động vật đáng yêu =====

  // Thỏ (nhìn ngang): lưng cong, đùi sau to, tai dài, đuôi bông
  rabbit: {
    name: 'Thỏ trắng', desc: 'Hai chân nhảy', gait: 'hop', side: true,
    leg: { width: 1.9, tibWidth: 1.35, tib: '#ffffff', joint: 'none' },
    canvasBody(ctx, color, t) {
      const puff = 1 + Math.sin(t / 260) * 0.1, wag = Math.sin(t / 320) * 0.12, tw = 1 + Math.sin(t / 90) * 0.2;
      const ear = (x, rot) => { ctx.save(); ctx.translate(x, -3); ctx.rotate(rot); spPath(ctx, SP_RAB_EAR, color); spPath(ctx, SP_RAB_EAR_IN, '#f9a8d4', null); ctx.restore(); };
      spDot(ctx, -5.2, -0.4, 1.4 * puff, '#ffffff', 3);
      ear(3.9, 0.45 + wag);                                           // tai phía xa
      spPath(ctx, 'M1.2 1.2 L1.8 4.2 L2.9 4.3', null, color, 1.1);    // chân trước
      spPath(ctx, SP_RAB_BODY, spShadeAt(ctx, color, -1.4, -.4, 4));
      spEllipse(ctx, -2.4, 0.9, 2.1, 2, color, '#ffffff');            // đùi sau
      spEllipse(ctx, 3.1, -1.7, 2.1, 1.9, color, '#ffffff');
      ear(2.7, -wag);
      spDot(ctx, 3.9, -2.2, 0.55, '#0b1220'); spDot(ctx, 4.1, -2.4, 0.18, '#ffffff');
      spDot(ctx, 5.15, -1.5, 0.38 * tw, '#f472b6');
      spPath(ctx, 'M4.6 -1 L6.5 -1.3 M4.6 -.8 L6.3 -.2', null, 'rgba(255,255,255,.8)', 0.22);
    },
    svgBody(o) {
      const ear = (x, rot, cls) => '<g transform="translate(' + x + ' -3) rotate(' + rot + ')"><g class="' + cls + '"><path d="' + SP_RAB_EAR + '"' + spPaint(o, 'head') + '/>' + spD(SP_RAB_EAR_IN, '#f9a8d4', null) + '</g></g>';
      const oval = (cx, cy, rx, ry, part) => spBodyPath(o, spOval(cx, cy, rx, ry), part);
      return '<g transform="translate(-5.2 -.4)"><g class="sp-puff">' + spC(0, 0, 1.4, '#fff') + '</g></g>'
        + ear(3.9, 26, 'sp-earL') + spD('M1.2 1.2 L1.8 4.2 L2.9 4.3', null, o.headFill || '#cbd5e1', 1.1)
        + spBodyPath(o, SP_RAB_BODY, 'abd') + oval(-2.4, .9, 2.1, 2, 'abd') + oval(3.1, -1.7, 2.1, 1.9, 'head') + ear(2.7, 0, 'sp-earR')
        + spC(3.9, -2.2, .55, '#0b1220') + spC(4.1, -2.4, .18, '#fff') + '<circle class="sp-nose" cx="5.15" cy="-1.5" r=".38" fill="#f472b6"/>'
        + spD('M4.6 -1 L6.5 -1.3 M4.6 -.8 L6.3 -.2', null, 'rgba(255,255,255,.8)', .22);
    },
  },

  // Sóc (nhìn ngang): đuôi xù dựng cong, 2 chân sau nhảy, 2 tay ôm quả sồi
  squirrel: {
    name: 'Sóc nâu', desc: 'Đuôi xù, nhảy 2 chân', gait: 'hop', side: true,
    leg: { width: 1.6, tibWidth: 1.05, tib: '#fde68a', joint: 'none' },
    canvasBody(ctx, color, t) {
      ctx.save(); ctx.translate(-3, 1.4); ctx.rotate(Math.sin(t / 380) * 0.14); ctx.translate(3, -1.4);
      spPath(ctx, SP_SQ_TAIL, spShadeAt(ctx, color, -5.4, -2.6, 4.6, '#fde68a'));
      spPath(ctx, SP_SQ_STRIPE, null, 'rgba(255,243,199,.75)', 0.8);
      ctx.restore();
      spPath(ctx, SP_SQ_BODY, spShadeAt(ctx, color, -.8, -.4, 3.2, '#fde68a'));
      spEllipse(ctx, -2, 1.1, 1.8, 1.7, color, '#fde68a');            // đùi sau
      spEllipse(ctx, 0.8, 0.6, 1.1, 1.6, '#fde68a', '#ffffff', 'transparent');   // bụng
      spPath(ctx, 'M2.4 -4 L2.2 -6.4 L3.9 -4.6 Z', color);            // tai
      spEllipse(ctx, 2.9, -2.8, 2, 1.8, color, '#fde68a');
      spDot(ctx, 3.6, -3.3, 0.5, '#0b1220'); spDot(ctx, 3.75, -3.45, 0.16, '#ffffff'); spDot(ctx, 4.85, -2.5, 0.38, '#1f2937');
      spEllipse(ctx, 4.4, 0, 1, 1, '#d97706', '#fde68a'); spEllipse(ctx, 4.4, -0.8, 1.15, 0.55, '#78350f', '#b45309');
      spPath(ctx, 'M1.2 -.8 Q2.4 1.4 4.2 .5', null, color, 1);        // tay ôm quả
    },
    svgBody(o) {
      const oval = (cx, cy, rx, ry, part) => spBodyPath(o, spOval(cx, cy, rx, ry), part);
      return '<g transform="translate(-3 1.4)"><g class="sp-tail"><g transform="translate(3 -1.4)">' + spBodyPath(o, SP_SQ_TAIL, 'abd')
        + spD(SP_SQ_STRIPE, null, 'rgba(255,243,199,.75)', .8) + '</g></g></g>'
        + spBodyPath(o, SP_SQ_BODY, 'abd') + oval(-2, 1.1, 1.8, 1.7, 'abd') + spD(spOval(.8, .6, 1.1, 1.6), '#fde68a', null)
        + '<path d="M2.4 -4 L2.2 -6.4 L3.9 -4.6 Z"' + spPaint(o, 'head') + '/>' + oval(2.9, -2.8, 2, 1.8, 'head')
        + spC(3.6, -3.3, .5, '#0b1220') + spC(3.75, -3.45, .16, '#fff') + spC(4.85, -2.5, .38, '#1f2937')
        + '<g class="sp-acorn">' + spD(spOval(4.4, 0, 1, 1), '#d97706', null) + spD(spOval(4.4, -.8, 1.15, .55), '#78350f', null) + '</g>'
        + spD('M1.2 -.8 Q2.4 1.4 4.2 .5', null, o.headFill || '#d6a15c', 1);
    },
  },

  // Mèo (nhìn ngang): 4 chân bước, đuôi dựng ve vẩy
  cat: {
    name: 'Mèo con', desc: 'Đuôi ve vẩy', gait: 'paws', side: true,
    leg: { width: 1.4, tibWidth: 1.2, tib: '#fbcfe8', joint: 'none' },
    canvasBody(ctx, color, t) {
      ctx.save(); ctx.translate(-4.2, -.4); ctx.rotate(Math.sin(t / 350) * 0.25);
      spPath(ctx, SP_CAT_TAIL, null, color, 1.3); spDot(ctx, -2.8, -4.2, 0.7, '#e2e8f0');
      ctx.restore();
      spPath(ctx, SP_CAT_BODY, spShadeAt(ctx, color, -1, -.4, 3.8, '#e2e8f0'));
      [[2, 3.2], [3.9, 5]].forEach(([a, b]) => spPath(ctx, 'M' + a + ' -3.6 L' + (a + .1) + ' -6 L' + b + ' -4.4 Z', color));
      spEllipse(ctx, 3.4, -2.6, 2.2, 2, color, '#e2e8f0');
      spEllipse(ctx, 4.3, -3, 0.55, 0.6, '#a3e635', '#ecfccb', 'transparent'); spPath(ctx, 'M4.4 -3.5 V-2.5', null, '#0b1220', 0.28);
      spDot(ctx, 5.55, -2.2, 0.35, '#f9a8d4');
      spPath(ctx, 'M4.9 -1.7 L7 -2.1 M4.9 -1.5 L6.8 -.8', null, 'rgba(255,255,255,.85)', 0.22);
    },
    svgBody(o) {
      const tail = o.abdFill || '#7dd3c8';
      const ear = (a, b) => '<path d="M' + a + ' -3.6 L' + (a + .1) + ' -6 L' + b + ' -4.4 Z"' + spPaint(o, 'head') + '/>';
      return '<g transform="translate(-4.2 -.4)"><g class="sp-cat-tail">' + spD(SP_CAT_TAIL, null, tail, 1.3) + spC(-2.8, -4.2, .7, '#e2e8f0') + '</g></g>'
        + spBodyPath(o, SP_CAT_BODY, 'abd') + ear(2, 3.2) + ear(3.9, 5) + spBodyPath(o, spOval(3.4, -2.6, 2.2, 2), 'head')
        + spD(spOval(4.3, -3, .55, .6), '#a3e635', null) + spD('M4.4 -3.5 V-2.5', null, '#0b1220', .28) + spC(5.55, -2.2, .35, '#f9a8d4')
        + spD('M4.9 -1.7 L7 -2.1 M4.9 -1.5 L6.8 -.8', null, 'rgba(255,255,255,.85)', .22);
    },
  },

  // Ong: 2 đôi cánh dang rộng rung nhanh, eo thắt, bụng sọc có ngòi
  bee: {
    name: 'Ong mật', desc: 'Cánh bay vù vù', gait: 'tiny',
    leg: { width: 0.6, tibWidth: 0.5, tib: '#475569', joint: 'none' },
    canvasBody(ctx, color, t) {
      const fl = Math.sin(t / 24) * 0.3;
      spPath(ctx, 'M-6.3 -.5 L-8 0 L-6.3 .5 Z', '#1f2937', null);
      spPath(ctx, SP_BEE_ABD, spShadeAt(ctx, color, -3.5, 0, 3.2, '#fef08a'));
      ctx.save(); ctx.clip(new Path2D(SP_BEE_ABD)); ctx.fillStyle = 'rgba(15,23,42,.85)';
      [-2.8, -4.9].forEach(x => ctx.fillRect(x, -3, 1, 6)); ctx.restore();
      spEllipse(ctx, 0.9, 0, 1.7, 1.8, color, '#fef08a');
      spEllipse(ctx, 3.4, 0, 1.6, 1.8, '#1f2937', '#94a3b8');
      [-1, 1].forEach(s => {
        spDot(ctx, 3.9, s * 0.95, 0.65, '#ffffff'); spDot(ctx, 4.15, s * 0.95, 0.32, '#0b1220');
        spPath(ctx, 'M4.5 ' + s * .6 + ' Q5.8 ' + s * .7 + ' 6.2 ' + s * 2.2, null, '#e2e8f0', 0.35);
        spDot(ctx, 6.2, s * 2.2, 0.35, '#e2e8f0');
        ctx.save(); ctx.translate(0.9, s * 1.1); ctx.rotate(s * fl);
        spPath(ctx, SP_WING_B(s), 'rgba(226,240,255,.45)', 'rgba(255,255,255,.85)', 0.3);
        spPath(ctx, SP_WING_F(s), 'rgba(226,240,255,.55)', 'rgba(255,255,255,.9)', 0.3);
        ctx.restore();
      });
    },
    svgBody(o) {
      const band = x => spD('M' + x + ' -2.3 Q' + (x - .5) + ' 0 ' + x + ' 2.3 L' + (x + .9) + ' 2.4 Q' + (x + .4) + ' 0 ' + (x + .9) + ' -2.4 Z', 'rgba(15,23,42,.85)', null);
      const face = s => spC(3.9, s * .95, .65, '#fff') + spC(4.15, s * .95, .32, '#0b1220')
        + spD('M4.5 ' + s * .6 + ' Q5.8 ' + s * .7 + ' 6.2 ' + s * 2.2, null, '#e2e8f0', .35) + spC(6.2, s * 2.2, .35, '#e2e8f0');
      const wing = s => '<g transform="translate(.9 ' + s * 1.1 + ')"><g class="' + (s < 0 ? 'sp-bwL2' : 'sp-bwR2') + '">'
        + '<path class="sp-bee-wing" d="' + SP_WING_B(s) + '"/><path class="sp-bee-wing" d="' + SP_WING_F(s) + '"/></g></g>';
      return spD('M-6.3 -.5 L-8 0 L-6.3 .5 Z', '#1f2937', null) + spBodyPath(o, SP_BEE_ABD, 'abd') + band(-2.8) + band(-4.9)
        + '<ellipse cx=".9" cy="0" rx="1.7" ry="1.8"' + spPaint(o, 'head') + '/><ellipse cx=".9" cy="0" rx="1.7" ry="1.8" class="sp-sh"/>'
        + spD(spOval(3.4, 0, 1.6, 1.8), '#1f2937') + face(-1) + face(1) + wing(-1) + wing(1);
    },
  },

  // Chuồn chuồn: 4 cánh dài, mắt to, đuôi đốt thon
  dragonfly: {
    name: 'Chuồn chuồn', desc: 'Bốn cánh bay', gait: 'none',
    leg: { width: 0.5, tibWidth: 0.4, tib: '#a5f3fc', joint: 'none' },
    canvasBody(ctx, color, t) {
      const flap = Math.sin(t / 28) * 0.14;
      [0, 1, 2, 3, 4, 5].forEach(i => spEllipse(ctx, -1.4 - i * 1.45, 0, 0.9, 0.85 - i * 0.07, color, '#ecfeff'));
      [-1, 1].forEach(s => SP_DF_WINGS.forEach(([x, d], n) => {
        ctx.save(); ctx.translate(x, s * 0.7); ctx.rotate(s * (n ? -flap : flap));
        spPath(ctx, d(s), 'rgba(207,250,254,.45)', 'rgba(255,255,255,.9)', 0.25);
        ctx.restore();
      }));
      spEllipse(ctx, 0.8, 0, 1.9, 1.3, color, '#ecfeff');
      [-1, 1].forEach(s => { spEllipse(ctx, 3.1, s * 0.9, 1.15, 1.1, '#10b981', '#d1fae5'); spDot(ctx, 3.5, s * 1.05, 0.4, '#06121f'); });
    },
    svgBody(o) {
      let tail = '';
      for (let i = 0; i < 6; i++) tail += spBodyPath(o, spOval(-1.4 - i * 1.45, 0, .9, .85 - i * .07), 'abd');
      const wings = s => SP_DF_WINGS.map(([x, d], n) => '<g transform="translate(' + x + ' ' + s * .7 + ')"><g class="'
        + ((s < 0) !== (n === 1) ? 'sp-bwL2' : 'sp-bwR2') + '"><path class="sp-bee-wing" d="' + d(s) + '"/></g></g>').join('');
      const eye = s => spD(spOval(3.1, s * .9, 1.15, 1.1), '#10b981') + spC(3.5, s * 1.05, .4, '#06121f');
      return tail + wings(-1) + wings(1) + spBodyPath(o, spOval(.8, 0, 1.9, 1.3), 'head') + eye(-1) + eye(1);
    },
  },

  // Chim hạc (nhìn ngang): cổ dài, mỏ nhọn, mào đỏ, cánh vỗ, chân duỗi ra sau
  crane: {
    name: 'Chim hạc', desc: 'Sải cánh bay', gait: 'none', side: true,
    leg: { width: 0.5, tibWidth: 0.4, tib: '#fda4af', joint: 'none' },
    canvasBody(ctx, color, t) {
      const flap = Math.sin(t / 170);
      const wing = (fill, x) => {
        ctx.save(); ctx.translate(x, -0.6); ctx.scale(1, 0.25 + flap * 0.85);
        spPath(ctx, SP_CRANE_WING, fill); spPath(ctx, SP_CRANE_TIP, '#1f2937', null);
        ctx.restore();
      };
      wing('#cbd5e1', 0.9);                                        // cánh phía xa
      spPath(ctx, SP_CRANE_LEGS, null, '#fb7185', 0.45);
      spPath(ctx, SP_CRANE_TAIL, '#1f2937', null);
      spPath(ctx, SP_CRANE_NECK, null, color, 1.2);
      spPath(ctx, SP_CRANE_BODY, spShadeAt(ctx, color, -0.8, 0, 3.4));
      spEllipse(ctx, 6.2, -3.9, 1.2, 1, color, '#ffffff');
      spPath(ctx, 'M7.1 -4.2 L10 -3.4 L7.1 -3.4 Z', '#fbbf24', null);
      spDot(ctx, 6.1, -4.75, 0.55, '#ef4444'); spDot(ctx, 6.5, -4, 0.28, '#0b1220');
      wing(color, 0);                                              // cánh phía gần
    },
    svgBody(o) {
      const wing = (fill, x) => '<g transform="translate(' + x + ' -.6)"><g class="sp-crane-wing"><path d="' + SP_CRANE_WING + '"' + fill + '/>' + spD(SP_CRANE_TIP, '#1f2937', null) + '</g></g>';
      return wing(' fill="#cbd5e1"', .9) + spD(SP_CRANE_LEGS, null, '#fb7185', .45) + spD(SP_CRANE_TAIL, '#1f2937', null)
        + spD(SP_CRANE_NECK, null, o.headFill || '#e2e8f0', 1.2) + spBodyPath(o, SP_CRANE_BODY, 'abd')
        + spBodyPath(o, spOval(6.2, -3.9, 1.2, 1), 'head') + spD('M7.1 -4.2 L10 -3.4 L7.1 -3.4 Z', '#fbbf24', null)
        + spC(6.1, -4.75, .55, '#ef4444') + spC(6.5, -4, .28, '#0b1220') + wing(spPaint(o, 'abd'), 0);
    },
  },
};
// ===== Bộ hình cho trader =====
// Mỗi con là danh sách mảnh [d, fill, stroke, width, anim] dùng chung cho canvas và SVG.
// fill/stroke 'B' = màu thân (đổi theo ngữ cảnh). anim = [kiểu, x, y] với (x,y) là tâm quay.
const SP_ANIM = {                       // kiểu: [chu kỳ ms, biến đổi theo v = -1..1]
  wag:  [260, v => ({ r: v * 14 })],
  flap: [200, v => ({ sy: 0.25 + v * 0.85 })],
  head: [330, v => ({ r: v * 7 })],
  swipe:[220, v => ({ r: v * 28 })],
  puff: [90,  v => ({ sx: 1 + v * 0.3 })],
  blink:[420, v => ({ sy: v > 0.9 ? 0.15 : 1 })],
  spout:[380, v => ({ sy: 0.8 + v * 0.35 })],
};
function spTrade(name, desc, o) {
  const edge = 'rgba(236,254,255,.75)';
  const norm = p => ({ d: p[0], fill: p[1], stroke: p[2] === undefined ? (p[1] === 'B' ? edge : null) : p[2], w: p[3] || 0.45, anim: p[4] });
  const parts = o.parts.map(norm);
  return {
    name, desc, gait: o.gait || 'none', side: o.side !== false,
    leg: { width: o.legW || 1, tibWidth: (o.legW || 1) * 0.85, tib: o.tib || '#e2e8f0', joint: 'none' },
    canvasBody(ctx, color, t) {
      parts.forEach(p => {
        ctx.save();
        if (p.anim) {
          const [type, x, y] = p.anim, [period, fn] = SP_ANIM[type], q = fn(Math.sin(t / period));
          ctx.translate(x, y); ctx.rotate((q.r || 0) * Math.PI / 180); ctx.scale(q.sx || 1, q.sy || 1); ctx.translate(-x, -y);
        }
        const fill = p.fill === 'B' ? spShadeAt(ctx, color, 0, -1, 6) : p.fill;
        spPath(ctx, p.d, fill, p.stroke === 'B' ? color : p.stroke, p.w);
        ctx.restore();
      });
    },
    svgBody(opt) {
      return parts.map(p => {
        const line = p.stroke === 'B' ? (opt.abdFill || '#94a3b8') : p.stroke;
        const el = p.fill === 'B' ? spBodyPath(opt, p.d, 'abd') : spD(p.d, p.fill, line, p.w);
        if (!p.anim) return el;
        const [type, x, y] = p.anim;
        return '<g transform="translate(' + x + ' ' + y + ')"><g class="sp-a-' + type + '"><g transform="translate(' + -x + ' ' + -y + ')">' + el + '</g></g></g>';
      }).join('');
    },
  };
}
const spR = (cx, cy, r) => spOval(cx, cy, r, r);
const spEye = (x, y, r = 0.5) => [[spR(x, y, r), '#ffffff'], [spR(x + r * 0.3, y, r * 0.6), '#06121f']];

Object.assign(SP_SKINS, {
  bull: spTrade('Bò tót', 'Thị trường tăng', { gait: 'paws', legW: 1.6, tib: '#475569', parts: [
    ['M-4.6 -1.4 C-6.6 -2 -6.6 .8 -7.6 1.8', null, 'B', 0.6, ['wag', -4.6, -1.4]],
    [spR(-7.6, 2.1, 0.6), '#1f2937', null, 0.45, ['wag', -4.6, -1.4]],
    ['M-4.8 .2 C-5 -2.4 -2.6 -2.6 -.8 -2.4 C.6 -4.4 3.4 -3.8 3.6 -1 C3.8 1.6 1.4 2.4 -1 2 C-3.6 2.6 -4.7 2 -4.8 .2 Z', 'B'],
    ['M2.6 -2.8 C4.4 -3.4 6.2 -2 6.6 .4 C6.9 1.8 5.4 2.4 4.4 1.6 C3 .6 2 -1.2 2.6 -2.8 Z', 'B', undefined, 0.45, ['head', 3, -1.5]],
    ['M4.2 -2.8 C5.6 -3 7 -3.4 7.2 -5.4 C8.2 -3.6 7.2 -1.8 5 -1.8 Z', '#fef3c7', '#a16207', 0.25, ['head', 3, -1.5]],
    [spOval(6, .9, .9, .8), '#fda4af', null, 0.45, ['head', 3, -1.5]],
    [spR(5, -1, 0.42), '#ef4444', null, 0.45, ['head', 3, -1.5]],
    ['M4.2 -1.9 L5.6 -1.4', null, '#06121f', 0.35, ['head', 3, -1.5]],
  ] }),
  bear: spTrade('Gấu', 'Thị trường giảm', { gait: 'paws', legW: 2, tib: '#a8a29e', parts: [
    [spR(-5.2, -.8, 0.9), 'B'],
    ['M-5.2 .4 C-5.4 -3.2 -2 -4.2 .6 -3 C2.8 -3 4 -1 3.2 .8 C2.4 2.8 -4.8 3.4 -5.2 .4 Z', 'B'],
    [spR(2.8, -4.4, 0.85), 'B'], [spR(4.4, -2.6, 2.2), 'B'], [spR(4.9, -4.5, 0.85), 'B'],
    [spOval(6.2, -1.9, 1.2, .95), '#e7d3b8'], [spR(7.1, -2.2, 0.42), '#1f2937'], ...spEye(5, -3.2, 0.45),
    ['M2 -.4 C3.6 -.2 5 .2 5.8 1.2', null, 'B', 1.7, ['swipe', 2, -.4]],
    ['M5.7 .8 L7 1 M5.7 1.3 L6.8 1.9 M5.4 1.6 L6.1 2.7', null, '#f8fafc', 0.3, ['swipe', 2, -.4]],
  ] }),
  eagle: spTrade('Đại bàng', 'Sải cánh săn điểm vào', { parts: [
    ['M.8 -.6 C0 -4 -2.6 -6.6 -6.6 -7 L-5.2 -5.8 L-6.4 -5 L-4.8 -4.2 L-5.4 -3 C-3.4 -2 -2.4 -.6 -1.6 .2 Z', '#78350f', null, 0.45, ['flap', .4, -.4]],
    ['M-3.6 -.2 L-7.4 -.8 L-6.8 .5 L-7.4 1.8 L-3.4 1 Z', '#f8fafc'],
    ['M-4 .2 C-2.8 -1.8 1.4 -2 3.4 -1.2 C3.8 .6 1.4 1.8 -.8 1.8 C-2.4 1.8 -3.4 1.2 -4 .2 Z', 'B'],
    ['M-.6 1.6 L-1 3 L-.2 3.4 M-1 3 L-1.8 3.4', null, '#facc15', 0.45],
    [spR(3.8, -1.5, 1.5), '#f8fafc', '#cbd5e1', 0.3],
    ['M4.9 -2.3 C6.6 -2.2 7.2 -1.2 6.6 .1 C6.4 -.8 5.8 -.8 4.9 -.7 Z', '#facc15', '#a16207', 0.2],
    ...spEye(4.4, -1.9, 0.42), ['M3.7 -2.6 L5.1 -2.2', null, '#78350f', 0.35],
    ['M1.8 -.4 C1.4 -3.6 -1 -6.4 -4.8 -7.4 L-3.6 -6 L-4.8 -5.4 L-3.2 -4.6 L-4 -3.4 C-2.4 -2.6 -1.2 -.6 -.6 .4 Z', 'B', undefined, 0.45, ['flap', .6, -.2]],
  ] }),
  shark: spTrade('Cá mập', 'Dòng tiền lớn', { parts: [
    ['M-4.6 0 L-8.6 -3.6 C-7.6 -1.4 -7.2 -.6 -7 0 C-7.2 .8 -7.4 1.6 -8 2.6 L-4.6 .8 Z', 'B', undefined, 0.45, ['wag', -4.6, .3]],
    ['M-1.4 -1.8 L-1.6 -5.2 C.2 -4.2 1.4 -3 2 -1.8 Z', 'B'],
    ['M-5.2 .2 C-2.8 -2.4 3.6 -3 7.6 -.2 C5 2.4 -1.6 2.8 -5.2 .2 Z', 'B'],
    ['M-3 1.3 C0 .9 4 .8 7.2 .2 C4.6 2.2 0 2.6 -3 1.3 Z', '#f1f5f9'],
    ['M3.6 1 L6.8 .5', null, '#0f172a', 0.4], ['M4 1 L4.4 1.6 L4.8 .9 L5.2 1.5 L5.6 .8 L6 1.3 L6.4 .7', null, '#ffffff', 0.25],
    ['M1.8 -1 C1.4 -.4 1.4 .2 1.8 .8 M.8 -1 C.4 -.4 .4 .2 .8 .8', null, 'rgba(5,13,24,.45)', 0.3],
    ...spEye(4.8, -.8, 0.5),
    ['M.6 1.2 L-1.4 4.2 C.4 3.8 2 2.8 2.8 1.4 Z', 'B'],
  ] }),
  whale: spTrade('Cá voi', 'Cá voi gom hàng', { parts: [
    ['M2.8 -3 C2.8 -5 1.4 -5.8 .4 -5 M2.8 -3 C2.8 -5.4 4.2 -6.2 5.2 -5.2 M2.8 -3 L2.8 -5.8', null, '#7dd3fc', 0.5, ['spout', 2.8, -3]],
    ['M-5 -.4 C-6.4 -1 -6.6 -2.6 -8.4 -3.4 C-6.6 -4 -5.8 -3 -5.6 -2.4 C-5.4 -3.4 -4.6 -4.2 -3.2 -3.8 C-4.6 -2.8 -4.2 -1.4 -3.6 -.4 Z', 'B', undefined, 0.45, ['wag', -4.4, 0]],
    ['M-5.4 0 C-3.6 -2 -1 -3.6 3 -3.2 C6.4 -2.8 7.6 -.6 7 1.2 C6 3.4 -.6 3.6 -3 2 C-4.2 1.4 -5 .8 -5.4 0 Z', 'B'],
    ['M-1.8 2.6 C1 2 4.6 1.8 7 1 C6 3.4 1 3.6 -1.8 2.6 Z', '#e0f2fe'],
    ['M3.4 1.3 Q5.2 1.9 6.9 .8', null, '#0f172a', 0.35], ['M.4 2.6 L4 2.5 M1 3 L3.6 3', null, 'rgba(15,23,42,.4)', 0.2],
    ...spEye(4.6, -.2, 0.55),
    ['M1 1.4 C.8 3 -.4 4 -1.8 4 C-1 2.8 -.8 2 -.4 1.2 Z', 'B'],
  ] }),
  cheetah: spTrade('Báo săn', 'Lướt sóng nhanh', { gait: 'paws', legW: 1.2, tib: '#fef3c7', parts: [
    ['M-4.4 -.8 C-6.8 -.6 -7.4 -2.2 -9.2 -2.8', null, 'B', 1, ['wag', -4.4, -.8]],
    [spR(-9.2, -2.8, 0.6), '#1f2937', null, 0.45, ['wag', -4.4, -.8]],
    ['M-4.8 0 C-4.8 -2 -2.4 -2.2 -.8 -1.4 C.6 -2.6 3.2 -2.2 3.4 -.4 C3.4 1.8 1 2.2 -.4 1.2 C-2 .8 -3.2 2.4 -4.2 1.8 Z', 'B'],
    ['M3.4 -3.6 L3.6 -5 L4.8 -4 Z', 'B'], [spOval(4.4, -2.5, 1.8, 1.6), 'B'],
    [spOval(5.6, -2, .9, .7), '#fef3c7'], [spR(6.4, -2.3, 0.32), '#1f2937'], ...spEye(4.9, -3, 0.45),
    ['M5 -2.6 Q4.8 -1.8 5.5 -1.2', null, '#1f2937', 0.3],
    [spR(-3.6, -.2, .4) + spR(-2.4, -1, .35) + spR(-2.2, .6, .4) + spR(-.8, -.4, .35) + spR(.8, -1.2, .4) + spR(1.2, .4, .35) + spR(2.4, -.4, .3), '#1f2937'],
  ] }),
  owl: spTrade('Cú mèo', 'Kiên nhẫn phân tích', { parts: [
    ['M-1.6 4 L-1.8 5.4 M-1.6 4 L-.8 5.2 M1.6 4 L1.8 5.4 M1.6 4 L.8 5.2', null, '#fbbf24', 0.5],
    ['M-4 -6 L-2 -4.6 C-.6 -5.2 .6 -5.2 2 -4.6 L4 -6 C4.4 -3.6 4.6 -1 4 1.4 C3.2 5.6 -3.2 5.6 -4 1.4 C-4.6 -1 -4.4 -3.6 -4 -6 Z', 'B'],
    [spOval(0, 2, 2.2, 2.4), '#fef3c7'], ['M-1 1.2 l.5 .5 l.5 -.5 M0 2.6 l.5 .5 l.5 -.5 M-1.4 2.8 l.5 .5 l.5 -.5', null, '#a16207', 0.25],
    ['M-3.8 -.6 C-5.4 1 -4.8 3.2 -2.6 3.8 C-2.6 2.2 -2.8 .8 -3.8 -.6 Z', 'B'], ['M3.8 -.6 C5.4 1 4.8 3.2 2.6 3.8 C2.6 2.2 2.8 .8 3.8 -.6 Z', 'B'],
    [spR(-1.7, -2.4, 1.7) + spR(1.7, -2.4, 1.7), '#fef3c7', '#a16207', 0.25],
    [spR(-1.7, -2.4, 1.05) + spR(1.7, -2.4, 1.05), '#f59e0b', null, 0.45, ['blink', 0, -2.4]],
    [spR(-1.7, -2.4, .55) + spR(1.7, -2.4, .55), '#06121f', null, 0.45, ['blink', 0, -2.4]],
    ['M-.7 -1.4 L.7 -1.4 L0 .3 Z', '#fbbf24', '#a16207', 0.2],
  ] }),
  turtle: spTrade('Rùa', 'Nắm giữ dài hạn', { gait: 'paws', legW: 1.9, tib: '#86efac', parts: [
    ['M-4.8 1.2 L-6.8 2 L-4.4 2.2 Z', '#4ade80'],
    ['M3 1 C4 .8 4.2 -1.6 5.8 -1.8 C7.6 -1.9 7.8 .4 6.4 .8 C5 1 4.8 2.2 3.2 2.2 Z', '#4ade80', '#dcfce7', 0.3, ['head', 3, 1.5]],
    ...spEye(6.5, -.8, 0.45).map(p => [p[0], p[1], null, 0.45, ['head', 3, 1.5]]),
    ['M-5.2 1.8 C-5 -2.6 -2.6 -4.4 -.4 -4.4 C2.2 -4.4 4.2 -2 4.2 1.8 Z', 'B'],
    ['M-2.4 -2.8 L.8 -2.8 L2 -.8 L.6 1 L-2.2 1 L-3.6 -.8 Z M-2.4 -2.8 L-3.2 -3.4 M.8 -2.8 L1.8 -3.4 M2 -.8 L3.8 -.6 M-3.6 -.8 L-5 -.4 M.6 1 L1.2 1.8 M-2.2 1 L-2.8 1.8', null, 'rgba(5,13,24,.45)', 0.4],
    [spOval(-.5, 1.9, 4.9, .6), '#fde68a'],
  ] }),
  rocket: spTrade('Tên lửa', 'Giá phóng mạnh', { side: false, parts: [
    ['M-4.2 -1.4 C-6 -2 -8 -.8 -10 0 C-8 .8 -6 2 -4.2 1.4 Z', '#fb923c', null, 0.45, ['puff', -4.2, 0]],
    ['M-4.2 -.8 C-5.4 -.9 -6.4 -.3 -7.4 0 C-6.4 .3 -5.4 .9 -4.2 .8 Z', '#fef08a', null, 0.45, ['puff', -4.2, 0]],
    ['M-1.6 -2 L-5.2 -4.6 L-4.2 -1.4 Z', '#ef4444', '#fecaca', 0.3], ['M-1.6 2 L-5.2 4.6 L-4.2 1.4 Z', '#ef4444', '#fecaca', 0.3],
    ['M-4.4 -1.8 C-1 -3 4 -2.8 7 0 C4 2.8 -1 3 -4.4 1.8 Z', 'B'],
    ['M4.6 -1.7 C5.6 -1.2 6.4 -.6 7 0 C6.4 .6 5.6 1.2 4.6 1.7 Z', '#ef4444'],
    [spR(1.6, 0, 1.25), '#67e8f9', '#f8fafc', 0.5], [spR(1.2, -.4, .35), '#ffffff'],
  ] }),
});

function spActiveSkinId() { return spAutoSkin || (SP_SKINS[spOptions.skin] ? spOptions.skin : 'classic'); }
function spSkin(id) { return SP_SKINS[id] || SP_SKINS[spActiveSkinId()]; }

// 'buy' | 'sell' | null. Ưu tiên giá trị đặt tay, không có thì đọc #spiderWebFx (lớp sp-sell = lệnh bán)
function spTradeState() {
  if (spForcedState !== undefined) return spForcedState;
  const fx = document.getElementById('spiderWebFx');
  if (!fx) return null;
  return fx.classList.contains('sp-sell') ? 'sell' : 'buy';
}
// Gọi từ spider-chart.js: spSetTradeState('buy' | 'sell' | null). Gọi không tham số để quay về tự dò.
function spSetTradeState(state) {
  spForcedState = state;
  spSyncAutoSkin();
}
function spSyncAutoSkin() {
  const next = spOptions.auto ? SP_AUTO_SKINS[spTradeState()] || null : null;
  if (next === spAutoSkin) return;
  spAutoSkin = next;
  spApplyOptions();
}
function spWatchTradeState() {
  new MutationObserver(spSyncAutoSkin).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'id'] });
  spSyncAutoSkin();
}

// ---------- Nhện canvas (radar, tuần tra, hiệu ứng) ----------
function spDrawMiniSpider(ctx, x, y, r, color, phase = 0, heading = 0, curl = 0, skinId) {
  const skin = spSkin(skinId), L = skin.leg, k = r / 5.2 * (skinId ? 1 : spSize());
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading); ctx.scale(k, k);
  if (skin.side) {
    const m = ctx.getTransform(), n = spUprightMatrix(m, m.a < -0.01 * Math.hypot(m.a, m.b) ? -1 : 1);
    if (n) ctx.transform(...n, 0, 0);
  }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, 10);
  halo.addColorStop(0, color + '55'); halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
  if (skin.gait === 'hop') ctx.translate(0, -Math.max(0, Math.sin(phase)) * 1.2 * (1 - curl));
  for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
    const side = sideIndex === 0 ? (skin.side ? -1 : 1) : (skin.side ? 1 : -1);   // chân xa vẽ trước
    for (let i = 0; i < 4; i++) {
      const ph = spLegPhase(skinId, i, side, phase), ls = 1 - 0.5 * curl;
      const raw = SP_GAITS[skin.gait || 'spider'](i, side, Math.sin(ph) * 0.48, Math.max(0, Math.cos(ph)) * 0.5 + curl * 3.75);
      if (!raw) continue;
      // curl: co chân về phía gốc
      const [hx, hy, mx, my, kx, ky, fx, fy] = raw.map((v, n) => raw[n % 2] + (v - raw[n % 2]) * ls);
      ctx.strokeStyle = color; ctx.lineWidth = L.width;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(mx, my); ctx.lineTo(kx, ky); ctx.stroke();
      ctx.strokeStyle = L.tib; ctx.lineWidth = L.tibWidth;
      ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
      if (L.joint === 'bolt') { spDot(ctx, kx, ky, 0.85, '#e2e8f0'); spDot(ctx, kx, ky, 0.35, '#334155'); }
      else if (L.joint === 'led') { spDot(ctx, kx, ky, 0.65, '#22d3ee'); spDot(ctx, fx, fy, 0.45, '#f472b6'); }
      else if (L.joint === 'dot') spDot(ctx, kx, ky, 0.5, '#ecfeff');
    }
  }
  skin.canvasBody(ctx, color, performance.now());
  ctx.restore();
}

// ---------- Nhện SVG (nhện Entry, nhện pivot, nhện bắn tơ) ----------
function spEnsureSpiderAssets() {
  if (document.getElementById('spSpiderDefs')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = '<svg id="spSpiderDefs" width="0" height="0" style="position:absolute;pointer-events:none" aria-hidden="true"><defs><radialGradient id="spShade" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#020a14" stop-opacity=".6"/></radialGradient></defs></svg>';
  document.body.appendChild(wrap.firstChild);
  spSkinCss();
}
function spSpiderMarkup(o = {}) {
  const f = n => n.toFixed(2);
  let fem = '', tib = '';
  const legAttr = o.legStroke ? ' class="sp-fem" fill="none" stroke="' + o.legStroke + '" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"' : ' class="sp-shot-legs"';
  for (let i = 0; i < 8; i++) {
    const side = i < 4 ? 1 : -1, k = i % 4;
    const g = spLegGeom(k, side, spSkin().gait === 'hop' ? 0 : (k % 2 ? 1 : -1) * 0.15 * side);
    fem += '<path' + legAttr + ' d="M' + g[0] + ' ' + g[1] + ' L' + f(g[2]) + ' ' + f(g[3]) + ' L' + f(g[4]) + ' ' + f(g[5]) + '"/>';
    tib += '<path class="sp-tibx" d="M' + f(g[4]) + ' ' + f(g[5]) + ' L' + f(g[6]) + ' ' + f(g[7]) + '"/>';
  }
  return '<g class="sp-upright"><g class="sp-size" transform="scale(' + spSize() + ')">' + fem + tib + '<g class="sp-skin-body">' + spSkin().svgBody(o) + '</g></g></g>';
}
function spSpiderParts(g) {
  spEnsureSpiderAssets();
  g.innerHTML = spSpiderMarkup();
  return { legs: [...g.querySelectorAll('.sp-shot-legs')], tibs: [...g.querySelectorAll('.sp-tibx')] };
}
function spSvgLegs(legs, tibs, phase, amp, moving) {
  for (let i = 0; i < 8; i++) {
    const side = i < 4 ? 1 : -1, k = i % 4, ph = spLegPhase(undefined, k, side, phase);
    const g = spLegGeom(k, side, Math.sin(ph) * amp, moving ? Math.max(0, Math.cos(ph)) * 0.5 : 0);
    legs[i].setAttribute('d', 'M' + g[0] + ' ' + g[1] + ' L' + g[2].toFixed(2) + ' ' + g[3].toFixed(2) + ' L' + g[4].toFixed(2) + ' ' + g[5].toFixed(2));
    tibs[i].setAttribute('d', 'M' + g[4].toFixed(2) + ' ' + g[5].toFixed(2) + ' L' + g[6].toFixed(2) + ' ' + g[7].toFixed(2));
  }
}

// Con nhìn ngang: khử góc xoay của nhóm cha để luôn đứng thẳng, chỉ lật trái/phải
function spKeepUpright() {
  const side = !!spSkin().side;
  document.querySelectorAll('.sp-upright').forEach(el => {
    if (!side) { el.removeAttribute('transform'); return; }
    const m = el.parentNode.getScreenCTM();
    if (!m) return;
    const len = Math.hypot(m.a, m.b);
    if (Math.abs(m.a) > 0.1 * len) el.dataset.flip = m.a < 0 ? -1 : 1;   // đi thẳng đứng thì giữ hướng cũ
    const n = spUprightMatrix(m, +(el.dataset.flip || 1));
    if (n) el.setAttribute('transform', 'matrix(' + n.map(v => v.toFixed(4)).join(' ') + ' 0 0)');
  });
}
let spUprightRaf = 0;
function spWatchUpright() {
  cancelAnimationFrame(spUprightRaf);
  const tick = () => { spKeepUpright(); if (spSkin().side) spUprightRaf = requestAnimationFrame(tick); };
  spUprightRaf = requestAnimationFrame(tick);
}

// ---------- CSS theo mẫu ----------
function spSkinCss() {
  if (document.getElementById('spSpiderStyle')) return;
  const mech = 'html[data-sp-skin="mech"] ', robot = 'html[data-sp-skin="robot"] ';
  const crab = 'html[data-sp-skin="crab"] ', beetle = 'html[data-sp-skin="beetle"] ', ufo = 'html[data-sp-skin="ufo"] ';
  const st = document.createElement('style');
  st.id = 'spSpiderStyle';
  st.textContent = '.sp-sh{fill:url(#spShade);pointer-events:none}.sp-mk{fill:rgba(5,13,24,.5)}.sp-sheen{fill:rgba(255,255,255,.5)}'
    + '.sp-tibx{fill:none;stroke:#ecfeff;stroke-width:.65;stroke-linecap:round;opacity:.9}.sp-eyex{filter:drop-shadow(0 0 1.2px #fff)}'
    + '.sp-fang{fill:none;stroke:#ecfeff;stroke-width:.5;stroke-linecap:round}.sp-bodyx{stroke:rgba(236,254,255,.8);stroke-width:.55}'
    + '#spiderWebFx .sp-shot-legs{stroke-width:1.15;stroke-linejoin:round}#spiderWebFx .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 0 5px rgba(45,212,191,.8))}'
    + '#spiderWebFx.sp-sell .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 0 5px rgba(240,107,126,.85))}'
    + mech + '.sp-tibx{stroke:#cbd5e1;stroke-width:1;stroke-linecap:square}' + robot + '.sp-tibx{stroke:#67e8f9;stroke-width:.8}'
    + crab + '.sp-tibx{stroke:#ffe4e6;stroke-width:.95}' + crab + '.sp-fem{stroke-width:1.5}'
    + beetle + '.sp-tibx{stroke:#cbd5e1;stroke-width:.55}'
    + ufo + '.sp-tibx{stroke:#a5f3fc;stroke-width:.6}'
    // Animation riêng từng mẫu
    + '.sp-gear{animation:spGear 3s linear infinite}@keyframes spGear{to{transform:rotate(360deg)}}'
    + '.sp-core{animation:spCore 1.2s ease-in-out infinite alternate}@keyframes spCore{from{opacity:.45}}'
    + '.sp-scan-eye{animation:spEye 1.4s ease-in-out infinite alternate}@keyframes spEye{from{transform:translateY(-1px)}to{transform:translateY(1px)}}'
    + '.sp-prong-a{animation:spPinchA .52s ease-in-out infinite alternate}.sp-prong-b{animation:spPinchB .52s ease-in-out infinite alternate}'
    + '@keyframes spPinchA{from{transform:rotate(-3deg)}to{transform:rotate(-30deg)}}@keyframes spPinchB{from{transform:rotate(3deg)}to{transform:rotate(30deg)}}'
    + '.sp-claw-arm{stroke:#fb7185}'
    + '.sp-elyL{animation:spElyL 1.8s ease-in-out infinite alternate}.sp-elyR{animation:spElyR 1.8s ease-in-out infinite alternate}'
    + '@keyframes spElyL{to{transform:translateY(-.9px)}}@keyframes spElyR{to{transform:translateY(.9px)}}'
    + '.sp-beetle-wing{fill:rgba(226,240,255,.6);stroke:rgba(255,255,255,.7);stroke-width:.3;animation:spWing 1.8s ease-in-out infinite alternate}'
    + '@keyframes spWing{from{opacity:0}to{opacity:1}}'
    + '.sp-ufo-ring{animation:spUfoSpin 4s linear infinite}@keyframes spUfoSpin{to{transform:rotate(360deg)}}'
    + '.sp-ufo-ring circle{animation:spUfoBlink .9s ease-in-out infinite alternate}.sp-ufo-ring circle:nth-child(odd){animation-delay:.45s}'
    + '@keyframes spUfoBlink{from{opacity:.3}}'
    + '.sp-ufo-head{animation:spUfoBlink .6s ease-in-out infinite alternate}'
    // Nhện nhỏ ở đầu panel
    + mech + '#spiderScanner .spider:before{border-radius:2px;background:linear-gradient(135deg,#e2e8f0,#64748b)}'
    + mech + '#spiderScanner .spider:after{background:#fb923c;box-shadow:0 0 8px #fb923c}'
    + mech + '#spiderScanner .sp-legs i{background:#cbd5e1;height:2px}'
    + robot + '#spiderScanner .spider:before{border-radius:4px;background:linear-gradient(135deg,#cffafe,#0891b2)}'
    + robot + '#spiderScanner .spider:after{border-radius:1px;background:#22d3ee;box-shadow:0 0 8px #22d3ee}'
    + robot + '#spiderScanner .sp-legs i{background:#67e8f9}'
    + crab + '#spiderScanner .spider:before{border-radius:50% 50% 42% 42%;background:linear-gradient(135deg,#fecdd3,#e11d48);box-shadow:0 0 8px #fb7185}'
    + crab + '#spiderScanner .spider:after{background:#ffe4e6;box-shadow:0 0 8px #fb7185}'
    + crab + '#spiderScanner .sp-legs i{background:#fb7185;height:2px}'
    + beetle + '#spiderScanner .spider:before{background:radial-gradient(circle at 35% 35%,#fecaca 0 10%,#ef4444 30%,#991b1b 80%);box-shadow:0 0 8px #ef4444}'
    + beetle + '#spiderScanner .spider:after{background:#1e293b;box-shadow:0 0 6px #94a3b8}'
    + beetle + '#spiderScanner .sp-legs i{background:#f87171;height:1px}'
    + ufo + '#spiderScanner .spider:before{border-radius:50%;background:linear-gradient(135deg,#e0e7ff,#6366f1);box-shadow:0 0 8px #818cf8}'
    + ufo + '#spiderScanner .spider:after{background:#fde68a;box-shadow:0 0 8px #fde68a}'
    + ufo + '#spiderScanner .sp-legs i{background:#a5b4fc}'
    // Động vật: animation riêng
    + '.sp-puff{animation:spPuff 1s ease-in-out infinite alternate}@keyframes spPuff{from{transform:scale(.88)}to{transform:scale(1.12)}}'
    + '.sp-earL{animation:spEarL .9s ease-in-out infinite alternate}.sp-earR{animation:spEarR .9s ease-in-out infinite alternate}'
    + '@keyframes spEarL{from{transform:rotate(-14deg)}to{transform:rotate(6deg)}}@keyframes spEarR{from{transform:rotate(14deg)}to{transform:rotate(-6deg)}}'
    + '.sp-nose{transform-box:fill-box;transform-origin:center;animation:spNose .25s ease-in-out infinite alternate}@keyframes spNose{to{transform:scale(1.3)}}'
    + '.sp-tail{animation:spTail 1.2s ease-in-out infinite alternate}@keyframes spTail{from{transform:rotate(-20deg)}to{transform:rotate(20deg)}}'
    + '.sp-acorn{animation:spAcorn .7s ease-in-out infinite alternate}@keyframes spAcorn{to{transform:translateX(.5px)}}'
    + '.sp-cat-tail{animation:spCatTail .9s ease-in-out infinite alternate}@keyframes spCatTail{from{transform:rotate(-30deg)}to{transform:rotate(30deg)}}'
    + '.sp-bee-wing{fill:rgba(226,240,255,.55);stroke:rgba(255,255,255,.8);stroke-width:.3}'
    + '.sp-bwL{animation:spBwL .12s linear infinite alternate}.sp-bwR{animation:spBwR .12s linear infinite alternate}'
    + '@keyframes spBwL{from{transform:rotate(-10deg)}to{transform:rotate(-50deg)}}@keyframes spBwR{from{transform:rotate(10deg)}to{transform:rotate(50deg)}}'
    + 'html[data-sp-skin="rabbit"] .sp-tibx{stroke:#fff;stroke-width:.9}html[data-sp-skin="squirrel"] .sp-tibx{stroke:#fde68a;stroke-width:.8}'
    + 'html[data-sp-skin="cat"] .sp-tibx{stroke:#fbcfe8;stroke-width:.8}html[data-sp-skin="bee"] .sp-tibx{stroke:#fde68a;stroke-width:.5}'
    + 'html[data-sp-skin="rabbit"] #spiderScanner .spider:before{border-radius:50%;background:linear-gradient(135deg,#fff,#cbd5e1)}'
    + 'html[data-sp-skin="rabbit"] #spiderScanner .spider:after{background:#f9a8d4;box-shadow:0 0 8px #f9a8d4}html[data-sp-skin="rabbit"] #spiderScanner .sp-legs i{background:#e2e8f0}'
    + 'html[data-sp-skin="squirrel"] #spiderScanner .spider:before{background:linear-gradient(135deg,#fdba74,#9a3412)}'
    + 'html[data-sp-skin="squirrel"] #spiderScanner .spider:after{background:#fde68a;box-shadow:0 0 8px #fb923c}html[data-sp-skin="squirrel"] #spiderScanner .sp-legs i{background:#fdba74}'
    + 'html[data-sp-skin="cat"] #spiderScanner .spider:before{background:linear-gradient(135deg,#e2e8f0,#64748b)}'
    + 'html[data-sp-skin="cat"] #spiderScanner .spider:after{background:#a3e635;box-shadow:0 0 8px #a3e635}html[data-sp-skin="cat"] #spiderScanner .sp-legs i{background:#fbcfe8}'
    + 'html[data-sp-skin="bee"] #spiderScanner .spider:before{background:repeating-linear-gradient(90deg,#fde047 0 3px,#1f2937 3px 5px);box-shadow:0 0 8px #facc15}'
    + 'html[data-sp-skin="bee"] #spiderScanner .spider:after{background:#1f2937;box-shadow:0 0 6px #fde047}html[data-sp-skin="bee"] #spiderScanner .sp-legs i{background:#fde047;height:1px}'
    // Độ dày chân + cánh bay của từng loài
    + Object.entries(SP_SKINS).filter(([, v]) => v.gait).map(([id, v]) =>
      'html[data-sp-skin="' + id + '"] :is(.sp-shot-legs,.sp-fem){stroke-width:' + v.leg.width + '!important}'
      + 'html[data-sp-skin="' + id + '"] .sp-tibx{stroke:' + v.leg.tib + ';stroke-width:' + v.leg.tibWidth + '}'
      + 'html[data-sp-skin="' + id + '"] #spiderScanner .sp-legs{display:none}').join('')
    + '.sp-bwL2{animation:spBwL2 .09s linear infinite alternate}.sp-bwR2{animation:spBwR2 .09s linear infinite alternate}'
    + '@keyframes spBwL2{from{transform:rotate(-17deg)}to{transform:rotate(17deg)}}@keyframes spBwR2{from{transform:rotate(17deg)}to{transform:rotate(-17deg)}}'
    + '.sp-crane-wing{animation:spCrane .53s ease-in-out infinite alternate}@keyframes spCrane{from{transform:scaleY(1.1)}to{transform:scaleY(-.6)}}'
    + 'html[data-sp-skin="dragonfly"] #spiderScanner .spider:before{background:linear-gradient(135deg,#a5f3fc,#0e7490)}'
    + 'html[data-sp-skin="crane"] #spiderScanner .spider:before{background:linear-gradient(135deg,#fff,#94a3b8)}'
    + Object.entries({ wag: ['rotate(-14deg)', 'rotate(14deg)', .8], flap: ['scaleY(1.1)', 'scaleY(-.6)', .63], head: ['rotate(-7deg)', 'rotate(7deg)', 1.04],
      swipe: ['rotate(-28deg)', 'rotate(28deg)', .69], puff: ['scaleX(.7)', 'scaleX(1.3)', .28], spout: ['scaleY(.45)', 'scaleY(1.15)', 1.2] })
      .map(([n, [a, b, d]]) => '.sp-a-' + n + '{animation:spA' + n + ' ' + d + 's ease-in-out infinite alternate}@keyframes spA' + n + '{from{transform:' + a + '}to{transform:' + b + '}}').join('')
    + '.sp-a-blink{animation:spABlink 2.6s linear infinite}@keyframes spABlink{0%,90%,100%{transform:scaleY(1)}95%{transform:scaleY(.15)}}'
    + '@media(prefers-reduced-motion:reduce){[class^="sp-a-"]{animation:none}}'
    + '#spiderTradeFx .st-spider :is(.st-lot,.st-profit){transform:translateY(calc((1 - var(--sp-size,1)) * 11px))}'
    + '#spiderTradeFx .st-spider .st-grab{r:calc(22px * max(1, var(--sp-size,1)))}'
    // Bảng chọn skin trong Cài đặt giao dịch
    + '.sp-set-skins{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;max-height:300px;overflow-y:auto}'
    + '.sp-set-skins button{padding:6px 2px 5px;border:1px solid #27405e;border-radius:9px;background:#0d1a2b;color:#dce9f7;font:700 10px/1.25 system-ui;cursor:pointer;min-width:0}'
    + '.sp-set-skins button small{display:block;margin-top:1px;color:#7f94a8;font-weight:600;font-size:9px}'
    + '.sp-set-skins button.on{border-color:#2dd4bf;background:rgba(45,212,191,.16)}'
    + '.sp-set-skins canvas{display:block;width:56px;height:46px;margin:0 auto 2px}'
    + '.sp-set-reset{width:100%;margin-top:8px;padding:7px 10px}'
    + 'html[data-sp-fx="off"] #spiderScanner{animation:none!important}'
    + '@media(prefers-reduced-motion:reduce){.sp-gear,.sp-core,.sp-scan-eye,.sp-prong-a,.sp-prong-b,.sp-elyL,.sp-elyR,.sp-beetle-wing,.sp-ufo-ring,.sp-ufo-ring circle,.sp-ufo-head,.sp-puff,.sp-earL,.sp-earR,.sp-nose,.sp-tail,.sp-acorn,.sp-cat-tail,.sp-bwL2,.sp-bwR2,.sp-crane-wing{animation:none}}';
  document.head.appendChild(st);
}

// ---------- Áp tuỳ chọn ----------
function spApplyOptions() {
  if (!SP_SKINS[spOptions.skin]) spOptions.skin = 'classic';
  document.documentElement.dataset.spSkin = spActiveSkinId();
  document.documentElement.dataset.spFx = spOptions.fx ? 'on' : 'off';
  // Nhện pivot / bắn tơ đang chạy: chỉ thay thân, giữ nguyên chân để animation không đứt
  document.querySelectorAll('.sp-shot-spider .sp-skin-body').forEach(body => {
    body.innerHTML = spSkin().svgBody({});
    const g = body.parentNode, legs = g.querySelectorAll('.sp-shot-legs'), tibs = g.querySelectorAll('.sp-tibx');
    if (legs.length === 8 && tibs.length === 8) spSvgLegs(legs, tibs, 0, 0.15, false);
  });
  spApplySize();
  spWatchUpright();
  // Nhện Entry: vẽ lại lớp tơ
  if (typeof spDrawTradeSilk === 'function' && document.getElementById('spiderScanner')) spDrawTradeSilk();
}

// Bảng chọn skin đặt trong hộp "Cài đặt giao dịch" (phần tử #spiderSkinSettings của index.html)
function spMountSettingsPicker() {
  const host = document.getElementById('spiderSkinSettings');
  if (!host || host.dataset.ready) return;
  host.dataset.ready = '1';
  spEnsureSpiderAssets();
  host.innerHTML = '<div class="sp-set-skins">' + Object.entries(SP_SKINS).map(([id, s]) =>
    '<button type="button" data-skin="' + id + '"><canvas width="112" height="92"></canvas>' + s.name + '<small>' + (s.desc || '') + '</small></button>').join('') + '</div>'
    + '<label style="display:flex;align-items:center;gap:8px;margin-top:10px"><span>Kích thước</span><input type="range" id="spOptSize" min="' + SP_SIZE_MIN * 100 + '" max="' + SP_SIZE_MAX * 100 + '" step="10" style="flex:1;min-width:0"><output id="spOptSizeOut" style="min-width:42px;text-align:right"></output></label>'
    + '<label class="settings-checkbox-row" style="margin-top:8px"><input type="checkbox" id="spOptAuto"><span>Tự đổi con theo lệnh (Mua: ' + SP_SKINS[SP_AUTO_SKINS.buy].name + ', Bán: ' + SP_SKINS[SP_AUTO_SKINS.sell].name + ')</span></label>'
    + '<label class="settings-checkbox-row" style="margin-top:8px"><input type="checkbox" id="spOptFx"><span>Hiệu ứng sống động (vòng sáng, aura, thả tơ)</span></label>'
    + '<button type="button" class="sp-set-reset">Đưa panel nhện về góc trái</button>';
  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const paint = now => host.querySelectorAll('[data-skin]').forEach(b => {
    b.classList.toggle('on', b.dataset.skin === spOptions.skin);
    const ctx = b.querySelector('canvas').getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, 56, 46);
    spDrawMiniSpider(ctx, 28, 23, 11, '#60a5fa', now / 120, -Math.PI / 2, 0, b.dataset.skin);
  });
  const fx = host.querySelector('#spOptFx');
  fx.checked = spOptions.fx;
  const size = host.querySelector('#spOptSize'), sizeOut = host.querySelector('#spOptSizeOut');
  const showSize = () => { sizeOut.textContent = Math.round(spSize() * 100) + '%'; };
  size.value = Math.round(spSize() * 100); showSize();
  size.addEventListener('input', () => { spOptions.size = size.value / 100; spSaveOptions(); spApplySize(); showSize(); });
  const auto = host.querySelector('#spOptAuto');
  auto.checked = !!spOptions.auto;
  auto.addEventListener('change', () => { spOptions.auto = auto.checked; spSaveOptions(); spSyncAutoSkin(); });
  host.addEventListener('click', event => {
    const pick = event.target.closest('[data-skin]');
    if (pick) {
      spOptions.skin = pick.dataset.skin; spSaveOptions(); spApplyOptions(); paint(performance.now());
      return;
    }
    if (event.target.closest('.sp-set-reset') && typeof spResetPanelPosition === 'function') spResetPanelPosition();
  });
  fx.addEventListener('change', () => { spOptions.fx = fx.checked; spSaveOptions(); spApplyOptions(); });
  // Xem trước chuyển động chỉ chạy khi hộp cài đặt đang mở
  const dialog = host.closest('dialog');
  let raf = 0;
  const frame = now => {
    raf = 0;
    if (dialog && !dialog.open) return;
    paint(now);
    if (!reduced) raf = requestAnimationFrame(frame);
  };
  if (dialog) {
    new MutationObserver(() => { if (dialog.open && !raf) raf = requestAnimationFrame(frame); })
      .observe(dialog, { attributes: true, attributeFilter: ['open'] });
  }
  spRefreshPicker = () => {
    fx.checked = !!spOptions.fx; auto.checked = !!spOptions.auto;
    size.value = Math.round(spSize() * 100); showSize(); paint(performance.now());
  };
  paint(performance.now());
}

// Giữ tên cũ để spider-chart.js vẫn gọi được; panel không còn nút ⚙ riêng.
function spPanelOptionsInit() {
  spEnsureSpiderAssets();
  spMountSettingsPicker();
  spApplyOptions();
}
spApplyOptions();
function spBoot() { spMountSettingsPicker(); spWatchTradeState(); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', spBoot);
else spBoot();
