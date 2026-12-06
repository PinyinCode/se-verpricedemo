/* Spider Skins: hình dáng, dáng chân, chuyển động của mọi con vật và bảng tuỳ chọn.
 * Nạp TRƯỚC spider-chart.js. (Một file duy nhất, không cần file bổ sung.)
 * Thêm mẫu mới: thêm một mục vào SP_SKINS (name, desc, leg, canvasBody, svgBody),
 *   hoặc dựng bằng spTrade(...) từ danh sách mảnh [d, fill, stroke, width, anim].
 * Chuyển động: mọi chuyển động nằm ở bảng SP_MOVES (keyframe). Từ bảng này sinh ra cả CSS cho SVG
 *   lẫn bộ nội suy cho canvas, nên hai nơi luôn khớp. Một mảnh có thể gắn nhiều chuyển động chồng nhau:
 *   [['bullHead', 3, -1.5], ['ear', 2.6, -2.4]]  (tên, tâm quay x, tâm quay y, lệch pha ms).
 *   SP_BODY = chuyển động cả thân, SP_OVER = mảnh phụ vẽ chồng (chớp mắt, hơi thở, bụi, bong bóng...).
 * Bảng chọn skin nằm trong hộp "Cài đặt giao dịch" (index.html, #spiderSkinSettings).
 */
const SP_LEG_X = [2.4, 0.9, -0.7, -2.2], SP_LEG_B = [-0.75, -0.3, 0.2, 0.65];
const SP_OPT_KEY = 'spiderOptions';
const SP_SVG_LINE = 0.55, SP_SVG_LEG = 1.0;   // hệ số làm mảnh nét SVG (1 = như cũ)
const spOptions = (() => {
  const base = { skin: 'classic', fx: true, auto: false, size: 1, shot: 'auto' };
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
  return { skin: spOptions.skin, fx: !!spOptions.fx, auto: !!spOptions.auto, size: spSize(), shot: spOptions.shot || 'auto', updatedAt: spOptions.updatedAt || 0 };
}
// spider-sync.js gọi: đặt hàm ghi lên mây (null = ngắt đồng bộ)
function spSetCloudSave(save) { spCloudSave = save; clearTimeout(spCloudTimer); }
// spider-sync.js gọi mỗi khi đọc được dữ liệu trên mây (null = trên mây chưa có gì). Bản mới hơn thắng.
function spReceiveCloud(data) {
  if (!data || (spOptions.updatedAt || 0) > (data.updatedAt || 0)) { spQueueCloudSave(); return; }
  if ((data.updatedAt || 0) === (spOptions.updatedAt || 0) && spOptions.updatedAt) return;
  ['skin', 'fx', 'auto', 'size', 'shot', 'updatedAt'].forEach(k => { if (data[k] !== undefined) spOptions[k] = data[k]; });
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


// Làm mảnh nét SVG cho MỌI con: thêm style stroke-width = X * --sp-comp (comp bù độ phóng to của từng ngữ cảnh)
function spThin(str) {
  return str.replace(/<(path|ellipse|circle|rect)\b[^>]*>/g, tag => {
    const m = tag.match(/stroke-width="([\d.]+)"/);
    if (!m) return tag;
    const css = 'stroke-width:calc(' + m[1] + 'px * var(--sp-comp,1) * var(--sp-line,1));';
    return /\sstyle="/.test(tag) ? tag.replace(/\sstyle="/, ' style="' + css) : tag.replace(/\/?>$/, x => ' style="' + css + '"' + x);
  });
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
  return fill ? ' fill="' + fill + '" stroke="rgba(236,254,255,.8)" stroke-width=".3"'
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
  return '<path d="' + d + '" fill="' + (fill || 'none') + '" stroke="' + (stroke || 'none') + '" stroke-width="' + (width * SP_SVG_LINE).toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round"' + extra + '/>';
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
const spR = (cx, cy, r) => spOval(cx, cy, r, r);
const spEye = (x, y, r = 0.5) => [[spR(x, y, r), '#ffffff'], [spR(x + r * 0.3, y, r * 0.6), '#06121f']];

const SP_REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const SP_NEUTRAL = { r: 0, sx: 1, sy: 1, dx: 0, dy: 0, o: 1 };

// Mỗi chuyển động: [chu kỳ ms, [[% thời gian, {r: độ xoay, sx, sy: co giãn, dx, dy: dịch, o: độ mờ}], ...]]
// Khung 0% và 100% phải giống nhau để vòng lặp liền mạch. Thuộc tính bỏ trống = trung tính.
const SP_MOVES = {
  // ----- Chuyển động thân dùng chung -----
  breath:     [2800, [[0, {}], [50, { sx: 1.03, sy: 1.045 }], [100, {}]]],
  breathSlow: [4200, [[0, {}], [50, { sx: 1.02, sy: 1.035 }], [100, {}]]],
  trot:       [640,  [[0, {}], [25, { dy: -.22, r: -.8 }], [50, {}], [75, { dy: -.22, r: .8 }], [100, {}]]],
  gallop:     [520,  [[0, { r: -4, sx: 1.06, sy: .95 }], [50, { dy: -.5, r: 4, sx: .95, sy: 1.06 }], [100, { r: -4, sx: 1.06, sy: .95 }]]],
  plod:       [1800, [[0, { r: -1.5, dy: .1 }], [50, { r: 1.5, dy: -.15 }], [100, { r: -1.5, dy: .1 }]]],
  skitter:    [1900, [[0, {}], [55, {}], [58, { dx: .35, r: -3 }], [62, { dx: -.2, r: 3 }], [66, {}], [100, {}]]],
  clank:      [2400, [[0, {}], [85, {}], [88, { dx: .15 }], [91, { dx: -.15 }], [94, { dx: .1 }], [100, {}]]],
  robotScan:  [3200, [[0, {}], [20, { r: -5 }], [45, { r: -5 }], [55, { r: 5 }], [80, { r: 5 }], [100, {}]]],
  scuttle:    [1800, [[0, {}], [15, { dy: .7, r: 3 }], [30, { dy: .7 }], [45, { dy: -.7, r: -3 }], [60, { dy: -.7 }], [75, {}], [100, {}]]],
  hover:      [2200, [[0, { dy: -.35, r: -1.5 }], [50, { dy: .35, r: 1.5 }], [100, { dy: -.35, r: -1.5 }]]],
  buzz:       [180,  [[0, { dy: -.1, dx: .05 }], [50, { dy: .1, dx: -.05 }], [100, { dy: -.1, dx: .05 }]]],
  dart:       [3800, [[0, {}], [40, {}], [48, { dx: .8, dy: -.5, r: -8 }], [56, {}], [100, {}]]],
  tilt:       [3400, [[0, { r: -6, dx: -.3 }], [50, { r: 6, dx: .3 }], [100, { r: -6, dx: -.3 }]]],
  squash:     [700,  [[0, {}], [20, { sx: 1.05, sy: .93 }], [50, { sx: .96, sy: 1.07, dy: -.2 }], [75, { sx: 1.05, sy: .93 }], [100, {}]]],
  cranePitch: [1060, [[0, { dy: .5, r: 2 }], [50, { dy: -.5, r: -2 }], [100, { dy: .5, r: 2 }]]],
  glide:      [2300, [[0, { dy: -.4, r: -3 }], [50, { dy: .4, r: 3 }], [100, { dy: -.4, r: -3 }]]],
  swim:       [1400, [[0, { r: -2.5, dy: -.15 }], [50, { r: 2.5, dy: .15 }], [100, { r: -2.5, dy: -.15 }]]],
  whaleRoll:  [5200, [[0, { dy: -.4 }], [50, { dy: .4 }], [100, { dy: -.4 }]]],
  owlTilt:    [4600, [[0, {}], [30, {}], [36, { r: -9 }], [60, { r: -9 }], [66, { r: 6 }], [80, { r: 6 }], [86, {}], [100, {}]]],
  shiver:     [90,   [[0, { dx: -.1, dy: .08 }], [50, { dx: .1, dy: -.08 }], [100, { dx: -.1, dy: .08 }]]],

  // ----- Bò tót: chu kỳ 6s = gặm cỏ nhai -> ngẩng cảnh giác -> cào đất 2 lần -> hút hơi phì mũi -> húc -> phanh, lắc đầu -> dịu lại -----
  bullBody:  [6000, [[0, {}], [28, {}], [32, { r: -3.5, dx: -.5 }], [35, { r: -2, dx: -.2 }], [38, { r: -3.5, dx: -.5 }], [41, { r: -2, dx: -.2 }], [44, { r: -4, dx: -.7 }], [50, { r: -4, dx: -.7 }],
    [56, { r: 5, dx: 1.8, dy: .15 }], [64, { r: 5, dx: 1.8, dy: .15 }], [66, { r: 2, dx: 1.2 }], [68, { r: 4, dx: 1.4 }], [70, { r: 1, dx: .9 }], [72, { r: 3, dx: 1 }], [76, { r: 1, dx: .5 }], [88, {}], [100, {}]]],
  bullHead:  [6000, [[0, { r: 6 }], [6, { r: 9 }], [12, { r: 5 }], [18, { r: 8 }], [24, { r: -8, dy: -.2 }], [28, { r: -8 }], [33, { r: 10 }], [36, { r: 6 }], [39, { r: 12 }], [42, { r: 7 }], [46, { r: 14 }],
    [48, { r: -7, dy: -.3 }], [50, { r: 4 }], [56, { r: 22, dx: .5 }], [64, { r: 22, dx: .5 }], [67, { r: 12, dx: .3 }], [69, { r: 26 }], [71, { r: 8 }], [73, { r: 20 }], [76, { r: 2 }], [82, { r: -5 }], [90, { r: 2 }], [100, { r: 6 }]]],
  tailBull:  [6000, [[0, {}], [6, { r: 18 }], [10, { r: -14 }], [14, { r: 10 }], [18, {}], [46, { r: 4 }], [52, { r: 30 }], [58, { r: 34 }], [64, { r: 30 }], [70, { r: -10 }], [76, { r: 8 }], [82, { r: -4 }], [88, {}], [100, {}]]],
  chewBull:  [6000, [[0, {}], [2, { r: 7 }], [4, {}], [6, { r: 7 }], [8, {}], [10, { r: 7 }], [12, {}], [14, { r: 7 }], [16, {}], [18, {}], [88, {}], [90, { r: 6 }], [92, {}], [94, { r: 6 }], [96, {}], [100, {}]]],
  earBull:   [6000, [[0, {}], [6, { r: -24 }], [9, { r: 8 }], [12, { r: -14 }], [15, {}], [24, { r: -18 }], [40, { r: -18 }], [44, { r: 6 }], [50, {}], [100, {}]]],
  glare:     [6000, [[0, {}], [24, {}], [27, { sx: 1.2, sy: 1.2 }], [44, { sx: 1.2, sy: 1.2 }], [47, { sx: 1.6, sy: 1.6 }], [68, { sx: 1.6, sy: 1.6 }], [76, {}], [100, {}]]],
  eyeGlow:   [6000, [[0, { o: 0 }], [44, { o: 0 }], [48, { o: .8, sx: 1.2, sy: 1.2 }], [56, { o: .4, sx: .9, sy: .9 }], [62, { o: .8, sx: 1.2, sy: 1.2 }], [70, { o: 0 }], [100, { o: 0 }]]],
  brow:      [6000, [[0, {}], [24, { r: 6 }], [44, { r: 6 }], [47, { r: -14, dy: .15 }], [68, { r: -14, dy: .15 }], [78, {}], [100, {}]]],
  vein:      [6000, [[0, { o: 0 }], [44, { o: 0 }], [47, { o: 1, sx: 1.3, sy: 1.3 }], [50, {}], [66, {}], [72, { o: 0 }], [100, { o: 0 }]]],
  snort:     [6000, [[0, {}], [44, {}], [46, { sx: 1.2, sy: 1.25 }], [48, { sx: .95, sy: .9 }], [50, { sx: 1.2, sy: 1.25 }], [53, {}], [55, { sx: 1.2, sy: 1.25 }], [60, {}], [100, {}]]],
  steam:     [6000, [[0, { o: 0 }], [44, { o: 0, sx: .4, sy: .4 }], [47, { o: .9, sx: .8, sy: .8 }], [56, { o: 0, dx: 2.8, dy: -1.8, sx: 2.4, sy: 2.4 }], [100, { o: 0 }]]],
  steam2:    [6000, [[0, { o: 0 }], [52, { o: 0, sx: .4, sy: .4 }], [55, { o: .8, sx: .7, sy: .7 }], [64, { o: 0, dx: 3, dy: -1, sx: 2.2, sy: 2.2 }], [100, { o: 0 }]]],
  dustPaw:   [6000, [[0, { o: 0 }], [30, { o: 0, sx: .3, sy: .3 }], [33, { o: .8, sx: .8, sy: .8, dy: -.3 }], [38, { o: 0, sx: 1.8, sy: 1.4, dx: -1.6, dy: -1.4 }], [39, { o: 0, sx: .3, sy: .3 }],
    [41, { o: .8, sx: .8, sy: .8, dy: -.3 }], [46, { o: 0, sx: 1.8, sy: 1.4, dx: -1.6, dy: -1.4 }], [100, { o: 0 }]]],
  dustRun:   [6000, [[0, { o: 0 }], [52, { o: 0 }], [54, { o: .7, sx: .6, sy: .6 }], [66, { o: 0, dx: -4, dy: -.8, sx: 2.2, sy: 1.6 }], [100, { o: 0 }]]],
  speed:     [6000, [[0, { o: 0 }], [52, { o: 0, dx: 1 }], [55, { o: .7 }], [64, { o: .6, dx: -1 }], [68, { o: 0, dx: -2 }], [100, { o: 0 }]]],
  ring:      [1500, [[0, { r: -12 }], [50, { r: 12 }], [100, { r: -12 }]]],
  flyOrbit:  [900,  [[0, { dx: 1.6 }], [12.5, { dx: 1.1, dy: -1.1 }], [25, { dy: -1.6 }], [37.5, { dx: -1.1, dy: -1.1 }], [50, { dx: -1.6 }], [62.5, { dx: -1.1, dy: 1.1 }], [75, { dy: 1.6 }], [87.5, { dx: 1.1, dy: 1.1 }], [100, { dx: 1.6 }]]],
  flyShow:   [6000, [[0, {}], [26, {}], [29, { o: 0 }], [86, { o: 0 }], [89, {}], [100, {}]]],
  tail:      [2100, [[0, {}], [20, { r: -18 }], [40, { r: 16 }], [55, { r: -10 }], [70, { r: 8 }], [100, {}]]],
  flick:     [700,  [[0, { r: -18 }], [50, { r: 18 }], [100, { r: -18 }]]],
  ear:       [3100, [[0, {}], [70, {}], [76, { r: -24 }], [82, { r: 8 }], [88, { r: -14 }], [100, {}]]],
  blinkS:    [3400, [[0, {}], [92, {}], [95, { sy: .1 }], [98, {}], [100, {}]]],

  // ----- Gấu: chu kỳ 7s = đánh hơi đất -> ngửa hít gió -> đứng dậy -> GẦM (sóng âm, nước dãi) -> vồ hai tay lần lượt -> hạ xuống, giũ lông -> ngáp -----
  bearBody:  [7000, [[0, {}], [14, {}], [22, { dy: .05 }], [28, { r: -3, dy: -.2 }], [34, { r: -6, dy: -.5 }], [48, { r: -6, dy: -.5, sx: 1.04, sy: 1.04 }], [60, { r: -5, dy: -.4 }], [66, { r: -5, dy: -.4 }], [72, { r: -1, dy: -.1 }], [76, {}],
    [77, { dx: .2, r: 2 }], [78, { dx: -.2, r: -2 }], [79, { dx: .2, r: 2 }], [80, { dx: -.2, r: -2 }], [81, { dx: .15, r: 1 }], [82, { dx: -.1 }], [84, {}], [100, {}]]],
  bearHead:  [7000, [[0, { r: 8, dy: .2 }], [5, { r: 10, dy: .25 }], [10, { r: 7, dy: .2 }], [14, { r: 4 }], [18, { r: -10, dy: -.2 }], [22, { r: -6 }], [25, { r: -11 }], [30, { r: -4 }], [36, { r: -12, dx: -.2 }], [40, { r: 6, dx: .4 }],
    [46, { r: -8 }], [50, { r: 6, dx: .4 }], [58, { r: 10, dx: .5 }], [66, { r: 4 }], [72, {}], [77, { r: -3 }], [78, { r: 3 }], [79, { r: -3 }], [80, { r: 3 }], [82, {}], [90, { r: -4, dy: -.2 }], [96, { r: -2 }], [100, { r: 8, dy: .2 }]]],
  bearArm:   [7000, [[0, { r: -4 }], [40, { r: -6 }], [48, { r: -6 }], [50, { r: -34 }], [53, { r: 36 }], [58, { r: 30 }], [62, { r: -4 }], [66, { r: -6 }], [100, { r: -4 }]]],
  growl:     [7000, [[0, { sy: .05 }], [34, { sy: .05 }], [37, { sy: 1.1 }], [46, { sy: 1 }], [49, { sy: .05 }], [89, { sy: .05 }], [91, { sy: .6 }], [96, { sy: .6 }], [98, { sy: .05 }], [100, { sy: .05 }]]],
  jaw:       [7000, [[0, {}], [34, {}], [37, { r: 26 }], [46, { r: 22 }], [49, {}], [89, {}], [91, { r: 12 }], [96, { r: 12 }], [98, {}], [100, {}]]],
  sniff:     [7000, [[0, {}], [2, { sx: 1.25, sy: 1.3 }], [4, {}], [6, { sx: 1.25, sy: 1.3 }], [8, {}], [15, {}], [16, { sx: 1.3, sy: 1.35 }], [18, {}], [19, { sx: 1.3, sy: 1.35 }], [21, {}], [22, { sx: 1.3, sy: 1.35 }], [24, {}], [100, {}]]],
  squint:    [7000, [[0, {}], [34, {}], [37, { sy: .35 }], [48, { sy: .35 }], [51, {}], [100, {}]]],
  drool:     [7000, [[0, { o: 0, sy: .1 }], [40, { o: 0, sy: .1 }], [43, { o: .8, sy: .6 }], [48, { o: .8, sy: 1.3 }], [52, { o: 0, sy: 1.6 }], [100, { o: 0 }]]],
  roarWave:  [7000, [[0, { o: 0, sx: .5, sy: .5 }], [36, { o: 0, sx: .5, sy: .5 }], [38, { o: .8, sx: .7, sy: .7 }], [48, { o: 0, dx: 2.2, sx: 1.5, sy: 1.5 }], [100, { o: 0 }]]],
  breathCloud:  [7000, [[0, { o: 0 }], [18, { o: 0 }], [20, { o: .6, sx: .6, sy: .6 }], [28, { o: 0, dx: 1.8, dy: -1, sx: 1.8, sy: 1.8 }], [100, { o: 0 }]]],
  breathCloud2: [7000, [[0, { o: 0 }], [50, { o: 0 }], [52, { o: .6, sx: .6, sy: .6 }], [60, { o: 0, dx: 1.8, dy: -1, sx: 1.8, sy: 1.8 }], [100, { o: 0 }]]],
  furBit:    [7000, [[0, { o: 0 }], [76, { o: 0 }], [78, { o: 1 }], [88, { o: 0, dx: -1.5, dy: -2 }], [100, { o: 0 }]]],
  bearEar:   [2900, [[0, {}], [60, {}], [66, { r: -18 }], [72, { r: 6 }], [100, {}]]],
  tailWig:   [900,  [[0, { r: -12 }], [50, { r: 12 }], [100, { r: -12 }]]],

  // ----- Gấu trúc: chu kỳ 7s = lạch bạch đánh hơi -> ngồi thẳng cầm tre -> nhai rôm rốp (tre ngắn dần) -> đặt xuống, lắc đầu -----
  pandaBody:   [7000, [[0, {}], [18, {}], [26, { r: -6, dy: -.35 }], [80, { r: -6, dy: -.35 }], [88, {}], [100, {}]]],
  pandaHead:   [7000, [[0, { r: 4 }], [18, { r: 7, dy: .25 }], [26, { r: -4 }], [38, { r: -8 }], [50, { r: -3 }], [62, { r: -8 }], [74, { r: -3 }], [80, { r: -4 }],
    [84, { r: 8 }], [87, { r: -6 }], [90, { r: 6 }], [93, { r: -2 }], [100, { r: 4 }]]],
  pandaArm:    [7000, [[0, { r: -4 }], [18, { r: -4 }], [26, { r: -38 }], [80, { r: -38 }], [88, { r: -4 }], [100, { r: -4 }]]],
  pandaBamboo: [7000, [[0, { o: 0, sy: 1 }], [20, { o: 0, sy: 1 }], [26, { o: 1, sy: 1 }], [34, { o: 1, sy: .86 }], [44, { o: 1, sy: .86 }], [48, { o: 1, sy: .72 }], [58, { o: 1, sy: .72 }],
    [62, { o: 1, sy: .58 }], [72, { o: 1, sy: .58 }], [76, { o: 1, sy: .44 }], [80, { o: 1, sy: .44 }], [86, { o: 0, sy: .44 }], [100, { o: 0, sy: 1 }]]],
  waddle:      [1100, [[0, { r: -2.2, dy: .1 }], [50, { r: 2.2, dy: -.12 }], [100, { r: -2.2, dy: .1 }]]],

  // ----- Khỉ: đuôi vẫy liên tục khi đi (hai đốt trễ pha như roi), thỉnh thoảng gãi đầu -----
  monkeyTail:  [800,  [[0, { r: -22 }], [50, { r: 22 }], [100, { r: -22 }]]],
  monkeyTail2: [800,  [[0, { r: -30 }], [50, { r: 30 }], [100, { r: -30 }]]],
  monkeyArm:   [6000, [[0, { r: 0 }], [52, { r: 0 }], [58, { r: -92 }], [62, { r: -100 }], [66, { r: -84 }], [70, { r: -100 }], [74, { r: -84 }], [78, { r: -96 }], [84, { r: 0 }], [100, { r: 0 }]]],
  monkeyHead:  [6000, [[0, { r: 2 }], [52, { r: 2 }], [58, { r: -7 }], [78, { r: -7 }], [84, { r: 2 }], [100, { r: 2 }]]],
  bounce:      [560,  [[0, { dy: .1, r: -1.5 }], [50, { dy: -.3, r: 1.5 }], [100, { dy: .1, r: -1.5 }]]],

  // ----- Chó: vẫy đuôi nhanh, tai bật theo bước chạy, thè lưỡi thở, cúi đánh hơi -----
  dogTail:     [260,  [[0, { r: -26 }], [50, { r: 26 }], [100, { r: -26 }]]],
  dogEar:      [560,  [[0, { r: -10 }], [50, { r: 14 }], [100, { r: -10 }]]],
  dogHead:     [4200, [[0, { r: 0 }], [30, { r: 0 }], [38, { r: 12, dy: .35, dx: .2 }], [46, { r: 8, dy: .3 }], [54, { r: 13, dy: .35, dx: .2 }], [62, { r: 0 }], [80, { r: -4 }], [100, { r: 0 }]]],

  // ----- Trực thăng / drone: cánh quạt quay (khung ngắn lặp liên tục) -----
  rotorTop:   [150, [[0, { sx: 1 }], [50, { sx: .22 }], [100, { sx: 1 }]]],
  rotorMain:  [200, [[0, { r: 0 }], [50, { r: 60 }], [100, { r: 120 }]]],
  rotor:      [100, [[0, { r: 0 }], [50, { r: 90 }], [100, { r: 180 }]]],
  heliLean:   [3000, [[0, { r: 2 }], [50, { r: 5 }], [100, { r: 2 }]]],

  // ----- Cá mập: chu kỳ 6s = bơi uốn mình -> rình mồi (hạ thấp, vây lưng dựng, mắt đỏ) -> lao tới, há hàm -> đớp (con mồi biến mất, vảy bắn ra) -> lắc đầu xé -> thả lỏng -----
  sharkBody:  [6000, [[0, { r: 0 }], [28, { r: 0 }], [34, { r: 4, dy: .3, dx: -.2 }], [50, { r: 4, dy: .3, dx: -.4 }], [56, { r: -3, dx: 1.6, dy: 0 }], [60, { r: -2, dx: 2.2 }],
    [84, { r: 0, dx: 1.2 }], [94, { r: 0, dx: .3 }], [100, { r: 0 }]]],
  sharkWave1: [1400, [[0, { r: -7 }], [50, { r: 7 }], [100, { r: -7 }]]],
  sharkWave2: [1400, [[0, { r: -16 }], [50, { r: 16 }], [100, { r: -16 }]]],
  sharkHeadW: [1400, [[0, { r: 3 }], [50, { r: -3 }], [100, { r: 3 }]]],
  sharkJaw:   [6000, [[0, {}], [50, {}], [56, { r: 34 }], [59, { r: 36 }], [61, { r: 0 }], [62, { r: 18 }], [64, { r: 0 }], [66, { r: 16 }], [68, { r: 0 }], [100, {}]]],
  sharkFinUp: [6000, [[0, { sy: 1 }], [30, { sy: 1 }], [36, { sy: 1.28, r: -4 }], [56, { sy: 1.28, r: -4 }], [66, { sy: 1 }], [100, { sy: 1 }]]],
  sharkEyeSq: [6000, [[0, { sy: 1 }], [32, { sy: 1 }], [36, { sy: .55 }], [60, { sy: .55 }], [68, { sy: 1 }], [100, { sy: 1 }]]],
  sharkRage:  [6000, [[0, { o: 0 }], [34, { o: 0 }], [40, { o: .85, sx: 1.2, sy: 1.2 }], [60, { o: .85, sx: 1.4, sy: 1.4 }], [70, { o: 0 }], [100, { o: 0 }]]],
  tailKick:   [6000, [[0, { r: 0 }], [46, { r: 0 }], [48, { r: 22 }], [50, { r: -22 }], [52, { r: 24 }], [54, { r: -22 }], [56, { r: 14 }], [60, { r: 0 }], [100, { r: 0 }]]],
  preyFish:   [6000, [[0, { o: 0 }], [6, { o: 0 }], [12, { o: 1 }], [40, { o: 1, dx: -1 }], [54, { o: 1, dx: -1.7, dy: -.3 }], [58, { o: 1, dx: -2.2, dy: -.2 }], [59.5, { o: 1, dx: -2.2, dy: -.2 }], [60, { o: 0, dx: -2.4 }], [100, { o: 0 }]]],
  preyWig:    [260,  [[0, { r: -14 }], [50, { r: 14 }], [100, { r: -14 }]]],

  // ----- Đại bàng: nhịp vỗ cánh 1,06s (đập xuống nhanh, nâng lên chậm), đầu quét tìm mồi -----
  flapA:    [1060, [[0, { sy: 1.1 }], [35, { sy: -.55, sx: .94 }], [100, { sy: 1.1 }]]],
  eTail:    [1060, [[0, { r: -6, sy: .9 }], [35, { r: 6, sy: 1.15 }], [100, { r: -6, sy: .9 }]]],
  talon:    [1060, [[0, { r: -12 }], [35, { r: 10 }], [100, { r: -12 }]]],
  eHead:    [3600, [[0, {}], [30, { r: -6 }], [45, { r: -6 }], [60, { r: 5, dx: .1 }], [75, { r: 5 }], [100, {}]]],

  // ----- Cá mập / cá voi -----
  sharkTail: [1400, [[0, { r: -16, sx: .96 }], [50, { r: 16, sx: 1.04 }], [100, { r: -16, sx: .96 }]]],
  finSway:   [1400, [[0, { r: -5 }], [50, { r: 5 }], [100, { r: -5 }]]],
  pect:      [2000, [[0, { r: -8 }], [50, { r: 12 }], [100, { r: -8 }]]],
  gill:      [700,  [[0, { sx: .85 }], [50, { sx: 1.15 }], [100, { sx: .85 }]]],
  chomp:     [4200, [[0, {}], [36, {}], [42, { r: 14 }], [50, { r: 14 }], [58, {}], [100, {}]]],
  fluke:     [2000, [[0, { r: -14 }], [50, { r: 14 }], [100, { r: -14 }]]],
  spoutBlow: [5200, [[0, { o: 0, sy: .2 }], [60, { o: 0, sy: .2 }], [66, { o: .9, sy: 1.2 }], [80, { o: .7, sy: 1.4 }], [92, { o: 0, sy: .6 }], [100, { o: 0, sy: .2 }]]],

  // ----- Báo săn, cú mèo, rùa, tên lửa -----
  cheetahTail: [1040, [[0, { r: -18 }], [30, { r: 12 }], [60, { r: -8 }], [80, { r: 6 }], [100, { r: -18 }]]],
  cheetahHead: [520,  [[0, { dy: .2, r: 2 }], [50, { dy: -.25, r: -2 }], [100, { dy: .2, r: 2 }]]],
  wingRuf:     [3000, [[0, {}], [70, {}], [76, { r: -7 }], [82, { r: 4 }], [88, { r: -3 }], [100, {}]]],
  beakTap:     [4600, [[0, {}], [50, {}], [54, { sy: 1.25 }], [58, {}], [62, { sy: 1.25 }], [66, {}], [100, {}]]],
  turtleHead:  [3600, [[0, {}], [25, { dx: .8, r: -5 }], [50, { dx: .8, r: 5 }], [70, { dx: -.6, sx: .9 }], [85, { dx: -.6, sx: .9 }], [100, {}]]],
  shellBreath: [3000, [[0, {}], [50, { sx: 1.015, sy: 1.05 }], [100, {}]]],
  flameA:      [150,  [[0, { sx: .8, sy: .9 }], [50, { sx: 1.3, sy: 1.1 }], [100, { sx: .8, sy: .9 }]]],
  flameB:      [110,  [[0, { sx: .7 }], [50, { sx: 1.4 }], [100, { sx: .7 }]]],
  finWob:      [1200, [[0, { r: -4 }], [50, { r: 4 }], [100, { r: -4 }]]],
  twinkle:     [1800, [[0, { o: .5 }], [50, { o: 1, sx: 1.3, sy: 1.3 }], [100, { o: .5 }]]],

  // ----- Mảnh phụ dùng chung -----
  fangU:     [1800, [[0, {}], [50, { r: -22 }], [100, {}]]],
  fangL:     [1800, [[0, {}], [50, { r: 22 }], [100, {}]]],
  glance:    [3000, [[0, {}], [20, {}], [26, { dx: -.15, dy: -.15 }], [50, { dx: -.15, dy: -.15 }], [56, { dx: .1, dy: .15 }], [80, { dx: .1, dy: .15 }], [86, {}], [100, {}]]],
  ping:      [1800, [[0, { sx: .6, sy: .6, o: .9 }], [100, { sx: 1.8, sy: 1.8, o: 0 }]]],
  scanBeam:  [3200, [[0, { r: -22, o: .15 }], [50, { r: 22, o: .45 }], [100, { r: -22, o: .15 }]]],
  bubble:    [2200, [[0, { sx: .4, sy: .4, o: 0 }], [20, { sx: .8, sy: .8, o: .9 }], [100, { dx: 3, dy: -1.5, sx: 1.3, sy: 1.3, o: 0 }]]],
  whisk:     [1100, [[0, {}], [60, {}], [66, { r: 8 }], [72, { r: -6 }], [78, { r: 6 }], [84, {}], [100, {}]]],
  blinkLine: [3300, [[0, { sx: 0, o: 0 }], [93, { sx: 0, o: 0 }], [95, { sx: 1, o: 1 }], [98, { sx: 1, o: 1 }], [100, { sx: 0, o: 0 }]]],
  chew:      [420,  [[0, { sy: .4 }], [50, { sy: 1.6 }], [100, { sy: .4 }]]],
  lick:      [5200, [[0, { o: 0, dx: -.5 }], [70, { o: 0, dx: -.5 }], [74, { o: 1 }], [78, { o: 1, dx: .3 }], [82, { o: 0, dx: -.5 }], [100, { o: 0, dx: -.5 }]]],
  crumb:     [1400, [[0, { o: 0 }], [10, { o: 1 }], [100, { dy: 2.4, dx: .4, o: 0 }]]],
  pollen:    [2600, [[0, { o: 0 }], [20, { o: .9, dy: -.3 }], [100, { dx: -1.2, dy: -2.2, o: 0 }]]],
  glint:     [2400, [[0, { o: 0 }], [45, { o: 0 }], [50, { o: 1, sx: 1.6, sy: 1.6 }], [58, { o: 0 }], [100, { o: 0 }]]],
  fan:       [1500, [[0, { r: -9 }], [50, { r: 9 }], [100, { r: -9 }]]],
  flex:      [1500, [[0, { r: -10 }], [50, { r: 12 }], [100, { r: -10 }]]],
  wake:      [1200, [[0, { o: .5 }], [100, { dx: -3.5, o: 0 }]]],
  pant:      [260,  [[0, { sy: .3 }], [50, { sy: 1 }], [100, { sy: .3 }]]],
  kick:      [520,  [[0, { o: 0 }], [30, { o: .7, sx: .6, sy: .6 }], [100, { o: 0, dx: -2.2, dy: -1, sx: 1.8, sy: 1.8 }]]],
  flicker:   [140,  [[0, { sx: .7, sy: .85 }], [50, { sx: 1.3, sy: 1.15 }], [100, { sx: .7, sy: .85 }]]],
  spark:     [500,  [[0, { o: 1 }], [100, { dx: -5, dy: 1, o: 0 }]]],
  smoke:     [900,  [[0, { o: .5, sx: .4, sy: .4 }], [100, { dx: -4, sx: 2.2, sy: 2.2, o: 0 }]]],
};

// Khung nhai/rơi vụn của gấu trúc sinh bằng vòng lặp (lặp đều trong lúc cầm tre)
(function () {
  const jaw = [[0, {}]];
  for (let s = 27; s < 79; s += 4) jaw.push([s, {}], [s + 2, { r: 16 }]);
  jaw.push([80, {}], [100, {}]);
  SP_MOVES.pandaJaw = [7000, jaw];
  const crumb = [[0, { o: 0 }]];
  for (let s = 30; s < 78; s += 10) crumb.push([s, { o: 0 }], [s + 1, { o: 1 }], [s + 8, { dy: 2.6, dx: .5, o: 0 }]);
  crumb.push([100, { o: 0 }]);
  SP_MOVES.pandaCrumb = [7000, crumb];
})();

// Lắc đầu xé mồi + vảy bắn tung toé của cá mập (sinh bằng vòng lặp)
(function () {
  const shake = [[0, { r: 0 }], [59, { r: 0 }]];
  for (let s = 62, d = 1; s < 84; s += 3, d = -d) shake.push([s, { r: 9 * d }]);
  shake.push([86, { r: 0 }], [100, { r: 0 }]);
  SP_MOVES.sharkShake = [6000, shake];
  [['A', 3.4, -2.6], ['B', 4, 0.2], ['C', 2.8, 2.4], ['D', 4.4, -1.2]].forEach(([k, dx, dy]) => {
    SP_MOVES['scale' + k] = [6000, [[0, { o: 0 }], [59, { o: 0, sx: .5, sy: .5 }], [60, { o: 1, sx: .8, sy: .8 }], [74, { o: 0, dx, dy, sx: 1.5, sy: 1.5 }], [100, { o: 0 }]]];
  });
})();

// ---------- Bộ nội suy canvas ----------
const spMoveList = m => (m && typeof m[0] === 'string') ? [m] : (m || []);
function spMoveEval(name, t, delay) {
  const m = SP_MOVES[name];
  if (!m) return SP_NEUTRAL;
  const P = m[0], K = m[1], p = ((((t + delay) % P) + P) % P) / P * 100;
  let i = 0;
  while (i < K.length - 2 && p >= K[i + 1][0]) i++;
  const a = K[i], b = K[i + 1];
  let u = Math.min(1, Math.max(0, (p - a[0]) / Math.max(1e-4, b[0] - a[0])));
  u = u * u * (3 - 2 * u);                                   // ease-in-out như CSS
  const g = (k, d) => { const x = a[1][k] ?? d, y = b[1][k] ?? d; return x + (y - x) * u; };
  return { r: g('r', 0), sx: g('sx', 1), sy: g('sy', 1), dx: g('dx', 0), dy: g('dy', 0), o: g('o', 1) };
}
// Áp danh sách chuyển động lên ctx (cái đầu tiên là lớp ngoài cùng), thứ tự y hệt CSS bên SVG
function spMovesCtx(ctx, moves, t) {
  const live = spOptions.fx && !SP_REDUCED;                  // tắt hiệu ứng => giữ thế đứng của khung 0%
  spMoveList(moves).forEach(([n, x = 0, y = 0, d = 0]) => {
    const q = spMoveEval(n, live ? t : 0, d);
    ctx.translate(x + q.dx, y + q.dy); ctx.rotate(q.r * Math.PI / 180); ctx.scale(q.sx, q.sy); ctx.translate(-x, -y);
    ctx.globalAlpha *= q.o;
  });
}

// ---------- CSS sinh từ cùng bảng SP_MOVES ----------
function spMoveCss() {
  return Object.entries(SP_MOVES).map(([n, [P, K]]) => {
    const kf = K.map(([p, s]) => p + '%{transform:translate(' + (s.dx || 0) + 'px,' + (s.dy || 0) + 'px) rotate(' + (s.r || 0) + 'deg) scale('
      + (s.sx ?? 1) + ',' + (s.sy ?? 1) + ');opacity:' + (s.o ?? 1) + '}').join('');
    return '.sp-m-' + n + '{animation:spM-' + n + ' ' + P + 'ms ease-in-out infinite}@keyframes spM-' + n + '{' + kf + '}';
  }).join('')
    + 'html[data-sp-fx="off"] .sp-m{animation-play-state:paused}'
    + '@media(prefers-reduced-motion:reduce){.sp-m{animation-play-state:paused}}';
}
(function () {
  if (document.getElementById('spMotionStyle')) return;
  const st = document.createElement('style');
  st.id = 'spMotionStyle'; st.textContent = spMoveCss();
  (document.head || document.documentElement).appendChild(st);
})();

// ---------- Mảnh hình: [d, fill, stroke, width, anim] — dùng chung canvas và SVG ----------
// fill/stroke 'B' = màu thân (đổi theo ngữ cảnh). anim = một [tên,x,y,delay] hoặc danh sách nhiều cái.
const SP_EDGE = 'rgba(236,254,255,.75)';
const spNormPart = p => ({ d: p[0], fill: p[1], stroke: p[2] === undefined ? (p[1] === 'B' ? SP_EDGE : null) : p[2], w: p[3] || 0.45, anim: p[4] });
function spPartCtx(ctx, p, color, t) {
  ctx.save();
  spMovesCtx(ctx, p.anim, t);
  const fill = p.fill === 'B' ? spShadeAt(ctx, color, 0, -1, 6) : p.fill;
  spPath(ctx, p.d, fill, p.stroke === 'B' ? color : p.stroke, p.w);
  ctx.restore();
}
function spMovesSvg(moves, inner) {
  const list = spMoveList(moves);
  for (let i = list.length - 1; i >= 0; i--) {
    const [n, x = 0, y = 0, d = 0] = list[i];
    inner = '<g transform="translate(' + x + ' ' + y + ')"><g class="sp-m sp-m-' + n + '"' + (d ? ' style="animation-delay:-' + d + 'ms"' : '')
      + '><g transform="translate(' + (-x) + ' ' + (-y) + ')">' + inner + '</g></g></g>';
  }
  return inner;
}
function spPartSvg(p, o) {
  const line = p.stroke === 'B' ? (o.abdFill || '#94a3b8') : p.stroke;
  return spMovesSvg(p.anim, p.fill === 'B' ? spBodyPath(o, p.d, 'abd') : spD(p.d, p.fill, line, p.w));
}
function spTrade(name, desc, o) {
  const parts = o.parts.map(spNormPart);
  return {
    name, desc, gait: o.gait || 'none', side: o.side !== false,
    leg: { width: o.legW || 1, tibWidth: (o.legW || 1) * 0.85, tib: o.tib || '#e2e8f0', joint: 'none', color: o.legColor },
    canvasBody(ctx, color, t) { parts.forEach(p => spPartCtx(ctx, p, color, t)); },
    svgBody(opt) { return parts.map(p => spPartSvg(p, opt)).join(''); },
  };
}

// ---------- Bò tót và Gấu vẽ lại với nhiều chuyển động chồng nhau ----------
const SP_BH = ['bullHead', 3, -1.5], SP_BR = ['bearHead', 3.4, -1.4];
const SP_PH = ['pandaHead', 3.4, -1.4], SP_MH = ['monkeyHead', 3.4, -1.4], SP_DH = ['dogHead', 3.4, -1.2];
const SP_DUSTC = 'rgba(214,194,160,.75)', SP_STEAMC = 'rgba(226,240,255,.8)';
Object.assign(SP_SKINS, {
  bull: spTrade('Bò tót', 'Thị trường tăng', { gait: 'paws', legW: 1.6, tib: '#475569', parts: [
    ['M-4.6 -1.4 C-6.6 -2 -6.6 .8 -7.6 1.8', null, 'B', .6, [['tailBull', -4.6, -1.4], ['tail', -4.6, -1.4]]],                          // đuôi: đuổi ruồi, dựng lên khi húc
    [spR(-7.6, 2.1, .6), '#1f2937', null, .45, [['tailBull', -4.6, -1.4], ['tail', -4.6, -1.4], ['flick', -7.6, 2.1]]],
    ['M-8.2 -1.5 L-12 -1.5 M-8.6 .4 L-13 .4 M-8 2.2 L-11.4 2.2', null, 'rgba(226,240,255,.7)', .4, ['speed', -8, 0]],                    // vệt tốc độ khi húc
    ['M3.8 -2.8 C4.8 -3.8 5.6 -4.6 5.4 -6 C6.4 -4.6 6 -3 4.8 -2.4 Z', '#d6c8a0', '#a16207', .25, SP_BH],
    ['M-4.8 .2 C-5 -2.4 -2.6 -2.6 -.8 -2.4 C.6 -4.4 3.4 -3.8 3.6 -1 C3.8 1.6 1.4 2.4 -1 2 C-3.6 2.6 -4.7 2 -4.8 .2 Z', 'B'],
    [spR(-3, 4.7, .5), SP_DUSTC, null, .45, ['dustPaw', -3, 4.7]], [spR(1.8, 4.9, .4), SP_DUSTC, null, .45, ['dustPaw', 1.8, 4.9, 120]],     // bụi cào đất
    [spR(-5.5, 4.5, .5), SP_DUSTC, null, .45, ['dustRun', -5.5, 4.5]], [spR(-6.6, 3.9, .42), SP_DUSTC, null, .45, ['dustRun', -6.6, 3.9, 250]], // bụi vệt chạy
    [spOval(5.4, 2.2, 1, .42), '#f4a3ad', null, .45, [SP_BH, ['chewBull', 4.6, 1.8]]],                                                   // hàm nhai cỏ
    ['M2.6 -2.8 C4.4 -3.4 6.2 -2 6.6 .4 C6.9 1.8 5.4 2.4 4.4 1.6 C3 .6 2 -1.2 2.6 -2.8 Z', 'B', undefined, .45, SP_BH],
    ['M2.8 -2.6 C1.6 -4.4 .2 -4 -.2 -3.2 C.8 -2.6 1.8 -2.2 2.8 -2 Z', 'B', undefined, .45, [SP_BH, ['earBull', 2.6, -2.4]]],
    ['M4.2 -2.8 C5.6 -3 7 -3.4 7.2 -5.4 C8.2 -3.6 7.2 -1.8 5 -1.8 Z', '#fef3c7', '#a16207', .25, SP_BH],
    [spR(7.2, -5.2, .3), '#ffffff', null, .45, [SP_BH, ['glint', 7.2, -5.2, 1200]]],                                                      // sừng loé sáng
    [spOval(6, .9, .9, .8), '#fda4af', null, .45, [SP_BH, ['snort', 6, .9]]],
    [spR(6.3, 1.7, .42), null, '#fbbf24', .3, [SP_BH, ['ring', 6.3, 1.3]]],                                                              // khoen mũi đung đưa
    [spR(6.7, .4, .4), SP_STEAMC, null, .45, [SP_BH, ['steam', 6.7, .4]]], [spR(6.9, 1.1, .3), SP_STEAMC, null, .45, [SP_BH, ['steam', 6.9, 1.1, 160]]],
    [spR(6.6, .6, .35), SP_STEAMC, null, .45, [SP_BH, ['steam2', 6.6, .6]]], [spR(6.8, 1.2, .28), SP_STEAMC, null, .45, [SP_BH, ['steam2', 6.8, 1.2, 150]]],
    [spR(5, -1, .95), 'rgba(239,68,68,.35)', null, .45, [SP_BH, ['eyeGlow', 5, -1]]],                                                    // quầng đỏ quanh mắt
    [spR(5, -1, .42), '#ef4444', null, .45, [SP_BH, ['glare', 5, -1], ['blinkS', 5, -1, 600]]],
    ['M4.2 -1.9 L5.6 -1.4', null, '#06121f', .35, [SP_BH, ['brow', 4.2, -1.9]]],
    ['M3.3 -3.4 l.5 .3 l-.4 .3 l.5 .3', null, '#dc2626', .35, [SP_BH, ['vein', 3.6, -3.1]]],                                             // gân giận nổi lên
    [spR(4, -4.6, .16), '#111827', null, .45, [['flyShow', 0, 0], ['flyOrbit', 4, -4.6]]],                                              // con ruồi bay quanh đầu
  ] }),

  // Gấu trúc (id 'bear' giữ nguyên để Tự đổi con theo lệnh Bán vẫn hoạt động)
  bear: spTrade('Gấu trúc', 'Ngồi nhai tre', { gait: 'paws', legW: 2, legColor: '#8b9bb4', tib: '#cbd5e1', parts: [
    [spR(-5.2, -.8, .85), '#f8fafc', '#94a3b8', .3, ['tailWig', -5.2, -.8]],
    ['M1.4 -.2 C2.8 0 4 .6 4.8 1.4', null, '#7c8ba5', 1.6, ['pandaArm', 1.4, -.2, 150]],                                                  // tay xa
    ['M-5.2 .4 C-5.4 -3.2 -2 -4.2 .6 -3 C2.8 -3 4 -1 3.2 .8 C2.4 2.8 -4.8 3.4 -5.2 .4 Z', '#f1f5f9', '#94a3b8', .3],
    ['M.2 -3.1 C1.6 -3.2 3.2 -2 3.4 -.4 C3.5 1 3 1.6 2.2 1.9 C2 .4 1.2 -1 .2 -3.1 Z', '#7c8ba5'],                                           // băng đen quanh vai
    [spOval(6.2, -.85, .9, .42), '#fda4af', null, .45, [SP_PH, ['pandaJaw', 5.3, -1.3]]],                                                   // hàm nhai
    [spR(2.8, -4.4, .9), '#7c8ba5', null, .45, [SP_PH, ['bearEar', 2.8, -4.4]]],
    [spR(4.9, -4.5, .9), '#7c8ba5', null, .45, [SP_PH, ['bearEar', 4.9, -4.5, 200]]],
    [spR(4.4, -2.6, 2.2), '#f8fafc', '#94a3b8', .3, SP_PH],
    [spOval(5.1, -3.1, .8, .6), '#7c8ba5', null, .45, SP_PH],                                                                              // quầng mắt đen
    ...spEye(5.2, -3.2, .36).map(p => [p[0], p[1], null, .45, [SP_PH, ['blinkS', 5.2, -3.2, 300]]]),
    [spOval(6.2, -1.9, 1.2, .95), '#fff7ed', '#e7d3b8', .25, SP_PH],
    [spR(7.1, -2.2, .42), '#475569', null, .45, SP_PH],
    ['M6.2 -1.3 Q6.6 -1 7 -1.3', null, '#7c8ba5', .25, [SP_PH, ['pandaJaw', 5.3, -1.3]]],
    ['M6 -3.5 L6 .9', null, '#4ade80', .9, ['pandaBamboo', 6, .9]],                                                                        // cây tre ngắn dần theo từng miếng cắn
    ['M5.4 -1.5 L6.6 -1.5 M5.4 -.1 L6.6 -.1', null, '#166534', .35, ['pandaBamboo', 6, .9]],
    ['M6 -3.3 C7 -4 8.2 -3.8 8.6 -3.1 C7.8 -2.8 6.8 -2.8 6 -3.3 Z', '#22c55e', null, .45, ['pandaBamboo', 6, .9]],
    [spR(6.7, -.2, .16), '#bbf7d0', null, .45, ['pandaCrumb', 6.7, -.2]], [spR(6.3, -.1, .13), '#bbf7d0', null, .45, ['pandaCrumb', 6.3, -.1, 180]],
    ['M2 -.4 C3.6 -.2 5 .2 5.8 1.2', null, '#7c8ba5', 1.8, ['pandaArm', 2, -.4]],                                                           // tay gần cầm tre đưa lên miệng
    [spR(5.8, 1.2, .75), '#7c8ba5', null, .45, ['pandaArm', 2, -.4]],
  ] }),

  monkey: spTrade('Khỉ', 'Nhanh nhẹn, vẫy đuôi', { gait: 'paws', legW: 1.25, legColor: '#78350f', tib: '#fcd9a6', parts: [
    ['M-4.4 -.2 C-6.2 -.8 -7.2 -2.2 -7.6 -3.8', null, '#a16207', 1.2, [['monkeyTail', -4.4, -.2]]],                                        // đuôi đốt 1 vẫy khi đi
    ['M-7.6 -3.8 C-8 -5.2 -7 -6.4 -5.8 -6.3', null, '#a16207', 1.05, [['monkeyTail', -4.4, -.2], ['monkeyTail2', -7.6, -3.8, 220]]],        // đốt 2 trễ pha như roi
    [spR(-5.8, -6.3, .5), '#78350f', null, .45, [['monkeyTail', -4.4, -.2], ['monkeyTail2', -7.6, -3.8, 220]]],
    ['M1.6 -.4 C2.6 .4 3.4 1 3.8 2', null, '#78350f', 1.3],                                                                                // tay xa
    ['M-4.6 .6 C-4.8 -2.6 -2.4 -3.6 -.4 -3 C1.8 -3.2 3.4 -1.8 3 .4 C2.6 2.4 -4.2 3 -4.6 .6 Z', '#a16207', '#78350f', .3],
    [spOval(.4, .8, 2, 1.2), '#fcd9a6'],
    [spR(3, -2.5, .85), '#fcd9a6', '#78350f', .3, [SP_MH, ['bearEar', 3, -2.5]]],                                                           // tai
    [spR(4.2, -2.4, 1.9), '#a16207', '#78350f', .3, SP_MH],
    [spOval(5.1, -2.1, 1.35, 1.1), '#fcd9a6', null, .45, SP_MH],
    ...spEye(5.3, -2.9, .4).map(p => [p[0], p[1], null, .45, [SP_MH, ['blinkS', 5.3, -2.9, 500]]]),
    ['M4.7 -3.5 L5.9 -3.3', null, '#78350f', .3, SP_MH],
    [spR(6.2, -2.2, .22), '#78350f', null, .45, SP_MH],
    ['M5.4 -1.3 Q6.2 -.9 6.7 -1.5', null, '#78350f', .3, SP_MH],
    ['M1.6 -.4 C2.8 .2 3.8 .8 4.4 1.8', null, '#78350f', 1.4, ['monkeyArm', 1.6, -.4]],                                                    // tay gần gãi đầu
    [spR(4.5, 1.9, .55), '#78350f', null, .45, ['monkeyArm', 1.6, -.4]],
  ] }),

  dog: spTrade('Chó', 'Vẫy đuôi theo giá', { gait: 'paws', legW: 1.3, legColor: '#c28a50', tib: '#fef3c7', parts: [
    ['M-4.6 -.8 C-5.8 -1.6 -6.4 -2.8 -6.6 -4.2', null, '#d6a066', 1.5, ['dogTail', -4.6, -.8]],                                            // đuôi vẫy nhanh
    ['M-4.8 .4 C-5 -2.4 -2.6 -2.8 -.6 -2.6 C1 -3.4 3 -2.6 3.4 -1 C3.8 1.6 1.4 2.4 -1 2 C-3.6 2.6 -4.7 2 -4.8 .4 Z', '#d6a066', '#a8703a', .3],
    [spOval(-1.4, -1.6, 1.9, 1), '#a8703a'],
    [spOval(6, -1.2, 1.35, .85), '#fef3c7', null, .45, SP_DH],
    ['M5.8 -.7 Q6.2 .9 6.7 -.6 Z', '#fb7185', null, .45, [SP_DH, ['pant', 6.2, -.7]]],                                                       // lưỡi thè thở
    [spOval(4.4, -1.9, 1.8, 1.6), '#d6a066', '#a8703a', .3, SP_DH],
    [spOval(6, -1.4, 1.35, .85), '#fef3c7', null, .45, SP_DH],
    [spR(7.2, -1.9, .45), '#111827', null, .45, SP_DH],
    ...spEye(5.1, -2.5, .4).map(p => [p[0], p[1], null, .45, [SP_DH, ['blinkS', 5.1, -2.5, 700]]]),
    ['M4.4 -3.2 L5.6 -2.9', null, '#7c4a1d', .3, SP_DH],
    ['M3.4 -3.2 C1.8 -3.2 1.2 -1 2.4 .3 C3.4 -.4 3.8 -1.6 3.8 -2.6 Z', '#7c4a1d', null, .45, [SP_DH, ['dogEar', 3.4, -3]]],                 // tai cụp bật theo bước chạy
  ] }),
});

// ---------- Chuyển động thân từng loài (tên, tâm quay x, y, lệch pha) ----------
const SP_BODY = {
  classic: [['skitter', 0, 0], ['breath', 0, 0]],
  mech: [['clank', 0, 0], ['breath', 0, 0]],
  robot: [['robotScan', 1, 0], ['breath', 0, 0]],
  crab: [['scuttle', 0, 0], ['breath', 0, 0]],
  beetle: [['hover', 0, 0], ['buzz', 0, 0], ['dart', 0, 0]],
  ufo: [['tilt', 0, 0], ['hover', 0, 0]],
  rabbit: [['squash', 0, 4.5], ['breath', 0, 3]],
  squirrel: [['squash', 0, 4], ['breath', 0, 3]],
  cat: [['trot', 0, 3], ['breathSlow', 0, 2]],
  bee: [['hover', 0, 0], ['buzz', 0, 0], ['dart', 0, 0]],
  dragonfly: [['hover', 0, 0], ['dart', 0, 0, 900]],
  crane: [['cranePitch', 0, 0]],
  bull: [['bullBody', -1, 3.5], ['trot', 0, 3], ['breathSlow', 0, 2]],
  bear: [['pandaBody', -3, 3.5], ['waddle', 0, 3], ['breathSlow', 0, 2]],
  monkey: [['bounce', 0, 3], ['breath', 0, 2]],
  dog: [['trot', 0, 3], ['breath', 0, 2]],
  eagle: [['glide', 0, 0]],
  shark: [['sharkBody', 2, 0], ['sharkShake', 2, 0], ['swim', 4, 0]],
  whale: [['whaleRoll', 0, 0], ['swim', 5, 0]],
  cheetah: [['gallop', 0, 3], ['breath', 0, 2]],
  owl: [['owlTilt', 0, 4], ['breathSlow', 0, 2]],
  turtle: [['plod', 0, 3], ['breathSlow', 0, 1]],
  heli: [['hover', 0, 0], ['buzz', 0, 0]],
  drone: [['hover', 0, 0], ['buzz', 0, 0]],
  rocket: [['shiver', 0, 0]],
};

// ---------- Mảnh phụ vẽ chồng lên thân ----------
const SP_OVER = {
  classic: [
    [spR(3.95, -1, .5) + spR(3.95, 1, .5), '#ffffff', null, .45],                                    // che đồng tử cũ
    [spR(3.95, -1, .38) + spR(3.95, 1, .38), '#06121f', null, .45, ['glance', 3.95, 0]],             // đồng tử đảo mắt
    ['M4.7 -.5 L6.2 -.2', null, '#ecfeff', .45, ['fangU', 4.7, -.5]],                                // càng đớp
    ['M4.7 .5 L6.2 .2', null, '#ecfeff', .45, ['fangL', 4.7, .5]],
  ],
  mech: [
    [spR(3.6, 0, 1.2), null, '#fb923c', .3, ['ping', 3.6, 0]],
    [spR(3.6, 0, 1.2), null, '#fb923c', .3, ['ping', 3.6, 0, 900]],
  ],
  robot: [['M4.4 0 L9.6 -3 L9.6 3 Z', 'rgba(34,211,238,.25)', null, .3, ['scanBeam', 4.4, 0]]],
  crab: [
    [spR(4.9, 0, .35), null, 'rgba(255,255,255,.85)', .25, ['bubble', 4.9, 0]],
    [spR(4.9, 0, .3), null, 'rgba(255,255,255,.85)', .25, ['bubble', 4.9, 0, 1100]],
  ],
  beetle: [
    ['M4.8 -.5 Q6 -.6 6.4 -1.8', null, '#e2e8f0', .35, ['whisk', 4.8, -.5]],
    ['M4.8 .5 Q6 .6 6.4 1.8', null, '#e2e8f0', .35, ['whisk', 4.8, .5, 200]],
  ],
  ufo: [
    [spR(-.3, 0, 4.9), null, '#a5f3fc', .3, ['ping', -.3, 0]],
    [spR(-.3, 0, 4.9), null, '#a5f3fc', .3, ['ping', -.3, 0, 900]],
  ],
  rabbit: [
    ['M3.3 -2.2 L4.5 -2.2', null, '#06121f', .7, ['blinkLine', 3.9, -2.2]],
    ['M4.6 -1 L6.5 -1.3 M4.6 -.8 L6.3 -.2', null, 'rgba(255,255,255,.8)', .22, ['whisk', 4.6, -.9]],
    ['M5.2 -1 Q5.6 -.7 6 -1', null, '#9f1239', .3, ['chew', 5.6, -.9]],
  ],
  squirrel: [
    ['M3.1 -3.3 L4.1 -3.3', null, '#06121f', .7, ['blinkLine', 3.6, -3.3]],
    [spR(4.4, 1.4, .2), '#d97706', null, .45, ['crumb', 4.4, 1.4]],
    [spR(4.9, 1.4, .15), '#78350f', null, .45, ['crumb', 4.9, 1.4, 700]],
  ],
  cat: [
    ['M3.7 -3 L4.9 -3', null, '#0b1220', .7, ['blinkLine', 4.3, -3]],
    ['M4.9 -1.7 L7 -2.1 M4.9 -1.5 L6.8 -.8', null, 'rgba(255,255,255,.85)', .22, ['whisk', 4.9, -1.6]],
    [spOval(5.8, -1.2, .35, .25), '#f472b6', null, .45, ['lick', 5.8, -1.2]],
  ],
  bee: [
    [spR(-2, -2.8, .25), '#fde047', null, .45, ['pollen', -2, -2.8]],
    [spR(1.5, 2.6, .2), '#fde047', null, .45, ['pollen', 1.5, 2.6, 1000]],
  ],
  dragonfly: [
    [spR(3.5, -1.05, .25), '#ffffff', null, .45, ['glint', 3.5, -1.05]],
    [spR(3.5, 1.05, .25), '#ffffff', null, .45, ['glint', 3.5, 1.05, 600]],
  ],
  crane: [['M-3.4 0 L-7 -1.2 L-6.4 .2 L-7 1.6 L-3.4 .8 Z', '#e2e8f0', '#94a3b8', .25, ['fan', -3.4, .4]]],
  shark: [
    ['M-9 -1 L-12.5 -1.2 M-9.4 1 L-13 1.3', null, 'rgba(186,230,253,.7)', .3, ['wake', -9, 0]],
    [spR(6.9, -.3, .3), null, 'rgba(255,255,255,.85)', .25, ['bubble', 6.9, -.3]],
  ],
  whale: [
    [spR(7.2, -.2, .3), null, 'rgba(255,255,255,.85)', .25, ['bubble', 7.2, -.2]],
    [spR(7.4, .4, .25), null, 'rgba(255,255,255,.85)', .25, ['bubble', 7.4, .4, 1100]],
  ],
  cheetah: [
    ['M5.7 -1.3 Q6.3 -.6 5.7 -.3', '#f472b6', null, .45, ['pant', 5.8, -1.3]],
    [spR(-3, 4.8, .4), 'rgba(214,194,160,.6)', null, .45, ['kick', -3, 4.8]],
    [spR(1.6, 4.9, .35), 'rgba(214,194,160,.6)', null, .45, ['kick', 1.6, 4.9, 260]],
  ],
  turtle: [
    [spR(7.4, -1.5, .3), null, 'rgba(255,255,255,.85)', .25, ['bubble', 7.4, -1.5]],
    ['M-3.4 -3.6 Q-1.6 -4.4 0 -4.1', null, 'rgba(255,255,255,.8)', .5, ['glint', -1.5, -4]],
  ],
  rocket: [
    ['M-8 -.8 C-11 -.4 -12.6 0 -13.6 0 C-12.6 0 -11 .4 -8 .8 Z', '#fde68a', null, .45, ['flicker', -8, 0]],
    [spR(-9, -.6, .25), '#fef08a', null, .45, ['spark', -9, -.6]],
    [spR(-9, .6, .22), '#fb923c', null, .45, ['spark', -9, .6, 250]],
    [spR(-10, 0, .6), 'rgba(226,232,240,.5)', null, .45, ['smoke', -10, 0]],
  ],
};

// Gói từng mẫu: thân + mảnh phụ đều đi qua hệ chuyển động chung (một lần cho mỗi mẫu)
function spEnhance(id) {
  const s = SP_SKINS[id];
  if (!s || s._enh) return;
  s._enh = true;
  const body = SP_BODY[id] || [], over = (SP_OVER[id] || []).map(spNormPart), cb = s.canvasBody, sb = s.svgBody;
  s.canvasBody = function (ctx, color, t) {
    ctx.save();
    spMovesCtx(ctx, body, t);
    cb.call(this, ctx, color, t);
    over.forEach(p => spPartCtx(ctx, p, color, t));
    ctx.restore();
  };
  s.svgBody = function (o) { return spThin(spMovesSvg(body, sb.call(this, o) + over.map(p => spPartSvg(p, o)).join(''))); };
}

Object.assign(SP_SKINS, {
  eagle: spTrade('Đại bàng', 'Sải cánh săn điểm vào', { parts: [
    ['M.8 -.6 C0 -4 -2.6 -6.6 -6.6 -7 L-5.2 -5.8 L-6.4 -5 L-4.8 -4.2 L-5.4 -3 C-3.4 -2 -2.4 -.6 -1.6 .2 Z', '#78350f', null, .45, ['flapA', .4, -.4, 120]],   // cánh xa vỗ trễ nhịp
    ['M-3.6 -.2 L-7.4 -.8 L-6.8 .5 L-7.4 1.8 L-3.4 1 Z', '#f8fafc', null, .45, ['eTail', -3.6, .3]],                                                      // đuôi xoè khép theo nhịp vỗ
    ['M-4 .2 C-2.8 -1.8 1.4 -2 3.4 -1.2 C3.8 .6 1.4 1.8 -.8 1.8 C-2.4 1.8 -3.4 1.2 -4 .2 Z', 'B'],
    ['M-.6 1.6 L-1 3 L-.2 3.4 M-1 3 L-1.8 3.4', null, '#facc15', .45, ['talon', -.6, 1.6]],                                                                  // móng co duỗi
    [spR(3.8, -1.5, 1.5), '#f8fafc', '#cbd5e1', .3, ['eHead', 3.4, -.8]],                                                                                   // đầu quét trái phải
    ['M4.9 -2.3 C6.6 -2.2 7.2 -1.2 6.6 .1 C6.4 -.8 5.8 -.8 4.9 -.7 Z', '#facc15', '#a16207', .2, ['eHead', 3.4, -.8]],
    ...spEye(4.4, -1.9, .42).map(p => [p[0], p[1], null, .45, [['eHead', 3.4, -.8], ['blinkS', 4.4, -1.9, 900]]]),
    ['M3.7 -2.6 L5.1 -2.2', null, '#78350f', .35, ['eHead', 3.4, -.8]],
    ['M1.8 -.4 C1.4 -3.6 -1 -6.4 -4.8 -7.4 L-3.6 -6 L-4.8 -5.4 L-3.2 -4.6 L-4 -3.4 C-2.4 -2.6 -1.2 -.6 -.6 .4 Z', 'B', undefined, .45, ['flapA', .6, -.2]],
  ] }),

  shark: spTrade('Cá mập', 'Rình mồi, lao tới đớp', { parts: [
    ['M-8.6 -.2 L-12 .5 M-8.8 .6 L-11.4 1.4', null, 'rgba(186,230,253,.5)', .4, ['wake', -8.6, 0]],                                       // vệt nước sau đuôi
    // Đuôi uốn theo sóng: đốt 1 -> đốt 2 trễ pha -> vây đuôi, thêm cú quẫy mạnh khi lao tới
    ['M-2.6 -1 C-4.2 -.8 -5.2 -.4 -5.6 0 C-5.2 .5 -4.2 .8 -2.6 1.1 Z', 'B', undefined, .45, [['sharkWave1', -2.6, 0], ['tailKick', -2.6, 0]]],
    ['M-5.2 0 L-9.2 -3.8 C-8.2 -1.6 -7.8 -.7 -7.6 0 C-7.8 .9 -8 1.8 -8.6 3 Z', 'B', undefined, .45, [['sharkWave1', -2.6, 0], ['tailKick', -2.6, 0], ['sharkWave2', -5.2, 0, 260]]],
    ['M-1.4 -1.8 L-1.8 -5.4 C.2 -4.4 1.4 -3.2 2 -1.8 Z', 'B', undefined, .45, [['sharkFinUp', -1.4, -1.8], ['finSway', -1.4, -1.8, 200]]],     // vây lưng dựng khi rình
    ['M-3.2 .3 C-1.6 -2.4 3.6 -3 7.6 -.2 C5 2.4 -1 2.8 -3.2 .6 Z', 'B'],                                                                 // thân
    ['M-2.2 1.3 C0 .9 4 .8 7.2 .2 C4.6 2.2 0 2.6 -2.2 1.5 Z', '#f1f5f9'],
    ['M1.8 -1 C1.4 -.4 1.4 .2 1.8 .8 M.8 -1 C.4 -.4 .4 .2 .8 .8', null, 'rgba(5,13,24,.45)', .3, ['gill', 1.3, 0]],                          // mang phập phồng
    ['M3.6 .9 L7.3 .05 L6.9 1.3 L4 1.9 Z', '#7f1d1d', null, .45, ['sharkJaw', 3.6, 1]],                                                    // khoang miệng đỏ khi há
    ['M3.8 1 L7 .3 L6.6 1.5 L4 1.8 Z', '#cbd5e1', '#94a3b8', .25, ['sharkJaw', 3.6, 1]],                                                   // hàm dưới
    ['M4 1 L4.3 1.7 L4.7 .9 L5.1 1.5 L5.5 .8 L5.9 1.3 L6.3 .7', null, '#ffffff', .3, ['sharkJaw', 3.6, 1]],
    ['M4.4 .55 L4.7 -.1 L5 .5 L5.4 -.1 L5.7 .45 L6.1 -.1 L6.4 .3', null, '#ffffff', .3],                                                  // răng hàm trên
    ...spEye(4.8, -.8, .5).map(p => [p[0], p[1], null, .45, [['sharkEyeSq', 4.8, -.8], ['blinkS', 4.8, -.8, 500]]]),
    [spR(4.9, -.8, .85), 'rgba(239,68,68,.4)', null, .45, ['sharkRage', 4.9, -.8]],                                                         // mắt đỏ khi săn
    [spR(5.4, -.2, .12), 'rgba(5,13,24,.5)', null, .45],
    ['M.6 1.2 L-1.4 4.2 C.4 3.8 2 2.8 2.8 1.4 Z', 'B', undefined, .45, ['pect', .6, 1.2]],                                                   // vây ngực lái
    // Cá mồi nhỏ: xuất hiện phía trước, hoảng loạn quẫy đuôi, bị đớp rồi vỡ thành vảy
    [spOval(12, -.5, 1.7, .9), '#fbbf24', '#b45309', .25, ['preyFish', 12, -.5]],
    ['M10.4 -.5 L9.2 -1.4 L9.2 .4 Z', '#f59e0b', null, .45, [['preyFish', 12, -.5], ['preyWig', 10.4, -.5]]],
    [spR(13, -.7, .22), '#0f172a', null, .45, ['preyFish', 12, -.5]],
    [spR(7.6, .3, .3), '#fcd34d', null, .45, ['scaleA', 7.6, .3]], [spR(7.4, .4, .26), '#fbbf24', null, .45, ['scaleB', 7.4, .4]],
    [spR(7.7, .5, .24), '#fde68a', null, .45, ['scaleC', 7.7, .5]], [spR(7.5, .1, .22), '#f59e0b', null, .45, ['scaleD', 7.5, .1]],           // vảy bắn tung toé
    [spR(6.9, -1.5, .3), null, 'rgba(255,255,255,.85)', .25, ['bubble', 6.9, -1.5]], [spR(1.2, -2.2, .25), null, 'rgba(255,255,255,.7)', .25, ['bubble', 1.2, -2.2, 900]],
  ] }),

  whale: spTrade('Cá voi', 'Cá voi gom hàng', { parts: [
    ['M2.8 -3 C2.8 -5 1.4 -5.8 .4 -5 M2.8 -3 C2.8 -5.4 4.2 -6.2 5.2 -5.2 M2.8 -3 L2.8 -5.8', null, '#7dd3fc', .5, ['spoutBlow', 2.8, -3]],   // phun nước định kỳ
    ['M-5 -.4 C-6.4 -1 -6.6 -2.6 -8.4 -3.4 C-6.6 -4 -5.8 -3 -5.6 -2.4 C-5.4 -3.4 -4.6 -4.2 -3.2 -3.8 C-4.6 -2.8 -4.2 -1.4 -3.6 -.4 Z', 'B', undefined, .45, ['fluke', -4.4, 0]],
    ['M-5.4 0 C-3.6 -2 -1 -3.6 3 -3.2 C6.4 -2.8 7.6 -.6 7 1.2 C6 3.4 -.6 3.6 -3 2 C-4.2 1.4 -5 .8 -5.4 0 Z', 'B'],
    ['M-1.8 2.6 C1 2 4.6 1.8 7 1 C6 3.4 1 3.6 -1.8 2.6 Z', '#e0f2fe'],
    ['M3.4 1.3 Q5.2 1.9 6.9 .8', null, '#0f172a', .35], ['M.4 2.6 L4 2.5 M1 3 L3.6 3', null, 'rgba(15,23,42,.4)', .2],
    ...spEye(4.6, -.2, .55).map(p => [p[0], p[1], null, .45, ['blinkS', 4.6, -.2, 1300]]),
    ['M1 1.4 C.8 3 -.4 4 -1.8 4 C-1 2.8 -.8 2 -.4 1.2 Z', 'B', undefined, .45, ['pect', 1, 1.4, 500]],
  ] }),

  cheetah: spTrade('Báo săn', 'Lướt sóng nhanh', { gait: 'paws', legW: 1.2, tib: '#fef3c7', parts: [
    ['M-4.4 -.8 C-6.8 -.6 -7.4 -2.2 -9.2 -2.8', null, 'B', 1, ['cheetahTail', -4.4, -.8]],
    [spR(-9.2, -2.8, .6), '#1f2937', null, .45, [['cheetahTail', -4.4, -.8], ['flick', -9.2, -2.8]]],
    ['M-4.8 0 C-4.8 -2 -2.4 -2.2 -.8 -1.4 C.6 -2.6 3.2 -2.2 3.4 -.4 C3.4 1.8 1 2.2 -.4 1.2 C-2 .8 -3.2 2.4 -4.2 1.8 Z', 'B'],
    ['M3.4 -3.6 L3.6 -5 L4.8 -4 Z', 'B', undefined, .45, [['cheetahHead', 3.4, -1.6], ['ear', 3.8, -4.2]]],
    [spOval(4.4, -2.5, 1.8, 1.6), 'B', undefined, .45, ['cheetahHead', 3.4, -1.6]],                               // đầu giữ thăng bằng ngược nhịp thân
    [spOval(5.6, -2, .9, .7), '#fef3c7', null, .45, ['cheetahHead', 3.4, -1.6]],
    [spR(6.4, -2.3, .32), '#1f2937', null, .45, ['cheetahHead', 3.4, -1.6]],
    ...spEye(4.9, -3, .45).map(p => [p[0], p[1], null, .45, [['cheetahHead', 3.4, -1.6], ['blinkS', 4.9, -3, 200]]]),
    ['M5 -2.6 Q4.8 -1.8 5.5 -1.2', null, '#1f2937', .3, ['cheetahHead', 3.4, -1.6]],
    [spR(-3.6, -.2, .4) + spR(-2.4, -1, .35) + spR(-2.2, .6, .4) + spR(-.8, -.4, .35) + spR(.8, -1.2, .4) + spR(1.2, .4, .35) + spR(2.4, -.4, .3), '#1f2937'],
  ] }),

  owl: spTrade('Cú mèo', 'Kiên nhẫn phân tích', { parts: [
    ['M-1.6 4 L-1.8 5.4 M-1.6 4 L-.8 5.2 M1.6 4 L1.8 5.4 M1.6 4 L.8 5.2', null, '#fbbf24', .5, ['flex', 0, 4]],
    ['M-4 -6 L-2 -4.6 C-.6 -5.2 .6 -5.2 2 -4.6 L4 -6 C4.4 -3.6 4.6 -1 4 1.4 C3.2 5.6 -3.2 5.6 -4 1.4 C-4.6 -1 -4.4 -3.6 -4 -6 Z', 'B'],
    [spOval(0, 2, 2.2, 2.4), '#fef3c7'], ['M-1 1.2 l.5 .5 l.5 -.5 M0 2.6 l.5 .5 l.5 -.5 M-1.4 2.8 l.5 .5 l.5 -.5', null, '#a16207', .25],
    ['M-3.8 -.6 C-5.4 1 -4.8 3.2 -2.6 3.8 C-2.6 2.2 -2.8 .8 -3.8 -.6 Z', 'B', undefined, .45, ['wingRuf', -3.8, -.6]],        // cánh xù lông
    ['M3.8 -.6 C5.4 1 4.8 3.2 2.6 3.8 C2.6 2.2 2.8 .8 3.8 -.6 Z', 'B', undefined, .45, ['wingRuf', 3.8, -.6, 900]],
    [spR(-1.7, -2.4, 1.7) + spR(1.7, -2.4, 1.7), '#fef3c7', '#a16207', .25],
    [spR(-1.7, -2.4, 1.05) + spR(1.7, -2.4, 1.05), '#f59e0b', null, .45, ['blinkS', 0, -2.4]],
    [spR(-1.7, -2.4, .55) + spR(1.7, -2.4, .55), '#06121f', null, .45, [['glance', 0, -2.4], ['blinkS', 0, -2.4]]],   // đồng tử đảo rồi chớp
    ['M-.7 -1.4 L.7 -1.4 L0 .3 Z', '#fbbf24', '#a16207', .2, ['beakTap', 0, -1.4]],                                    // mỏ gõ nhẹ
  ] }),

  turtle: spTrade('Rùa', 'Nắm giữ dài hạn', { gait: 'paws', legW: 1.9, tib: '#86efac', parts: [
    ['M-4.8 1.2 L-6.8 2 L-4.4 2.2 Z', '#4ade80', null, .45, ['tailWig', -4.8, 1.4]],
    ['M3 1 C4 .8 4.2 -1.6 5.8 -1.8 C7.6 -1.9 7.8 .4 6.4 .8 C5 1 4.8 2.2 3.2 2.2 Z', '#4ade80', '#dcfce7', .3, ['turtleHead', 3, 1.5]],   // thò đầu ra, rụt vào
    ...spEye(6.5, -.8, .45).map(p => [p[0], p[1], null, .45, [['turtleHead', 3, 1.5], ['blinkS', 6.5, -.8, 400]]]),
    ['M-5.2 1.8 C-5 -2.6 -2.6 -4.4 -.4 -4.4 C2.2 -4.4 4.2 -2 4.2 1.8 Z', 'B', undefined, .45, ['shellBreath', 0, 1.9]],
    ['M-2.4 -2.8 L.8 -2.8 L2 -.8 L.6 1 L-2.2 1 L-3.6 -.8 Z M-2.4 -2.8 L-3.2 -3.4 M.8 -2.8 L1.8 -3.4 M2 -.8 L3.8 -.6 M-3.6 -.8 L-5 -.4 M.6 1 L1.2 1.8 M-2.2 1 L-2.8 1.8', null, 'rgba(5,13,24,.45)', .4, ['shellBreath', 0, 1.9]],
    [spOval(-.5, 1.9, 4.9, .6), '#fde68a'],
  ] }),

  // Trực thăng và drone nhìn từ trên xuống, phong cách tương lai / ngoài hành tinh (tím, xanh lục, cyan phát sáng)
  heli: spTrade('Trực thăng', 'Phi thuyền cánh quạt', { side: false, parts: [
    ['M-3 -.55 L-9.2 -.35 L-9.2 .35 L-3 .55 Z', 'B'],                                                                           // đuôi
    ['M-9.6 -2.2 L-8.2 -.3 L-8.2 .3 L-9.6 2.2 Z', '#22d3ee', null, .45],                                                      // cánh ổn định
    [spR(-9.2, 0, 1.7), 'rgba(167,139,250,.18)', 'rgba(196,181,253,.5)', .3],
    ['M-9.2 -1.7 L-9.2 1.7', null, '#e9d5ff', .5, ['rotor', -9.2, 0]],                                                          // cánh quạt đuôi
    [spOval(-.4, -3, 2, .75), '#475569', '#94a3b8', .25], [spOval(-.4, 3, 2, .75), '#475569', '#94a3b8', .25],                   // khoang phụ
    [spR(1.4, -3, .38), '#a3e635', null, .45, ['twinkle', 1.4, -3]], [spR(1.4, 3, .38), '#a3e635', null, .45, ['twinkle', 1.4, 3, 700]],
    [spOval(0, 0, 4.6, 2.7), 'B'],                                                                                              // thân phi thuyền
    ['M-3.4 -1 C-1 -1.8 1 -1.8 3 -1', null, 'rgba(255,255,255,.35)', .3],
    [spOval(1.9, 0, 2.3, 1.5), 'rgba(103,232,249,.78)', '#a5f3fc', .3],                                                         // buồng lái phát sáng
    ['M1 -.7 Q2 -1.1 3 -.6', null, 'rgba(255,255,255,.85)', .3, ['twinkle', 2, -.8]],
    [spR(4.4, 0, .4), '#a3e635', null, .45, ['twinkle', 4.4, 0, 300]],
    [spR(-.8, 0, 7), 'rgba(167,139,250,.09)', 'rgba(196,181,253,.38)', .3],                                                     // đĩa cánh quạt chính
    ['M-.8 0 L6.2 0 M-.8 0 L-4.3 -6.06 M-.8 0 L-4.3 6.06', null, 'rgba(233,213,255,.45)', .9, ['rotorMain', -.8, 0, 60]],      // vệt mờ
    ['M-.8 0 L6.2 0 M-.8 0 L-4.3 -6.06 M-.8 0 L-4.3 6.06', null, '#e9d5ff', .6, ['rotorMain', -.8, 0]],
    [spR(-.8, 0, 1.05), '#a78bfa', '#f5f3ff', .3, ['twinkle', -.8, 0]],                                                         // lõi trục
  ] }),

  drone: spTrade('Drone', 'Drone 4 cánh quạt', { side: false, parts: [
    ['M-3.4 -3.4 L3.4 3.4 M-3.4 3.4 L3.4 -3.4', null, '#64748b', 1.3],                                                         // 4 càng
    ['M-3.4 -3.4 L3.4 3.4 M-3.4 3.4 L3.4 -3.4', null, '#94a3b8', .4],
    ...[[-4.9, -4.9, '#f472b6'], [-4.9, 4.9, '#f472b6'], [4.9, -4.9, '#a3e635'], [4.9, 4.9, '#a3e635']].flatMap(([x, y, led], n) => [
      [spR(x, y, 3), 'rgba(167,139,250,.14)', 'rgba(196,181,253,.55)', .3],
      ['M' + (x - 2.8) + ' ' + y + ' L' + (x + 2.8) + ' ' + y, null, 'rgba(233,213,255,.45)', .9, ['rotor', x, y, n * 23 + 40]],
      ['M' + (x - 2.8) + ' ' + y + ' L' + (x + 2.8) + ' ' + y, null, '#f5f3ff', .5, ['rotor', x, y, n * 23]],                    // cánh quạt quay
      [spR(x, y, .5), led, null, .45, ['twinkle', x, y, n * 300]],
    ]),
    [spR(0, 0, 3.7), 'rgba(163,230,53,.18)', '#a3e635', .35],                                                                   // vòng sáng
    [spR(0, 0, 3), 'B'],
    [spOval(0, 0, 1.7, 1.2), '#a3e635', '#ecfccb', .25],                                                                        // lõi hình mắt ngoài hành tinh
    [spOval(.1, 0, .4, 1), '#052e16', null, .45, ['glance', 0, 0]],
    [spR(2.7, 0, .3), '#22d3ee', null, .45, ['twinkle', 2.7, 0]],
  ] }),

  rocket: spTrade('Tên lửa', 'Giá phóng mạnh', { side: false, parts: [
    ['M-4.2 -1.4 C-6 -2 -8 -.8 -10 0 C-8 .8 -6 2 -4.2 1.4 Z', '#fb923c', null, .45, ['flameA', -4.2, 0]],
    ['M-4.2 -.8 C-5.4 -.9 -6.4 -.3 -7.4 0 C-6.4 .3 -5.4 .9 -4.2 .8 Z', '#fef08a', null, .45, ['flameB', -4.2, 0]],
    ['M-1.6 -2 L-5.2 -4.6 L-4.2 -1.4 Z', '#ef4444', '#fecaca', .3, ['finWob', -1.6, -2]],
    ['M-1.6 2 L-5.2 4.6 L-4.2 1.4 Z', '#ef4444', '#fecaca', .3, ['finWob', -1.6, 2, 600]],
    ['M-4.4 -1.8 C-1 -3 4 -2.8 7 0 C4 2.8 -1 3 -4.4 1.8 Z', 'B'],
    ['M4.6 -1.7 C5.6 -1.2 6.4 -.6 7 0 C6.4 .6 5.6 1.2 4.6 1.7 Z', '#ef4444'],
    [spR(1.6, 0, 1.25), '#67e8f9', '#f8fafc', .5], [spR(1.2, -.4, .35), '#ffffff', null, .45, ['twinkle', 1.2, -.4]],
  ] }),
});
Object.keys(SP_SKINS).forEach(spEnhance);
// ---------- Nhịp bước chân riêng từng loài (ghi đè spLegPhase gốc) ----------
const SP_PHASE_FN = {
  cheetah: (k, s, p) => p + (k ? Math.PI * .7 : 0),                          // phi nước đại: cặp chân trước cùng pha, cặp sau cùng pha
  bull: (k, s, p) => p + (k ? Math.PI : 0) + (s > 0 ? 0 : Math.PI),          // chạy nước kiệu: chân chéo cùng pha
  bear: (k, s, p) => p + (k ? Math.PI * .5 : 0) + (s > 0 ? 0 : Math.PI),     // bước lệch nhịp nặng nề
  turtle: (k, s, p) => p + (k ? Math.PI : 0) + (s > 0 ? 0 : Math.PI),
  dog: (k, s, p) => p + (k ? Math.PI : 0) + (s > 0 ? 0 : Math.PI),
  monkey: (k, s, p) => p + (k ? Math.PI * .8 : 0) + (s > 0 ? 0 : Math.PI),
};
function spLegPhase(skinId, k, side, phase) {
  const id = skinId || spActiveSkinId();
  if (SP_PHASE_FN[id]) return SP_PHASE_FN[id](k, side, phase);
  return spSkin(skinId).gait === 'hop' ? phase : phase + k * Math.PI / 2 + (side > 0 ? Math.PI : 0);
}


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

// ---------- Kiểu "bắn" thay cho tơ nhện (tuỳ chọn; mặc định theo từng con) ----------
const SP_SHOTS = {
  silk:   { name: 'Tơ nhện' },
  water:  { name: 'Bắn nước' },
  laser:  { name: 'Tia laser' },
  fire:   { name: 'Phun lửa' },
  bubble: { name: 'Bong bóng' },
};
// Con nào không có trong bảng thì bắn tơ nhện như cũ
const SP_SKIN_SHOT = { shark: 'water', whale: 'water', turtle: 'bubble', bull: 'fire', rocket: 'fire', heli: 'laser', drone: 'laser', ufo: 'laser', robot: 'laser', mech: 'laser' };
function spShotType() {
  const opt = spOptions.shot;
  if (opt && opt !== 'auto' && SP_SHOTS[opt]) return opt;
  return SP_SKIN_SHOT[spActiveSkinId()] || 'silk';
}
// Đổi kiểu dáng đường bắn (path SVG của tơ). Trả về true nếu là kiểu riêng (không phải tơ nhện)
function spApplySilkStyle(silk, type, firing, realtime, done) {
  if (type === 'silk' || !SP_SHOTS[type]) { silk.style.stroke = ''; silk.style.filter = ''; silk.style.strokeLinecap = ''; return false; }
  const w = realtime ? 1.2 : 1;
  const conf = {
    water:  { c: '#7dd3fc', g: '#38bdf8', w: 3.2, dash: '1 6', rest: 'rgba(125,211,252,.5)', rw: 1.6 },
    laser:  { c: '#f472b6', g: '#ec4899', w: 2.4, dash: 'none', rest: 'rgba(244,114,182,.55)', rw: 1.2 },
    fire:   { c: '#fb923c', g: '#ef4444', w: 3.4, dash: '7 3', rest: 'rgba(249,115,22,.55)', rw: 1.5 },
    bubble: { c: 'rgba(186,230,253,.85)', g: '#7dd3fc', w: 3.6, dash: '.1 7', rest: 'rgba(186,230,253,.4)', rw: 1.4 },
  }[type];
  silk.style.stroke = firing ? conf.c : conf.rest;
  silk.style.strokeWidth = String((firing ? conf.w : conf.rw) * w);
  silk.style.strokeDasharray = firing ? conf.dash : 'none';
  silk.style.strokeLinecap = 'round';
  silk.style.filter = firing ? 'drop-shadow(0 0 3px ' + conf.g + ')' : '';
  return true;
}
// Hạt/tia bắn vẽ lên canvas: ctx toạ độ stage; (sx,sy)->(tx,ty) là phần đã bắn tới; burst = ms kể từ lúc chạm đích (<0: chưa chạm)
function spDrawShotFx(ctx, type, sx, sy, tx, ty, now, firing, burst, ex, ey) {
  const dx = tx - sx, dy = ty - sy, len = Math.hypot(dx, dy);
  if (len < 2) return;
  const ux = dx / len, uy = dy / len, px = -uy, py = ux;
  const h = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  ctx.save();
  if (firing) {
    const N = Math.max(6, Math.min(26, Math.round(len / 9)));
    for (let i = 0; i < N; i++) {
      const u = ((now / (type === 'laser' ? 260 : 520)) + i / N) % 1, d = u * len, j = (h(i, 1) - .5) * 2;
      let x = sx + ux * d, y = sy + uy * d;
      if (type === 'water') {
        const spread = u * 3.2 * j; x += px * spread; y += py * spread + u * u * 2.2;     // giọt hơi rơi cong về cuối
        ctx.fillStyle = 'rgba(186,230,253,' + (0.95 - u * .4).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(x, y, 1 + h(i, 2) * 1.3, 0, 7); ctx.fill();
      } else if (type === 'fire') {
        const spread = u * 4 * j; x += px * spread; y += py * spread;
        const r = 1.6 + u * 2.8 * (.6 + h(i, 3) * .6);
        ctx.fillStyle = 'rgba(' + (u < .35 ? '253,224,71' : u < .7 ? '251,146,60' : '239,68,68') + ',' + (0.85 * (1 - u * .8)).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      } else if (type === 'bubble') {
        const sway = Math.sin(now / 240 + i * 1.7) * 2.4;
        x += px * sway; y += py * sway - u * 3;
        const r = 1.6 + h(i, 4) * 2.2;
        ctx.strokeStyle = 'rgba(224,242,254,.85)'; ctx.lineWidth = .8;
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.beginPath(); ctx.arc(x - r * .3, y - r * .3, r * .22, 0, 7); ctx.fill();
      } else if (type === 'laser' && i % 4 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(x, y, 1.1, 0, 7); ctx.fill();
      }
    }
    // Đầu tia: quầng sáng ở mũi
    const col = { water: '125,211,252', fire: '251,146,60', laser: '244,114,182', bubble: '186,230,253' }[type];
    const g = ctx.createRadialGradient(tx, ty, 0, tx, ty, 9);
    g.addColorStop(0, 'rgba(' + col + ',.85)'); g.addColorStop(1, 'rgba(' + col + ',0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(tx, ty, 9, 0, 7); ctx.fill();
    if (type === 'laser') { ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = .9; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke(); }
  }
  // Toé nước / tia lửa / vỡ bong bóng khi chạm đích
  if (burst >= 0 && burst < 520 && ex != null) {
    const q = burst / 520;
    for (let k = 0; k < 10; k++) {
      const a = k / 10 * Math.PI * 2 + h(k, 7), r = 4 + q * (9 + h(k, 8) * 8);
      const x = ex + Math.cos(a) * r, y = ey + Math.sin(a) * r + (type === 'water' ? q * q * 7 : 0);
      if (type === 'bubble') { ctx.strokeStyle = 'rgba(224,242,254,' + (1 - q).toFixed(2) + ')'; ctx.lineWidth = .8; ctx.beginPath(); ctx.arc(x, y, 1.4 + h(k, 9) * 1.6, 0, 7); ctx.stroke(); }
      else {
        ctx.fillStyle = (type === 'water' ? 'rgba(186,230,253,' : type === 'fire' ? 'rgba(251,191,36,' : 'rgba(244,114,182,') + (1 - q).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(x, y, (type === 'laser' ? 1.1 : 1.8) * (1 - q * .5), 0, 7); ctx.fill();
      }
    }
  }
  ctx.restore();
}

// Kiểu bắn riêng cho nhện Entry: at(t, side) trả [x, y] trên đường cong (t 0..1), reach = phần đã bay tới
function spDrawShotCurve(ctx, type, at, reach, age, fade, now) {
  const h = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  const col = { water: '125,211,252', fire: '251,146,60', laser: '244,114,182', bubble: '186,230,253' }[type];
  if (!col) return;
  const line = (alpha, w, c) => {
    ctx.strokeStyle = 'rgba(' + (c || col) + ',' + (alpha * fade).toFixed(3) + ')'; ctx.lineWidth = w;
    ctx.beginPath();
    for (let i = 0; i <= 30; i++) { const q = at(i / 30, 0); ctx[i ? 'lineTo' : 'moveTo'](q[0], q[1]); }
    ctx.stroke();
  };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (type === 'laser') { line(.28, 4); line(.95, 1, '255,255,255'); }
  else if (type === 'water') line(.22, 2.4);
  else if (type === 'fire') line(.2, 3.2);
  const N = 22;
  for (let i = 0; i < N; i++) {
    const u = ((now / (type === 'laser' ? 260 : 520)) + i / N) % 1, j = (h(i, 1) - .5) * 2.6;
    const q = at(u, j);
    let x = q[0], y = q[1];
    if (type === 'water') {
      y += u * u * 2;
      ctx.fillStyle = 'rgba(186,230,253,' + ((0.95 - u * .4) * fade).toFixed(2) + ')';
      ctx.beginPath(); ctx.arc(x, y, 1 + h(i, 2) * 1.2, 0, 7); ctx.fill();
    } else if (type === 'fire') {
      const r = 1.5 + u * 2.6 * (.6 + h(i, 3) * .6);
      ctx.fillStyle = 'rgba(' + (u < .35 ? '253,224,71' : u < .7 ? '251,146,60' : '239,68,68') + ',' + (0.85 * (1 - u * .8) * fade).toFixed(2) + ')';
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    } else if (type === 'bubble') {
      y -= u * 3;
      const r = 1.5 + h(i, 4) * 2;
      ctx.strokeStyle = 'rgba(224,242,254,' + (.85 * fade).toFixed(2) + ')'; ctx.lineWidth = .8;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,' + (.8 * fade).toFixed(2) + ')'; ctx.beginPath(); ctx.arc(x - r * .3, y - r * .3, r * .22, 0, 7); ctx.fill();
    } else if (type === 'laser' && i % 4 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,' + (.9 * fade).toFixed(2) + ')'; ctx.beginPath(); ctx.arc(x, y, 1.1, 0, 7); ctx.fill();
    }
  }
  // Đầu tia + toé khi chạm đích
  const [hx, hy] = at(1, 0);
  const g = ctx.createRadialGradient(hx, hy, 0, hx, hy, 9);
  g.addColorStop(0, 'rgba(' + col + ',' + (.85 * fade).toFixed(2) + ')'); g.addColorStop(1, 'rgba(' + col + ',0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(hx, hy, 9, 0, 7); ctx.fill();
  const burst = (age - 0.74) * 1000;
  if (burst >= 0 && burst < 700) {
    const qq = burst / 700;
    for (let k = 0; k < 10; k++) {
      const a = k / 10 * Math.PI * 2 + h(k, 7), r = 4 + qq * (9 + h(k, 8) * 8);
      const x = hx + Math.cos(a) * r, y = hy + Math.sin(a) * r + (type === 'water' ? qq * qq * 7 : 0);
      if (type === 'bubble') { ctx.strokeStyle = 'rgba(224,242,254,' + (1 - qq).toFixed(2) + ')'; ctx.lineWidth = .8; ctx.beginPath(); ctx.arc(x, y, 1.4 + h(k, 9) * 1.6, 0, 7); ctx.stroke(); }
      else {
        ctx.fillStyle = (type === 'water' ? 'rgba(186,230,253,' : type === 'fire' ? 'rgba(251,191,36,' : 'rgba(244,114,182,') + (1 - qq).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(x, y, (type === 'laser' ? 1.1 : 1.8) * (1 - qq * .5), 0, 7); ctx.fill();
      }
    }
  }
}

// ---------- Nhện canvas (radar, tuần tra, hiệu ứng) ----------
const spFlipState = new WeakMap();   // chống lật nhấp nháy theo từng canvas
function spDrawMiniSpider(ctx, x, y, r, color, phase = 0, heading = 0, curl = 0, skinId, flipKey) {
  const skin = spSkin(skinId), L = skin.leg, k = r / 5.2 * (skinId ? 1 : spSize());
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading); ctx.scale(k, k);
  if (skin.side) {
    const m = ctx.getTransform(), c = m.a / (Math.hypot(m.a, m.b) || 1), t = performance.now();
    const stateKey = flipKey || ctx.canvas;
    let st = spFlipState.get(stateKey);
    if (!st) { st = { flip: c < 0 ? -1 : 1, at: t }; spFlipState.set(stateKey, st); }
    const want = c < -0.4 ? -1 : c > 0.4 ? 1 : st.flip;            // vùng gần thẳng đứng: giữ hướng cũ
    if (want !== st.flip && t - st.at > 450) { st.flip = want; st.at = t; }
    const n = spUprightMatrix(m, st.flip);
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
      ctx.strokeStyle = L.color || color; ctx.lineWidth = L.width;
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
  const legAttr = o.legStroke ? ' class="sp-fem" fill="none" stroke="' + o.legStroke + '" stroke-width="0.8" stroke-linecap="round" stroke-linejoin="round"' : ' class="sp-shot-legs"';
  for (let i = 0; i < 8; i++) {
    const side = i < 4 ? 1 : -1, k = i % 4;
    const g = spLegGeom(k, side, spSkin().gait === 'hop' ? 0 : (k % 2 ? 1 : -1) * 0.15 * side);
    fem += spThin('<path' + legAttr + ' d="M' + g[0] + ' ' + g[1] + ' L' + f(g[2]) + ' ' + f(g[3]) + ' L' + f(g[4]) + ' ' + f(g[5]) + '"/>');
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
  const now = performance.now();
  document.querySelectorAll('.sp-upright').forEach(el => {
    // Entry spider có state fxCur riêng trong spCrawlTick; tuyệt đối không lật chồng bằng watcher.
    if (el.closest('#spiderTradeFx')) return;
    if (!side) { el.removeAttribute('transform'); return; }
    const m = el.parentNode.getScreenCTM();
    if (!m) return;
    const c = m.a / (Math.hypot(m.a, m.b) || 1);              // cos hướng đi: >0 sang phải, <0 sang trái
    const cur = +(el.dataset.flip || 1);
    // Chỉ lật khi hướng đã rõ (vùng gần thẳng đứng giữ nguyên) và cách lần lật trước >450ms => hết nhấp nháy
    const want = c < -0.4 ? -1 : c > 0.4 ? 1 : cur;
    if (want !== cur && now - (+el.dataset.flipAt || 0) > 450) { el.dataset.flip = want; el.dataset.flipAt = now; }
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
    + '.sp-tibx{fill:none;stroke:#ecfeff;stroke-width:.45;stroke-linecap:round;opacity:.9}.sp-eyex{filter:drop-shadow(0 0 1.2px #fff)}'
    + '.sp-fang{fill:none;stroke:#ecfeff;stroke-width:.5;stroke-linecap:round}.sp-bodyx{stroke:rgba(236,254,255,.8);stroke-width:.3}'
    + '#spiderWebFx .sp-shot-legs{stroke-width:.8;stroke-linejoin:round}#spiderWebFx .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.4)) drop-shadow(0 0 3px rgba(45,212,191,.6))}'
    + '#spiderWebFx.sp-sell .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.4)) drop-shadow(0 0 3px rgba(240,107,126,.65))}'
    + mech + '.sp-tibx{stroke:#cbd5e1;stroke-width:.7;stroke-linecap:square}' + robot + '.sp-tibx{stroke:#67e8f9;stroke-width:.55}'
    + crab + '.sp-tibx{stroke:#ffe4e6;stroke-width:.65}' + crab + '.sp-fem{stroke-width:1.5}'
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
      'html[data-sp-skin="' + id + '"] :is(.sp-shot-legs,.sp-fem){' + (v.leg.color ? 'stroke:' + v.leg.color + '!important;' : '') + 'stroke-width:' + (v.leg.width * SP_SVG_LEG).toFixed(2) + '!important}'
      + 'html[data-sp-skin="' + id + '"] .sp-tibx{stroke:' + v.leg.tib + ';stroke-width:' + (v.leg.tibWidth * SP_SVG_LEG).toFixed(2) + '}'
      + 'html[data-sp-skin="' + id + '"] #spiderScanner .sp-legs{display:none}').join('')
    + '.sp-bwL2{animation:spBwL2 .09s linear infinite alternate}.sp-bwR2{animation:spBwR2 .09s linear infinite alternate}'
    + '@keyframes spBwL2{from{transform:rotate(-17deg)}to{transform:rotate(17deg)}}@keyframes spBwR2{from{transform:rotate(17deg)}to{transform:rotate(-17deg)}}'
    + '.sp-crane-wing{animation:spCrane .53s ease-in-out infinite alternate}@keyframes spCrane{from{transform:scaleY(1.1)}to{transform:scaleY(-.6)}}'
    + 'html[data-sp-skin="dragonfly"] #spiderScanner .spider:before{background:linear-gradient(135deg,#a5f3fc,#0e7490)}'
    + 'html[data-sp-skin="crane"] #spiderScanner .spider:before{background:linear-gradient(135deg,#fff,#94a3b8)}'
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
  // Mọi stroke-width trong CSS nhân với --sp-comp (Entry: 1/(1.5*size), pivot/bắn tơ: 1/size, nơi khác: 1)
  st.textContent = st.textContent.replace(/stroke-width:([\d.]+)(!important)?/g, (m, n, i) => 'stroke-width:calc(' + n + 'px * var(--sp-comp,1) * var(--sp-line,1))' + (i || ''))
    + '#spiderTradeFx .st-sp-body{--sp-comp:calc(1 / (1.5 * var(--sp-size,1)))}#spiderWebFx .sp-shot-spider{--sp-comp:calc(1 / var(--sp-size,1));--sp-line:.55}';
  st.textContent += spMoveCss();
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
    + '<label style="display:flex;align-items:center;gap:8px;margin-top:10px"><span>Kiểu bắn</span><select id="spOptShot" style="flex:1;min-width:0"><option value="auto">Theo con vật (cá: bắn nước, bò: phun lửa...)</option>'
      + Object.entries(SP_SHOTS).map(([id, v]) => '<option value="' + id + '">' + v.name + '</option>').join('') + '</select></label>'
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
  const shotSel = host.querySelector('#spOptShot');
  shotSel.value = spOptions.shot || 'auto';
  shotSel.addEventListener('change', () => { spOptions.shot = shotSel.value; spSaveOptions(); });
  const auto = host.querySelector('#spOptAuto');
  auto.checked = !!spOptions.auto;
  auto.addEventListener('change', () => { spOptions.auto = auto.checked; spSaveOptions(); spSyncAutoSkin(); });
  host.addEventListener('click', event => {
    const pick = event.target.closest('[data-skin]');
    if (pick) {
      // Chọn thủ công phải có hiệu lực ngay cả khi trước đó đang bật tự đổi theo lệnh.
      spOptions.skin = pick.dataset.skin;
      if (spOptions.auto) {
        spOptions.auto = false;
        auto.checked = false;
        spSyncAutoSkin();
      }
      spSaveOptions();
      spApplyOptions();
      paint(performance.now());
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