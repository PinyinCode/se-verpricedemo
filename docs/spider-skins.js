/* Spider Skins: hình dáng + dáng chân của mọi con nhện, và bảng tuỳ chọn.
 * Nạp TRƯỚC spider-chart.js.
 * Thêm mẫu mới: thêm một mục vào SP_SKINS (name, desc, leg, canvasBody, svgBody)
 * và, nếu muốn, một khối CSS trong spSkinCss().
 * Bảng chọn skin nằm trong hộp "Cài đặt giao dịch" (index.html, #spiderSkinSettings).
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
    name: 'Cua đỏ', desc: 'Càng kẹp cựa',
    leg: { width: 1.3, tibWidth: 0.9, tib: '#ffe4e6', joint: 'dot' },
    canvasBody(ctx, color, t) {
      const snap = 0.1 + Math.abs(Math.sin(t / 260)) * 0.5;       // độ mở của càng
      [-1, 1].forEach(s => {
        const bx = 4.4, by = s * 3.3;
        ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(2.4, s * 2.2); ctx.lineTo(bx, by); ctx.stroke();
        [-1, 1].forEach(p => {
          const a = p * snap, L = 2.9;
          const tx = bx + L * Math.cos(a), ty = by + L * Math.sin(a);
          const nx = -Math.sin(a) * 0.55, ny = Math.cos(a) * 0.55;
          spShape(ctx, [[bx + nx, by + ny], [tx, ty], [bx - nx, by - ny]], color, 'rgba(255,241,242,.8)', 0.4);
        });
        spDot(ctx, bx, by, 0.9, color);
      });
      spEllipse(ctx, -0.6, 0, 4.3, 3.4, color, '#fecdd3');
      spShape(ctx, [[-3.2, 0], [-1.3, -1.3], [-1.3, 1.3]], 'rgba(5,13,24,.32)', 'transparent');
      [-1, 1].forEach(s => {                                        // mắt trên cuống
        ctx.strokeStyle = '#ffe4e6'; ctx.lineWidth = 0.5;
        ctx.beginPath(); ctx.moveTo(3.0, s * 0.9); ctx.lineTo(4.1, s * 1.5); ctx.stroke();
        spDot(ctx, 4.1, s * 1.5, 0.75, '#ffffff', 3); spDot(ctx, 4.35, s * 1.5, 0.35, '#06121f');
      });
    },
    svgBody(o) {
      const claw = s => {
        const y = s * 3.3, pr = spPaint(o, 'head');
        return '<path d="M2.4 ' + s * 2.2 + ' L4.4 ' + y + '" fill="none"' + (o.headFill ? ' stroke="' + o.headFill + '"' : ' class="sp-claw-arm"') + ' stroke-width="1.3" stroke-linecap="round"/>'
          + '<g transform="translate(4.4 ' + y + ')">'
          + '<g class="sp-prong-a"><path d="M0 -.55 L2.9 0 L0 .55 Z"' + pr + '/></g>'
          + '<g class="sp-prong-b"><path d="M0 -.55 L2.9 0 L0 .55 Z"' + pr + '/></g>'
          + '<circle r=".9"' + pr + '/></g>';
      };
      return claw(-1) + claw(1)
        + '<ellipse cx="-.6" cy="0" rx="4.3" ry="3.4"' + spPaint(o, 'abd') + '/><ellipse cx="-.6" cy="0" rx="4.3" ry="3.4" class="sp-sh"/>'
        + '<path class="sp-mk" d="M-3.2 0 L-1.3 -1.3 L-1.3 1.3 Z"/>'
        + '<path class="sp-fang" d="M3 -.9 L4.1 -1.5 M3 .9 L4.1 1.5"/>'
        + '<circle class="sp-eyex" cx="4.1" cy="-1.5" r=".75" fill="#fff"/><circle class="sp-eyex" cx="4.1" cy="1.5" r=".75" fill="#fff"/>'
        + '<g class="sp-shot-pupils"><circle cx="4.35" cy="-1.5" r=".35" fill="#06121f"/><circle cx="4.35" cy="1.5" r=".35" fill="#06121f"/></g>';
    },
  },

  // Bọ rùa: mai đốm tách đôi, cánh mỏng vỗ phập phồng
  beetle: {
    name: 'Bọ rùa', desc: 'Vỗ cánh',
    leg: { width: 0.9, tibWidth: 0.6, tib: '#e2e8f0', joint: 'dot' },
    canvasBody(ctx, color, t) {
      const open = Math.max(0, Math.sin(t / 650)) * 0.9;           // mai hé mở
      if (open > 0.05) {                                            // cánh mỏng bên dưới
        ctx.save(); ctx.globalAlpha = Math.min(1, open * 1.4);
        ctx.fillStyle = 'rgba(226,240,255,.6)'; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 0.35;
        [-1, 1].forEach(s => {
          ctx.beginPath(); ctx.ellipse(-3.2, s * (1.5 + open * 1.9), 3.8, 0.9, s * 0.35, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        });
        ctx.restore();
      }
      [-1, 1].forEach(s => {
        const cy = s * (1.55 + open * 0.6);
        spEllipse(ctx, -1.4, cy, 4.0, 1.9, color, '#fecaca');
        spDot(ctx, -2.7, cy + s * 0.1, 0.55, '#0b1220');
        spDot(ctx, -0.3, cy + s * 0.2, 0.45, '#0b1220');
        spDot(ctx, -3.9, cy, 0.38, '#0b1220');
      });
      ctx.strokeStyle = 'rgba(5,13,24,.7)'; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.moveTo(-5.3, 0); ctx.lineTo(1.2, 0); ctx.stroke();
      spEllipse(ctx, 2.9, 0, 1.7, 1.9, '#334155', '#cbd5e1');
      [-1, 1].forEach(s => {
        spDot(ctx, 3.55, s * 0.9, 0.5, '#ffffff');
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 0.4;
        ctx.beginPath(); ctx.moveTo(4.2, s * 0.5); ctx.lineTo(5.8, s * 1.5); ctx.stroke();
        spDot(ctx, 5.8, s * 1.5, 0.35, '#e2e8f0');
      });
    },
    svgBody(o) {
      const half = (s, cls) => '<g class="' + cls + '">'
        + '<ellipse cx="-1.4" cy="' + s * 1.7 + '" rx="4" ry="1.9"' + spPaint(o, 'abd') + '/>'
        + '<ellipse cx="-1.4" cy="' + s * 1.7 + '" rx="4" ry="1.9" class="sp-sh"/>'
        + '<circle cx="-2.7" cy="' + s * 1.8 + '" r=".55" fill="#0b1220"/><circle cx="-.3" cy="' + s * 1.9 + '" r=".45" fill="#0b1220"/>'
        + '<circle cx="-3.9" cy="' + s * 1.7 + '" r=".38" fill="#0b1220"/></g>';
      return '<ellipse class="sp-beetle-wing" cx="-3.2" cy="-2.9" rx="3.8" ry=".9" transform="rotate(-20 -3.2 -2.9)"/>'
        + '<ellipse class="sp-beetle-wing" cx="-3.2" cy="2.9" rx="3.8" ry=".9" transform="rotate(20 -3.2 2.9)"/>'
        + half(-1, 'sp-elyL') + half(1, 'sp-elyR')
        + '<circle cx="2.9" cy="0" r="1.85"' + spPaint(o, 'head') + '/><circle cx="2.9" cy="0" r="1.85" class="sp-sh"/>'
        + '<circle class="sp-eyex" cx="3.55" cy="-.9" r=".5" fill="#fff"/><circle class="sp-eyex" cx="3.55" cy=".9" r=".5" fill="#fff"/>'
        + '<path class="sp-fang" d="M4.2 -.5 L5.8 -1.5 M4.2 .5 L5.8 1.5"/>';
    },
  },

  // Đĩa bay: đĩa kim loại, vòng đèn quay, mái vòm kính có người ngoài hành tinh
  ufo: {
    name: 'Đĩa bay', desc: 'Đèn xoay',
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
    // Bảng chọn skin trong Cài đặt giao dịch
    + '.sp-set-skins{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}'
    + '.sp-set-skins button{padding:6px 2px 5px;border:1px solid #27405e;border-radius:9px;background:#0d1a2b;color:#dce9f7;font:700 10px/1.25 system-ui;cursor:pointer;min-width:0}'
    + '.sp-set-skins button small{display:block;margin-top:1px;color:#7f94a8;font-weight:600;font-size:9px}'
    + '.sp-set-skins button.on{border-color:#2dd4bf;background:rgba(45,212,191,.16)}'
    + '.sp-set-skins canvas{display:block;width:56px;height:46px;margin:0 auto 2px}'
    + '.sp-set-reset{width:100%;margin-top:8px;padding:7px 10px}'
    + 'html[data-sp-fx="off"] #spiderScanner{animation:none!important}'
    + '@media(prefers-reduced-motion:reduce){.sp-gear,.sp-core,.sp-scan-eye,.sp-prong-a,.sp-prong-b,.sp-elyL,.sp-elyR,.sp-beetle-wing,.sp-ufo-ring,.sp-ufo-ring circle,.sp-ufo-head{animation:none}}';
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

// Bảng chọn skin đặt trong hộp "Cài đặt giao dịch" (phần tử #spiderSkinSettings của index.html)
function spMountSettingsPicker() {
  const host = document.getElementById('spiderSkinSettings');
  if (!host || host.dataset.ready) return;
  host.dataset.ready = '1';
  spEnsureSpiderAssets();
  host.innerHTML = '<div class="sp-set-skins">' + Object.entries(SP_SKINS).map(([id, s]) =>
    '<button type="button" data-skin="' + id + '"><canvas width="112" height="92"></canvas>' + s.name + '<small>' + (s.desc || '') + '</small></button>').join('') + '</div>'
    + '<label class="settings-checkbox-row" style="margin-top:8px"><input type="checkbox" id="spOptFx"><span>Hiệu ứng sống động (vòng sáng, aura, thả tơ)</span></label>'
    + '<button type="button" class="sp-set-reset">Đưa panel nhện về góc trái</button>';
  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const paint = now => host.querySelectorAll('[data-skin]').forEach(b => {
    b.classList.toggle('on', b.dataset.skin === spOptions.skin);
    const ctx = b.querySelector('canvas').getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.clearRect(0, 0, 56, 46);
    spDrawMiniSpider(ctx, 28, 23, 14, '#60a5fa', now / 120, -Math.PI / 2, 0, b.dataset.skin);
  });
  const fx = host.querySelector('#spOptFx');
  fx.checked = spOptions.fx;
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
  paint(performance.now());
}

// Giữ tên cũ để spider-chart.js vẫn gọi được; panel không còn nút ⚙ riêng.
function spPanelOptionsInit() {
  spEnsureSpiderAssets();
  spMountSettingsPicker();
  spApplyOptions();
}
spApplyOptions();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', spMountSettingsPicker);
else spMountSettingsPicker();
