/* Spider Skins: hình dáng + dáng chân của mọi con nhện, và bảng tuỳ chọn.
 * Nạp TRƯỚC spider-chart.js.
 * Thêm mẫu mới: thêm một mục vào SP_SKINS (name, leg, canvasBody, svgBody)
 * và, nếu muốn, một khối CSS trong spSkinCss().
 */
const SP_LEG_X = [2.4, 0.9, -0.7, -2.2], SP_LEG_B = [-0.75, -0.3, 0.2, 0.65];
const SP_OPT_KEY = 'spiderOptions';
const spOptions = (() => {
  const base = { skin: 'classic', fx: true };
  try { return Object.assign(base, JSON.parse(localStorage.getItem(SP_OPT_KEY) || '{}')); } catch (_) { return base; }
})();
function spSaveOptions() { try { localStorage.setItem(SP_OPT_KEY, JSON.stringify(spOptions)); } catch (_) {} }

// Khung xương chân dùng chung cho mọi mẫu
function spLegGeom(k, side, sw, lift = 0) {
  const a = Math.PI / 2 + SP_LEG_B[k] + sw;
  const hx = SP_LEG_X[k], hy = side * 1.6;
  const mx = hx + 1.6 * Math.cos(a - 0.5), my = hy + side * (1.6 * Math.sin(a - 0.5) + 0.6);
  const kx = mx + 3.4 * Math.cos(a), ky = my + side * 3.4 * Math.sin(a);
  const a2 = a + 0.85 + lift * 0.4;
  return [hx, hy, mx, my, kx, ky, kx + 3.6 * Math.cos(a2), ky + side * 3.6 * Math.sin(a2)];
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
function spShade(ctx, color, cx, r, lite = '#ffffff') {
  const g = ctx.createRadialGradient(cx - r * 0.35, -r * 0.4, 0.2, cx, 0, r * 1.2);
  g.addColorStop(0, lite); g.addColorStop(0.55, color); g.addColorStop(1, '#06121f');
  return g;
}
const spHex = (cx, rx, ry) => [[cx - rx, 0], [cx - rx / 2, -ry], [cx + rx / 2, -ry], [cx + rx, 0], [cx + rx / 2, ry], [cx - rx / 2, ry]];

// ---------- Công cụ vẽ SVG: thân chính mang class/fill để CSS từng ngữ cảnh vẫn đổi màu được ----------
function spPaint(o, part) {
  const fill = part === 'abd' ? o.abdFill : o.headFill;
  return fill ? ' fill="' + fill + '" stroke="rgba(236,254,255,.8)" stroke-width=".55"'
    : ' class="sp-shot-' + (part === 'abd' ? 'abdomen' : 'body') + ' sp-bodyx"';
}

// ---------- Các mẫu nhện ----------
const SP_SKINS = {
  classic: {
    name: 'Nhện thường',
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
    name: 'Nhện máy',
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
    name: 'Nhện robot',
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
};
function spSkin(id) { return SP_SKINS[id] || SP_SKINS[spOptions.skin] || SP_SKINS.classic; }

// ---------- Nhện canvas (radar, tuần tra, hiệu ứng) ----------
function spDrawMiniSpider(ctx, x, y, r, color, phase = 0, heading = 0, curl = 0, skinId) {
  const skin = spSkin(skinId), L = skin.leg, k = r / 5.2;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(heading); ctx.scale(k, k);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, 10);
  halo.addColorStop(0, color + '55'); halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
  for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
    const side = sideIndex === 0 ? 1 : -1;
    for (let i = 0; i < 4; i++) {
      const ph = phase + i * Math.PI / 2 + (side > 0 ? Math.PI : 0);
      const a = Math.PI / 2 + SP_LEG_B[i] + Math.sin(ph) * 0.48;
      const hx = SP_LEG_X[i], hy = side * 1.6, ls = 1 - 0.5 * curl;
      const mx = hx + 1.6 * ls * Math.cos(a - 0.5), my = hy + side * (1.6 * ls * Math.sin(a - 0.5) + 0.6);
      const kx = mx + 3.4 * ls * Math.cos(a), ky = my + side * 3.4 * ls * Math.sin(a);
      const a2 = a + 0.85 + Math.max(0, Math.cos(ph)) * 0.2 + curl * 1.5;
      const fx = kx + 3.6 * ls * Math.cos(a2), fy = ky + side * 3.6 * ls * Math.sin(a2);
      ctx.strokeStyle = color; ctx.lineWidth = L.width;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(mx, my); ctx.lineTo(kx, ky); ctx.stroke();
      ctx.strokeStyle = L.tib; ctx.lineWidth = L.tibWidth;
      ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
      if (L.joint === 'bolt') { spDot(ctx, kx, ky, 0.85, '#e2e8f0'); spDot(ctx, kx, ky, 0.35, '#334155'); }
      else if (L.joint === 'led') { spDot(ctx, kx, ky, 0.65, '#22d3ee'); spDot(ctx, fx, fy, 0.45, '#f472b6'); }
      else spDot(ctx, kx, ky, 0.5, '#ecfeff');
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
    const g = spLegGeom(k, side, (k % 2 ? 1 : -1) * 0.15 * side);
    fem += '<path' + legAttr + ' d="M' + g[0] + ' ' + g[1] + ' L' + f(g[2]) + ' ' + f(g[3]) + ' L' + f(g[4]) + ' ' + f(g[5]) + '"/>';
    tib += '<path class="sp-tibx" d="M' + f(g[4]) + ' ' + f(g[5]) + ' L' + f(g[6]) + ' ' + f(g[7]) + '"/>';
  }
  return fem + tib + '<g class="sp-skin-body">' + spSkin().svgBody(o) + '</g>';
}
function spSpiderParts(g) {
  spEnsureSpiderAssets();
  g.innerHTML = spSpiderMarkup();
  return { legs: [...g.querySelectorAll('.sp-shot-legs')], tibs: [...g.querySelectorAll('.sp-tibx')] };
}
function spSvgLegs(legs, tibs, phase, amp, moving) {
  for (let i = 0; i < 8; i++) {
    const side = i < 4 ? 1 : -1, k = i % 4, ph = phase + k * Math.PI / 2 + (side > 0 ? Math.PI : 0);
    const g = spLegGeom(k, side, Math.sin(ph) * amp, moving ? Math.max(0, Math.cos(ph)) * 0.5 : 0);
    legs[i].setAttribute('d', 'M' + g[0] + ' ' + g[1] + ' L' + g[2].toFixed(2) + ' ' + g[3].toFixed(2) + ' L' + g[4].toFixed(2) + ' ' + g[5].toFixed(2));
    tibs[i].setAttribute('d', 'M' + g[4].toFixed(2) + ' ' + g[5].toFixed(2) + ' L' + g[6].toFixed(2) + ' ' + g[7].toFixed(2));
  }
}

// ---------- CSS theo mẫu ----------
function spSkinCss() {
  if (document.getElementById('spSpiderStyle')) return;
  const mech = 'html[data-sp-skin="mech"] ', robot = 'html[data-sp-skin="robot"] ';
  const st = document.createElement('style');
  st.id = 'spSpiderStyle';
  st.textContent = '.sp-sh{fill:url(#spShade);pointer-events:none}.sp-mk{fill:rgba(5,13,24,.5)}.sp-sheen{fill:rgba(255,255,255,.5)}'
    + '.sp-tibx{fill:none;stroke:#ecfeff;stroke-width:.65;stroke-linecap:round;opacity:.9}.sp-eyex{filter:drop-shadow(0 0 1.2px #fff)}'
    + '.sp-fang{fill:none;stroke:#ecfeff;stroke-width:.5;stroke-linecap:round}.sp-bodyx{stroke:rgba(236,254,255,.8);stroke-width:.55}'
    + '#spiderWebFx .sp-shot-legs{stroke-width:1.15;stroke-linejoin:round}#spiderWebFx .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 0 5px rgba(45,212,191,.8))}'
    + '#spiderWebFx.sp-sell .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 0 5px rgba(240,107,126,.85))}'
    + mech + '.sp-tibx{stroke:#cbd5e1;stroke-width:1;stroke-linecap:square}' + robot + '.sp-tibx{stroke:#67e8f9;stroke-width:.8}'
    + '.sp-gear{animation:spGear 3s linear infinite}@keyframes spGear{to{transform:rotate(360deg)}}'
    + '.sp-core{animation:spCore 1.2s ease-in-out infinite alternate}@keyframes spCore{from{opacity:.45}}'
    + '.sp-scan-eye{animation:spEye 1.4s ease-in-out infinite alternate}@keyframes spEye{from{transform:translateY(-1px)}to{transform:translateY(1px)}}'
    // Nhện nhỏ ở đầu panel
    + mech + '#spiderScanner .spider:before{border-radius:2px;background:linear-gradient(135deg,#e2e8f0,#64748b)}'
    + mech + '#spiderScanner .spider:after{background:#fb923c;box-shadow:0 0 8px #fb923c}'
    + mech + '#spiderScanner .sp-legs i{background:#cbd5e1;height:2px}'
    + robot + '#spiderScanner .spider:before{border-radius:4px;background:linear-gradient(135deg,#cffafe,#0891b2)}'
    + robot + '#spiderScanner .spider:after{border-radius:1px;background:#22d3ee;box-shadow:0 0 8px #22d3ee}'
    + robot + '#spiderScanner .sp-legs i{background:#67e8f9}'
    // Bảng tuỳ chọn
    + '#spiderScanner .sp-opt-btn{flex:none;width:26px}#spiderScanner.sp-collapsed .sp-opt{display:none}'
    + '#spiderScanner .sp-opt{margin:0 0 6px;padding:6px;border:1px solid rgba(74,222,190,.3);border-radius:9px;background:rgba(10,24,42,.95)}#spiderScanner .sp-opt[hidden]{display:none}'
    + '#spiderScanner .sp-opt-skins{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}'
    + '#spiderScanner .sp-opt button{padding:4px 2px;border:1px solid rgba(125,160,190,.22);border-radius:8px;background:rgba(125,160,190,.08);color:#dce9f7;font:700 9px system-ui;cursor:pointer}'
    + '#spiderScanner .sp-opt-skins button.on{border-color:#2dd4bf;background:rgba(45,212,191,.16)}'
    + '#spiderScanner .sp-opt canvas{display:block;width:44px;height:36px;margin:0 auto 2px}'
    + '#spiderScanner .sp-opt label{display:flex;align-items:center;gap:6px;margin:7px 0 5px;font-size:10px}#spiderScanner .sp-opt .sp-opt-reset{width:100%}'
    + 'html[data-sp-fx="off"] #spiderScanner{animation:none!important}'
    + '@media(prefers-reduced-motion:reduce){.sp-gear,.sp-core,.sp-scan-eye{animation:none}}';
  document.head.appendChild(st);
}

// ---------- Áp tuỳ chọn ----------
function spApplyOptions() {
  if (!SP_SKINS[spOptions.skin]) spOptions.skin = 'classic';
  document.documentElement.dataset.spSkin = spOptions.skin;
  document.documentElement.dataset.spFx = spOptions.fx ? 'on' : 'off';
  // Nhện pivot / bắn tơ đang chạy: chỉ thay thân, giữ nguyên chân để animation không đứt
  document.querySelectorAll('.sp-shot-spider > .sp-skin-body').forEach(body => { body.innerHTML = spSkin().svgBody({}); });
  // Nhện Entry: vẽ lại lớp tơ
  if (typeof spDrawTradeSilk === 'function' && document.getElementById('spiderScanner')) spDrawTradeSilk();
}

function spPanelOptionsInit(panel) {
  spEnsureSpiderAssets();
  const tabs = panel.querySelector('.sp-tabs');
  if (!tabs || panel.querySelector('.sp-opt')) return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'sp-tab sp-opt-btn'; btn.textContent = '⚙';
  btn.setAttribute('aria-label', 'Tuỳ chọn nhện'); btn.setAttribute('aria-expanded', 'false');
  tabs.appendChild(btn);
  const box = document.createElement('div');
  box.className = 'sp-opt'; box.hidden = true;
  box.innerHTML = '<div class="sp-opt-skins">' + Object.entries(SP_SKINS).map(([id, s]) =>
    '<button type="button" data-skin="' + id + '"><canvas width="88" height="72"></canvas>' + s.name + '</button>').join('') + '</div>'
    + '<label><input type="checkbox" class="sp-opt-fx"> Hiệu ứng sống động</label>'
    + '<button type="button" class="sp-opt-reset">Đưa panel về góc trái</button>';
  tabs.after(box);
  const paint = () => box.querySelectorAll('[data-skin]').forEach(b => {
    b.classList.toggle('on', b.dataset.skin === spOptions.skin);
    const ctx = b.querySelector('canvas').getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, 44, 36);
    spDrawMiniSpider(ctx, 22, 18, 11, '#60a5fa', 1.2, -Math.PI / 2, 0, b.dataset.skin);
  });
  box.querySelector('.sp-opt-fx').checked = spOptions.fx;
  panel.addEventListener('click', event => {
    const hit = event.target.closest('.sp-opt-btn, .sp-opt');
    if (!hit) return;
    event.stopPropagation(); event.stopImmediatePropagation();
    if (event.target.closest('.sp-opt-btn')) {
      box.hidden = !box.hidden; btn.setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden) paint();
      return;
    }
    const pick = event.target.closest('[data-skin]');
    if (pick) { spOptions.skin = pick.dataset.skin; spSaveOptions(); spApplyOptions(); paint(); }
    if (event.target.closest('.sp-opt-reset') && typeof spResetPanelPosition === 'function') spResetPanelPosition();
  }, true);
  box.querySelector('.sp-opt-fx').addEventListener('change', event => {
    spOptions.fx = event.target.checked; spSaveOptions(); spApplyOptions();
  });
  spApplyOptions();
}
spApplyOptions();
