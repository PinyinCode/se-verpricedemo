/* Spider Chart module
 * Phụ trách panel/radar, chat, spider trên chart, tơ SL/TP và animation.
 * Hình dáng nhện nằm ở spider-skins.js (nạp trước file này).
 * Dùng global bindings của index.html để giữ tương thích với chart hiện tại.
 */
// ===== Spider+ : radar điểm, checklist, timeline, tâm trạng nhện, tơ entry/SL/TP =====
const SP_LS = { collapsed: 'spiderCollapsed', tab: 'spiderTab' };
const spStore = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
};
let spCollapsed = spStore.get(SP_LS.collapsed, '0') === '1';
const spSavedTab = spStore.get(SP_LS.tab, 'radar');
let spTab = ['radar', 'check', 'today', 'news'].includes(spSavedTab) ? spSavedTab : (spSavedTab === 'scan' ? 'today' : 'radar');
let spNews = null;               // trạng thái chặn tin từ /api/news/status
let spNewsEvents = [];
let spNewsFeedMeta = null;
let spLatest = null, spList = [];
const spPool = new Map();        // tín hiệu hôm nay đã thấy (mọi mã), khóa theo signalKey
const SP_TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };

function spiderSkeleton() {
  return '<div class="sp-head"><div class="spider" aria-hidden="true"><div class="sp-legs"><i></i><i></i><i></i><i></i><i></i><i></i></div></div>'
    + '<b class="sp-title">' + spWhoTitle() + '</b><span class="sp-badge"></span><span class="sp-state">ĐANG QUÉT</span>'
    + '<button type="button" class="sp-min-toggle sp-act" aria-label="Thu gọn / mở rộng">−</button>'
    + '<button type="button" class="sp-view-toggle" aria-label="Chuyển sang nến D1">D1</button></div>'
    + '<div class="sp-scan"></div>'
    + '<div class="sp-body">'
    + '<div class="sp-mood"></div>'
    + '<div class="sp-main"><b class="sp-dir">—</b><span class="sp-sym">—</span><span class="sp-type">—</span></div>'
    + '<div class="sp-tabs"><button type="button" class="sp-tab sp-act" data-tab="radar">Lệnh</button><button type="button" class="sp-tab sp-act" data-tab="check">Kiểm tra</button><button type="button" class="sp-tab sp-act" data-tab="today">Hôm nay</button><button type="button" class="sp-tab sp-act" data-tab="news">Tin tức</button></div>'
    + '<div class="sp-pane" data-pane="radar"><div class="sp-info"></div>'
    + '<div class="sp-symbol-wrap"><span class="sp-symbol-label">SYMBOL</span><button type="button" class="sp-symbol-step sp-act" data-symbol-step="-1" aria-label="Cặp tiền trước">‹</button><select class="sp-symbol-picker" aria-label="Chọn cặp tiền"></select><button type="button" class="sp-symbol-step sp-act" data-symbol-step="1" aria-label="Cặp tiền tiếp theo">›</button></div></div>'
    + '<div class="sp-pane" data-pane="check"><div class="sp-checks"></div><div class="sp-verdict">—</div></div>'
    + '<div class="sp-pane" data-pane="today"><div class="sp-section-title">TÍN HIỆU MÃ ĐANG XEM</div><div class="sp-line"></div><div class="sp-sum sp-sum-sig">—</div><div class="sp-res"></div><div class="sp-sum sp-sum-res">—</div><div class="sp-section-title sp-scan-title">QUÉT TÍN HIỆU CÁC MÃ</div><div class="sp-scanlist"></div><div class="sp-sum sp-sum-scan">—</div></div>'
    + '<div class="sp-pane" data-pane="news"><div class="sp-news-meta">LỊCH KINH TẾ · 7 NGÀY TỚI</div><div class="sp-news-list"></div></div>'
    + '</div>';
}

const spNum = v => { const n = Number(v); return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : null; };
const spClamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const spColor = s => s == null ? '#5b6b82' : s >= 0.7 ? '#27c995' : s >= 0.45 ? '#e0a33a' : '#f06b7e';
const spHour7 = () => new Date(Date.now() + 7 * 3600e3).getUTCHours();
const SP_SESSION_CONFIG = [
  { key:'asia', name:'Á', zone:'Asia/Tokyo', open:9, close:18 },
  { key:'europe', name:'Âu', zone:'Europe/London', open:8, close:17 },
  { key:'us', name:'Mỹ', zone:'America/New_York', open:8, close:17 }
];
const SP_SESSION_CLOCKS = Object.fromEntries(SP_SESSION_CONFIG.map(x => [x.key,
  new Intl.DateTimeFormat('en-GB', { timeZone:x.zone, weekday:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
]));
function spSessionParts(session, date) {
  const parts = SP_SESSION_CLOCKS[session.key].formatToParts(date);
  const get = k => parts.find(p => p.type === k)?.value || '';
  return { day:get('weekday'), minute:Number(get('hour')) * 60 + Number(get('minute')) };
}
function spSessionText(session, now) {
  const p = spSessionParts(session, now), weekday = p.day !== 'Sat' && p.day !== 'Sun';
  const open = session.open * 60, close = session.close * 60;
  if (weekday && p.minute >= open && p.minute < close) {
    const left = close - p.minute;
    if (left <= 45) return { text:session.name + ' sắp hết phiên', state:'warn' };
    if (p.minute - open < 30) return { text:session.name + ' vừa mở phiên', state:'ok' };
    return { text:session.name + ' đang mở', state:'ok' };
  }
  let until = null;
  for (let d = 0; d <= 7; d++) {
    const fp = spSessionParts(session, new Date(now.getTime() + d * 86400000));
    if (fp.day === 'Sat' || fp.day === 'Sun') continue;
    const delta = d * 1440 + session.open * 60 - p.minute;
    if (delta > 0) { until = delta; break; }
  }
  if (until != null && until <= 60) return { text:session.name + ' mở sau ' + Math.max(1, Math.round(until)) + 'p', state:'warn' };
  return { text:session.name + ' đã đóng', state:'' };
}
function spMarketSessionLine() {
  const states = SP_SESSION_CONFIG.map(x => spSessionText(x, new Date()));
  const chosen = states.filter(x => x.state === 'ok' || x.state === 'warn');
  const show = chosen.length ? chosen : states;
  return { text:'Phiên: ' + show.map(x => x.text).join(' · '), state:show.some(x => x.state === 'warn') ? 'warn' : show.some(x => x.state === 'ok') ? 'ok' : '' };
}
function spSettingsNewsEvents() {
  const settings = (typeof eaState !== 'undefined' && eaState.settings) ? eaState.settings : {};
  let events = settings.news_events_json;
  if (typeof events === 'string') { try { events = JSON.parse(events); } catch (_) { events = []; } }
  if (!Array.isArray(events)) events = [];
  // Ghép lịch Finance Calendar đã cache trên server với các mốc người dùng tự nhập.
  if (Array.isArray(spNewsEvents)) events = events.concat(spNewsEvents);
  const parseTime = raw => {
    if (raw === null || raw === undefined || raw === '') return NaN;
    if (typeof raw === 'number') return raw > 1e12 ? raw : raw * 1000;
    const value = String(raw).trim();
    if (/^\d+(\.\d+)?$/.test(value)) {
      const n = Number(value);
      return n > 1e12 ? n : n * 1000;
    }
    // Finance Calendar cache đã có offset +07:00; chỉ gắn GMT+7 cho giờ không có múi giờ.
    const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
    return Date.parse(hasZone ? value : value.replace(' ', 'T') + '+07:00');
  };
  return events.filter(e => e && typeof e === 'object').map(e => ({
    ...e,
    title: String(e.title || e.name || e.event || 'News Event'),
    currency: String(e.currency || 'ALL').toUpperCase(),
    timeMs: parseTime(e.time || e.timestamp)
  })).filter(e => Number.isFinite(e.timeMs));
}
function spNewsDayKey(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Ho_Chi_Minh', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date(ms));
}
function spNewsTime(ms, withDate = false) {
  return new Date(ms).toLocaleString('vi-VN', {
    timeZone:'Asia/Ho_Chi_Minh',
    ...(withDate ? { day:'2-digit', month:'2-digit' } : {}),
    hour:'2-digit', minute:'2-digit', hour12:false
  });
}
function spNewsCountdown(ms, now = Date.now()) {
  const mins = Math.max(0, Math.ceil((ms - now) / 60000));
  if (mins < 1) return 'đang diễn ra';
  if (mins < 60) return 'còn ' + mins + ' phút';
  const hours = Math.floor(mins / 60), remain = mins % 60;
  if (hours < 24) return 'còn ' + hours + ' giờ' + (remain ? ' ' + remain + ' phút' : '');
  return 'còn ' + Math.floor(hours / 24) + ' ngày ' + (hours % 24) + ' giờ';
}
function spRelevantNewsEvents() {
  const sym = String($('symbol')?.value || '').toUpperCase().replace(/[^A-Z]/g, '');
  const currencies = sym.length >= 6 ? [sym.slice(0,3), sym.slice(3,6)] : null;
  const now = Date.now(), today = spNewsDayKey(now);
  const horizon = now + 7 * 24 * 60 * 60 * 1000;
  return spSettingsNewsEvents().filter(e => {
    const cur = String(e.currency || '').toUpperCase();
    // Giữ tin đã qua trong suốt ngày GMT+7; chỉ ẩn khi đã sang ngày kế tiếp.
    return spNewsDayKey(e.timeMs) >= today && e.timeMs <= horizon &&
      (!currencies || cur === 'ALL' || currencies.includes(cur));
  }).sort((a,b) => a.timeMs - b.timeMs);
}
function spNewsLine() {
  const settings = (typeof eaState !== 'undefined' && eaState.settings) ? eaState.settings : null;
  if (!settings || !Object.prototype.hasOwnProperty.call(settings, 'news_events_json'))
    return { text:'Chưa đọc được lịch tin trong Settings', state:'warn' };

  const now = Date.now(), all = spSettingsNewsEvents();
  const today = spNewsDayKey(now);
  const todays = all.filter(e => spNewsDayKey(e.timeMs) === today).sort((a,b) => a.timeMs - b.timeMs);
  const relevant = spRelevantNewsEvents();
  const before = Math.max(0, Number(settings.news_block_before_min) || 0);
  const after = Math.max(0, Number(settings.news_block_after_min) || 0);
  const active = relevant.find(e => now >= e.timeMs - before * 60000 && now <= e.timeMs + after * 60000);
  const next = relevant.find(e => e.timeMs > now);
  const todayCount = todays.length;
  const countText = 'Hôm nay ' + todayCount + ' tin';
  if (active) {
    const at = spNewsTime(active.timeMs);
    const blocked = settings.news_filter_enabled
      ? 'ĐANG TRONG KHUNG CHẶN'
      : 'BỘ LỌC ĐANG TẮT';
    return { text:blocked + ' · ' + active.currency + ' ' + at + ' · ' + active.title + ' · ' + countText,
      state:settings.news_filter_enabled ? 'bad' : 'warn', event:active, todayCount };
  }
  if (!next) {
    const other = todays.filter(e => !relevant.includes(e));
    const note = !todays.length ? 'không có tin hôm nay' :
      (other.length ? 'không có tin tiếp theo liên quan mã này trong 7 ngày' : 'đã qua các mốc trong ngày');
    return { text:countText + ' · ' + note, state:'ok', todayCount };
  }
  const mins = Math.max(0, Math.ceil((next.timeMs - now) / 60000));
  const when = spNewsTime(next.timeMs);
  const reminder = mins <= 5 ? 'CHUẨN BỊ RA TIN' : mins <= 15 ? 'SẮP RA TIN' : mins <= 60 ? 'LƯU Ý TIN TRONG 1 GIỜ' : 'TIN TIẾP THEO';
  const filterNote = settings.news_filter_enabled ? ' · bộ lọc đang bật' : ' · bộ lọc đang tắt';
  return { text:reminder + ' · ' + next.currency + ' ' + when + ' · ' + next.title +
      ' · ' + spNewsCountdown(next.timeMs, now) + ' · ' + countText + filterNote,
    state:mins <= 15 ? 'warn' : '', event:next, todayCount, minutes:mins };
}
function spGreetingLine() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Ho_Chi_Minh', weekday:'long', hour:'2-digit', hourCycle:'h23' }).formatToParts(now);
  const day = parts.find(p => p.type === 'weekday')?.value || '';
  const hour = Number(parts.find(p => p.type === 'hour')?.value || 0);
  const days = { Monday:'thứ Hai', Tuesday:'thứ Ba', Wednesday:'thứ Tư', Thursday:'thứ Năm', Friday:'thứ Sáu', Saturday:'thứ Bảy', Sunday:'Chủ nhật' };
  if (hour >= 4 && hour < 10) return { state:'CHÀO BUỔI SÁNG', text:'Chào buổi sáng! Hôm nay là ' + (days[day] || day) };
  return null;
}
function spWeekendLine() {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Ho_Chi_Minh', weekday:'short' }).format(new Date());
  if (day !== 'Sat' && day !== 'Sun') return null;
  const select = $('symbol');
  const symbols = [...(select?.options || [])].map(o => String(o.value || '').toUpperCase()).filter(Boolean);
  const crypto = symbols.filter(s => /BTC|ETH|LTC|XRP|SOL|DOGE|ADA|BNB|DOT|AVAX/.test(s));
  return { state:'CUỐI TUẦN', text:'Nay là cuối tuần, Forex tạm nghỉ' + (crypto.length ? ' · còn ' + crypto.join(', ') + ' giao dịch' : ' · chỉ các thị trường hoạt động 24/7 còn giao dịch'), kind:'weekend' };
}
function spRefreshNewsStateFromSettings() {
  const settings = (typeof eaState !== 'undefined' && eaState.settings) ? eaState.settings : {};
  const line = spNewsLine();
  spNews = { blocked:line.state === 'bad', reason:line.state === 'bad' ? line.text : '', detail:line.text };
}
// ===== Tên nhân vật theo con đang dùng: lời thoại không luôn nói "nhện" =====
const SP_WHO = { classic: 'nhện', mech: 'nhện', robot: 'nhện', crab: 'cua', beetle: 'bọ rùa', ufo: 'đĩa bay', rabbit: 'thỏ', squirrel: 'sóc',
  cat: 'mèo', bee: 'ong', dragonfly: 'chuồn chuồn', crane: 'chim hạc', bull: 'bò tót', bear: 'gấu trúc', monkey: 'khỉ', dog: 'chó',
  eagle: 'đại bàng', shark: 'cá mập', whale: 'cá voi', cheetah: 'báo săn', owl: 'cú mèo', turtle: 'rùa', heli: 'trực thăng',
  drone: 'drone', rocket: 'tên lửa' };
function spWho() {
  const id = typeof spActiveSkinId === 'function' ? spActiveSkinId() : 'classic';
  if (SP_WHO[id]) return SP_WHO[id];
  const name = typeof spSkin === 'function' ? String(spSkin(id)?.name || '').trim().toLowerCase() : '';
  return name || 'nhân vật';   // con mới thêm vào SP_SKINS mà chưa có trong SP_WHO thì lấy tên hiển thị của nó
}
function spWhoCap() { const w = spWho(); return w.charAt(0).toUpperCase() + w.slice(1); }
// Tiêu đề panel theo con đang dùng: SPIDER SCANNER, SHARK SCANNER, EAGLE SCANNER...
const SP_WHO_EN = { classic: 'SPIDER', mech: 'SPIDER', robot: 'SPIDER', crab: 'CRAB', beetle: 'LADYBUG', ufo: 'UFO', rabbit: 'RABBIT',
  squirrel: 'SQUIRREL', cat: 'CAT', bee: 'BEE', dragonfly: 'DRAGONFLY', crane: 'CRANE', bull: 'BULL', bear: 'PANDA', monkey: 'MONKEY',
  dog: 'DOG', eagle: 'EAGLE', shark: 'SHARK', whale: 'WHALE', cheetah: 'CHEETAH', owl: 'OWL', turtle: 'TURTLE', heli: 'HELI',
  drone: 'DRONE', rocket: 'ROCKET' };
function spWhoTitle() {
  const id = typeof spActiveSkinId === 'function' ? spActiveSkinId() : 'classic';
  return (SP_WHO_EN[id] || spWho().toUpperCase()) + ' SCANNER';   // con mới chưa có trong bảng thì lấy tên tiếng Việt
}
function spWhoState() { return spWho().toUpperCase() + ' QUAN SÁT'; }   // NHỆN QUAN SÁT, CÁ MẬP QUAN SÁT...
// Cập nhật tên đang hiển thị trên panel ngay khi đổi con (không chờ lần render kế tiếp)
function spRefreshWhoNames() {
  const panel = $('spiderScanner');
  if (!panel) return;
  const title = panel.querySelector('.sp-title'), t = spWhoTitle();
  if (title && title.textContent !== t) title.textContent = t;
  const st = panel.querySelector('.sp-state');
  if (st && /QUAN SÁT$/.test(st.textContent) && st.textContent !== spWhoState()) st.textContent = spWhoState();
}
new MutationObserver(spRefreshWhoNames).observe(document.documentElement, { attributes: true, attributeFilter: ['data-sp-skin'] });
function spTradeChatLines() {
  const W = spWho(), WC = spWhoCap();
  const positions = Array.isArray(chartOpenPositions) ? chartOpenPositions : [];
  const pending = Array.isArray(chartPendingOrders) ? chartPendingOrders : [];
  const lines = [];
  if (positions.length) {
    const net = positions.reduce((sum, p) => sum + (Number.isFinite(Number(p.profit)) ? Number(p.profit) : 0), 0);
    const symbols = [...new Set(positions.map(p => String(p.symbol || '').toUpperCase()).filter(Boolean))];
    const buys = positions.filter(p => {
      const d = String(p.type || p.direction || p.side || '').toUpperCase();
      return d === 'BUY' || d === 'POSITION_TYPE_BUY' || d === '0' || Number(p.type) === 0;
    }).length;
    const sells = positions.filter(p => {
      const d = String(p.type || p.direction || p.side || '').toUpperCase();
      return d === 'SELL' || d === 'POSITION_TYPE_SELL' || d === '1' || Number(p.type) === 1;
    }).length;
    lines.push('' + WC + ' đang chăm ' + positions.length + ' vị thế trên ' + symbols.slice(0, 4).join(', ') + (symbols.length > 4 ? ' và các mã khác' : '') + '.');
    lines.push('Sổ lệnh hiện ' + (net > 0 ? 'đang xanh +' : net < 0 ? 'đang đỏ ' : 'đang cân bằng ') + net.toFixed(2) + ' USD · BUY ' + buys + ' / SELL ' + sells + '.');
    const best = [...positions].sort((a,b) => (Number(b.profit)||0) - (Number(a.profit)||0))[0];
    if (best) lines.push('' + WC + ' đang để mắt tới ' + String(best.symbol || 'vị thế') + ' · P/L ' + ((Number(best.profit)||0) > 0 ? '+' : '') + (Number(best.profit)||0).toFixed(2) + ' USD.');
    const protectedCount = positions.filter(p => {
      const d = String(p.type || p.direction || p.side || '').toUpperCase();
      const buy = d === 'BUY' || d === 'POSITION_TYPE_BUY' || d === '0' || Number(p.type) === 0;
      const sell = d === 'SELL' || d === 'POSITION_TYPE_SELL' || d === '1' || Number(p.type) === 1;
      const entry = Number(p.entry), sl = Number(p.sl);
      return entry > 0 && sl > 0 && ((buy && sl >= entry) || (sell && sl <= entry));
    }).length;
    if (protectedCount) lines.push(protectedCount + ' vị thế đã có SL ở vùng bảo vệ entry · ' + W + ' vẫn tiếp tục theo dõi.');
    if (pending.length) lines.push('Ngoài vị thế đang chạy, còn ' + pending.length + ' lệnh chờ đang nằm trên lưới.');
    return lines;
  }
  if (pending.length) {
    const symbols = [...new Set(pending.map(p => String(p.symbol || '').toUpperCase()).filter(Boolean))];
    return [
      'Chưa có vị thế khớp, nhưng ' + pending.length + ' lệnh chờ vẫn đang đợi trên ' + symbols.slice(0,4).join(', ') + '.',
      '' + WC + ' đang canh các mức giá chờ · chưa có lệnh nào khớp thì chưa có P/L thả nổi.'
    ];
  }
  return [];
}
function spNewsOverviewText(symbol) {
  const today = spNewsDayKey(Date.now());
  const allToday = spSettingsNewsEvents()
    .filter(e => spNewsDayKey(e.timeMs) === today)
    .sort((a,b) => a.timeMs - b.timeMs);
  if (!allToday.length) return 'Hôm nay không có tin tức.';
  const pair = String(symbol || '').toUpperCase().replace(/[^A-Z]/g, '');
  const currencies = pair.length >= 6 ? [...new Set([pair.slice(0,3), pair.slice(3,6), 'USD'])] : ['USD'];
  const relevant = allToday.filter(e => {
    const cur = String(e.currency || '').toUpperCase();
    return cur === 'ALL' || currencies.includes(cur);
  });
  const schedule = relevant.length
    ? relevant.map(e => e.currency + ' ' + spNewsTime(e.timeMs) + ' ' + e.title).join('; ')
    : 'không có tin USD hoặc tiền tệ thuộc cặp ' + (symbol || 'đang xem');
  return 'Lịch tin hôm nay có ' + allToday.length + ' sự kiện; các tin liên quan USD và cặp ' +
    (symbol || 'đang xem') + ': ' + schedule + '.';
}

function spQuietMarketChatLines() {
  const W = spWho(), WC = spWhoCap();
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Ho_Chi_Minh', weekday:'long', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(now);
  const get = k => parts.find(p => p.type === k)?.value || '';
  const weekday = get('weekday'), hour = Number(get('hour'));
  const symbol = String($('symbol')?.value || 'mã đang xem').toUpperCase();
  const d1 = spD1Trend();
  const count = spPool.size;
  const lines = [];
  if (hour >= 0 && hour < 4) lines.push('Đêm đã sâu rồi · ' + W + ' vẫn kiên nhẫn quan sát, không phải chuyển động nào cũng đáng để ra tay.');
  else if (hour >= 10 && hour < 12) lines.push('Buổi sáng đang trôi qua · ' + W + ' rà lại nhịp giá trước khi thị trường sôi động hơn.');
  else if (hour >= 12 && hour < 14) lines.push('Đến giờ nghỉ trưa · ' + W + ' tranh thủ đọc lại dấu chân giá trên biểu đồ.');
  else if (hour >= 17 && hour < 20) lines.push('Buổi tối bắt đầu · dòng tiền Âu-Mỹ có thể làm nhịp thị trường đổi khác.');
  else if (hour >= 20 || hour < 1) lines.push('Phiên Mỹ đang là tâm điểm · ' + W + ' chú ý biến động, nhưng không vội kết luận.');
  else lines.push('' + WC + ' đang tuần tra ' + symbol + ' · chờ giá để lại dấu chân rõ ràng hơn.');
  // Tổng quan tin luôn nối vào lời thoại hiện tại, không phụ thuộc phiên giao dịch.
  lines[0] += ' ' + spNewsOverviewText(symbol);
  lines.push(d1 === 'UP' ? 'Khung ngày đang nghiêng lên · ' + W + ' ghi nhận xu hướng, vẫn cần giá xác nhận ở khung nhỏ.'
    : d1 === 'DOWN' ? 'Khung ngày đang nghiêng xuống · ' + W + ' ghi nhận áp lực giảm, chưa tự suy diễn điểm vào.'
    : d1 === 'FLAT' ? 'D1 đang khá phẳng · thị trường có vẻ đang kể câu chuyện giằng co.'
    : '' + WC + ' đang chờ thêm dữ liệu D1 để đọc bức tranh lớn.');
  lines.push(count ? 'Hôm nay ' + W + ' đã lưu ' + count + ' dấu hiệu phân kỳ · đang phân loại tín hiệu mới và tín hiệu cũ.'
    : 'Tấm lưới hôm nay còn yên ắng · ' + W + ' đang dò pivot, vùng giá và nhịp RSI.');
  lines.push('Mỗi cây nến là một manh mối · ' + W + ' không cần đoán trước, chỉ cần đọc đúng điều giá đang thể hiện.');
  lines.push('Không có lệnh cũng là một trạng thái bình thường · ' + W + ' vẫn có việc: quan sát, ghi nhớ và chờ xác nhận.');
  if (weekday === 'Friday' && hour >= 20) lines.push('Thứ Sáu về cuối ngày · ' + W + ' kiểm tra lịch cuối tuần trước khi thị trường đóng cửa.');
  return lines;
}
function spSpiderChat(panel, mood) {
  const stateEl = panel.querySelector('.sp-state'), moodEl = panel.querySelector('.sp-mood');
  if (!stateEl || !moodEl) return;

  // Đọc từng nguồn độc lập trước khi tạo hàng đợi; nguồn lỗi/thiếu dữ liệu bị bỏ qua.
  const readSection = (name, reader, validate) => {
    try {
      const value = reader();
      return validate(value) ? value : null;
    } catch (e) {
      console.warn('Spider chat bỏ qua mục ' + name + ':', e);
      return null;
    }
  };
  const validLines = value => Array.isArray(value) ? value.filter(x => typeof x === 'string' && x.trim()) : [];
  const settingsReady = typeof eaState !== 'undefined' && eaState.settings &&
    Object.prototype.hasOwnProperty.call(eaState.settings, 'news_events_json');

  const greeting = readSection('greeting', spGreetingLine, x => x && typeof x.text === 'string' && x.text.trim() && typeof x.state === 'string');
  const weekend = readSection('weekend', spWeekendLine, x => x && typeof x.text === 'string' && x.text.trim() && typeof x.state === 'string');
  const hasTradeSnapshot = typeof chartOpenPositions !== 'undefined' && Array.isArray(chartOpenPositions) && typeof chartPendingOrders !== 'undefined' && Array.isArray(chartPendingOrders);
  const tradeLines = hasTradeSnapshot
    ? (readSection('trades', spTradeChatLines, Array.isArray) || []).filter(x => typeof x === 'string' && x.trim())
    : [];

  let quietLines = [];
  const hasQuietSnapshot = typeof d1PanelCandles !== 'undefined' && Array.isArray(d1PanelCandles) &&
    d1PanelCandles.length >= 2 && typeof spPool !== 'undefined' && spPool instanceof Map;
  if (!tradeLines.length && hasQuietSnapshot) {
    quietLines = validLines(readSection('market observation', spQuietMarketChatLines, Array.isArray));
    // Không phát câu thay thế nói rằng dữ liệu D1 còn thiếu.
    quietLines = quietLines.filter(x => !/chờ thêm dữ liệu D1|chưa có dữ liệu/i.test(x));
  }

  let session = null;
  if (typeof SP_SESSION_CONFIG !== 'undefined' && Array.isArray(SP_SESSION_CONFIG) && SP_SESSION_CONFIG.length) {
    session = readSection('session', spMarketSessionLine, x => x && typeof x.text === 'string' && x.text.trim());
  }

  let news = null;
  if (settingsReady) {
    news = readSection('news', spNewsLine, x => x && typeof x.text === 'string' && x.text.trim());
    if (news) {
      try { spRefreshNewsStateFromSettings(); } catch (e) { console.warn('Spider chat bỏ qua cập nhật trạng thái tin:', e); }
    }
  }

  let divergence = [];
  const hasSignalSnapshot = typeof spPool !== 'undefined' && spPool instanceof Map &&
    typeof spList !== 'undefined' && Array.isArray(spList) && typeof rtSignals !== 'undefined' && Array.isArray(rtSignals);
  if (hasSignalSnapshot) {
    divergence = validLines(readSection('divergence', spDivergenceChatLines, Array.isArray))
      .filter(x => !/đang chờ đủ dữ liệu nến/i.test(x));
  }

  let activeRt = null;
  try {
    const candidates = [spLatest, latestRealtimeSignal,...(Array.isArray(rtSignals) ? rtSignals : [])];
    activeRt = candidates.filter(s => s && String(s.signal_type || '').toUpperCase() === 'RT' &&
      String(s.symbol || '').trim() && Number(s.signal_time) > 0 &&
      (Date.now()/1000 - (Number(s.signal_time) - brokerOffsetSec)) >= -60 &&
      (Date.now()/1000 - (Number(s.signal_time) - brokerOffsetSec)) < 300)
      .sort((a,b) => Number(b.signal_time) - Number(a.signal_time))[0] || null;
  } catch (e) { console.warn('Spider chat bỏ qua tín hiệu RT:', e); }
  const realtime = activeRt
    ? validLines(readSection('realtime signal', () => spRealtimeChatLines(activeRt), Array.isArray))
    : [];

  const messages = [
    ...(greeting ? [{ ...greeting, kind:'greeting' }] : []),
    ...(weekend ? [{ ...weekend, kind:'weekend' }] : []),
    ...(mood && typeof mood.state === 'string' && typeof mood.text === 'string' && mood.text.trim()
      ? [{ state:mood.state, text:mood.text, link:mood.link || null, kind:'mood' }] : []),
    ...realtime.map(text => ({ state:'TÍN HIỆU RT', text, kind:'realtime' })),
    ...tradeLines.map(text => ({ state:'GIAO DỊCH', text, kind:'trade' })),
    ...quietLines.map(text => ({ state:spWhoState(), text, kind:'quiet' })),
    ...divergence.map(text => ({ state:'THỊ TRƯỜNG', text, kind:'divergence' })),
    ...(spVolRsiAssessment ? [{ state:'VOLUME · RSI', text:spVolRsiAssessment, kind:'volume-rsi' }] : []),
    ...(session ? [{ state:'PHIÊN', text:session.text.replace(/^Phiên:\s*/, ''), kind:'session' }] : []),
    ...(news ? [{ state:news.state === 'bad' ? 'CẢNH BÁO TIN ĐỎ' : news.state === 'warn' ? 'NHẮC LỊCH TIN' : 'LỊCH TIN HÔM NAY', text:news.text, kind:'news' }] : [])
  ].filter(x => typeof x.state === 'string' && x.state.trim() && typeof x.text === 'string' && x.text.trim());

  const signature = messages.map(x => x.state + '|' + x.text).join('||');
  let chat = moodEl._spiderChat;
  if (!chat) chat = moodEl._spiderChat = { signature:'', messages:[], index:0, char:0, phase:'typing', timer:0 };
  if (chat.signature !== signature) {
    chat.signature = signature; chat.messages = messages; chat.index = 0; chat.char = 0; chat.phase = 'typing';
    if (chat.timer) clearTimeout(chat.timer);
    chat.timer = 0; moodEl.textContent = '';
  }
  moodEl.classList.remove('sp-act','sp-link'); delete moodEl.dataset.k; moodEl.removeAttribute('role');
  if (!chat.messages.length) {
    if (chat.timer) clearTimeout(chat.timer);
    chat.timer = 0; stateEl.textContent = ''; moodEl.textContent = '';
    return;
  }
  const step = () => {
    if (!moodEl.isConnected) { chat.timer = 0; return; }
    const item = chat.messages[chat.index % chat.messages.length];
    if (!item) { chat.timer = 0; return; }
    stateEl.textContent = item.state;
    if (chat.phase === 'typing') {
      chat.char = Math.min(item.text.length, chat.char + 1);
      moodEl.textContent = item.text.slice(0, chat.char);
      if (chat.char >= item.text.length) {
        if (item.kind === 'mood' && item.link) {
          moodEl.classList.add('sp-act','sp-link'); moodEl.dataset.k = signalKey(item.link); moodEl.setAttribute('role','button');
        }
        chat.phase = 'hold'; chat.timer = setTimeout(step, 1900);
      } else chat.timer = setTimeout(step, 34);
    } else if (chat.phase === 'hold') {
      chat.phase = 'deleting'; chat.timer = setTimeout(step, 500);
    } else {
      chat.char = Math.max(0, chat.char - 1); moodEl.textContent = item.text.slice(0, chat.char);
      if (chat.char > 0) chat.timer = setTimeout(step, 13);
      else { chat.index = (chat.index + 1) % chat.messages.length; chat.phase = 'typing'; chat.timer = setTimeout(step, 260); }
    }
  };
  if (!chat.timer) step();
}

function spSideOf(sig) {
  const d = String(sig && sig.direction || '').toUpperCase();
  return d === 'BUY' || d === 'SELL' ? d : null;
}

function spD1Trend() {
  const c = Array.isArray(d1PanelCandles) ? d1PanelCandles.slice(-3) : [];
  if (c.length < 2) return null;
  const move = c[c.length - 1].close - c[0].open;
  const range = Math.max(...c.map(x => x.high)) - Math.min(...c.map(x => x.low));
  if (!(range > 0) || Math.abs(move) < range * 0.12) return 'FLAT';
  return move > 0 ? 'UP' : 'DOWN';
}

function spVpState(side) {
  const vp = window.__spVp;
  const sym = String($('symbol').value || '').toUpperCase();
  if (!vp || String(vp.symbol || '').toUpperCase() !== sym || !(Date.now() - vp.t < 120000)) return { known: false };
  const p = Number(latestMarketPrice) > 0 ? Number(latestMarketPrice) : null;
  if (p == null) return { known: false };
  let zone, text;
  if (p > vp.vah) { zone = 'above'; text = 'Trên VAH'; }
  else if (p >= vp.poc) { zone = 'upperVA'; text = 'Trong VA (trên POC)'; }
  else if (p >= vp.val) { zone = 'lowerVA'; text = 'Trong VA (dưới POC)'; }
  else { zone = 'below'; text = 'Dưới VAL'; }
  let state = 'ok';
  if (side === 'SELL') state = zone === 'above' ? 'ok' : zone === 'upperVA' ? 'ok' : zone === 'lowerVA' ? 'warn' : 'bad';
  else if (side === 'BUY') state = zone === 'below' ? 'ok' : zone === 'lowerVA' ? 'ok' : zone === 'upperVA' ? 'warn' : 'bad';
  else state = 'info';
  return { known: true, state, text };
}

function spChecks(side) {
  const items = [];
  const ea = (typeof eaState !== 'undefined' && eaState.settings) ? eaState.settings : {};
  // Tab Kiểm tra chỉ hiển thị trạng thái; lịch chi tiết nằm ở tab Tin tức.
  if (spNews == null) items.push({ label: 'Tin tức', state: 'unk', text: 'CHƯA CÓ DỮ LIỆU' });
  else if (spNews.blocked) items.push({ label: 'Tin tức', state: 'bad', text: 'CẢNH BÁO' });
  else items.push({ label: 'Tin tức', state: 'ok', text: 'AN TOÀN' });
  // Giờ giao dịch (GMT+7)
  const h = spHour7(), s = Number(ea.trading_start_hour), e = Number(ea.trading_end_hour);
  let outOfHours = false;
  if (ea.time_filter_enabled === false || !Number.isFinite(s) || !Number.isFinite(e)) items.push({ label: 'Giờ giao dịch', state: 'ok', text: 'Không giới hạn' });
  else {
    const inside = s <= e ? (h >= s && h < e) : (h >= s || h < e);
    outOfHours = !inside;
    items.push({ label: 'Giờ giao dịch', state: inside ? 'ok' : 'bad', text: (inside ? 'Trong giờ ' : 'Ngoài giờ ') + s + 'h–' + e + 'h' });
  }
  // EA / vị thế
  const open = Array.isArray(chartOpenPositions) ? chartOpenPositions.length : 0;
  const maxPos = Number(ea.max_positions);
  if (ea.emergency_stop) items.push({ label: 'EA', state: 'bad', text: 'Dừng khẩn cấp' });
  else if (ea.auto_trade_enabled === false) items.push({ label: 'EA', state: 'warn', text: 'Tự động đang tắt' });
  else if (Number.isFinite(maxPos) && maxPos > 0 && open >= maxPos) items.push({ label: 'EA', state: 'bad', text: 'Đủ vị thế ' + open + '/' + maxPos });
  else items.push({ label: 'EA', state: 'ok', text: 'Mở ' + open + (Number.isFinite(maxPos) && maxPos > 0 ? '/' + maxPos : '') + ' vị thế' });
  // Vùng volume
  const vp = spVpState(side);
  if (!vp.known) items.push({ label: 'Vùng volume', state: 'unk', text: 'Bật VP để dò' });
  else items.push({ label: 'Vùng volume', state: vp.state === 'info' ? 'unk' : vp.state, text: vp.text });
  // D1
  const d1 = spD1Trend();
  if (!d1) items.push({ label: 'Xu hướng D1', state: 'unk', text: 'Chưa có dữ liệu D1' });
  else {
    const name = d1 === 'UP' ? 'Tăng' : d1 === 'DOWN' ? 'Giảm' : 'Đi ngang';
    let st = 'unk', txt = name;
    if (side && d1 !== 'FLAT') {
      const aligned = (side === 'BUY' && d1 === 'UP') || (side === 'SELL' && d1 === 'DOWN');
      st = aligned ? 'ok' : 'warn'; txt = name + (aligned ? ' · thuận' : ' · ngược lệnh');
    } else if (side) st = 'ok';
    items.push({ label: 'Xu hướng D1', state: st, text: txt });
  }
  let verdict, vcls;
  if (!side) { verdict = 'CHƯA CÓ TÍN HIỆU CHO MÃ NÀY'; vcls = ''; }
  else if (items.some(x => x.state === 'bad')) { verdict = 'NÊN CHỜ'; vcls = 'bad'; }
  else if (items.some(x => x.state === 'warn')) { verdict = 'CẨN THẬN'; vcls = 'warn'; }
  else { verdict = 'THUẬN LỢI'; vcls = 'ok'; }
  return { items, verdict, vcls, outOfHours };
}

function spNodes(sig, side) {
  const vr = spNum(sig && sig.volume_ratio);
  const r1 = spNum(sig && sig.rsi1), r2 = spNum(sig && sig.rsi2);
  let diff = spNum(sig && sig.rsi_diff);
  if (diff == null && r1 != null && r2 != null) diff = Math.abs(r1 - r2);
  let dist = spNum(sig && sig.distance_bars);
  if (!(dist > 0) && sig && Number(sig.time1) > 0 && Number(sig.time2) > Number(sig.time1)) {
    const sec = SP_TF_SEC[String(sig.timeframe || '').toUpperCase()];
    if (sec) dist = Math.round((Number(sig.time2) - Number(sig.time1)) / sec);
  }
  const zone = r2 == null || !side ? null : (side === 'SELL' ? r2 : 100 - r2);
  const d1 = spD1Trend();
  let d1s = null, d1t = '—';
  if (d1) {
    d1t = d1 === 'UP' ? '▲' : d1 === 'DOWN' ? '▼' : '–';
    d1s = !side || d1 === 'FLAT' ? 0.5 : (((side === 'BUY' && d1 === 'UP') || (side === 'SELL' && d1 === 'DOWN')) ? 0.9 : 0.25);
  }
  return [
    { name: 'Lệch RSI', s: diff == null ? null : spClamp(diff / 15), t: diff == null ? '—' : diff.toFixed(1) },
    { name: 'Volume', s: vr == null ? null : spClamp((vr - 0.8) / 1.2), t: vr == null ? '—' : vr.toFixed(1) + 'x' },
    { name: 'K.cách', s: dist == null ? null : (dist >= 8 && dist <= 30 ? 1 : dist >= 5 && dist <= 40 ? 0.6 : 0.3), t: dist == null ? '—' : String(dist) },
    { name: 'Vùng RSI', s: zone == null ? null : spClamp((zone - 45) / 30), t: zone == null ? '—' : zone.toFixed(0) },
    { name: 'D1', s: d1s, t: d1t },
    { name: 'Tin', s: spNews == null ? null : (spNews.blocked ? 0.05 : (spNews.event && spNews.minutes <= 60 ? 0.35 : 1)), t: spNews == null ? '—' : (spNews.blocked ? 'Chặn' : (spNews.event ? spNews.event.currency + ' ' + spNewsCountdown(spNews.event.timeMs) : 'OK')) },
  ];
}

/* Nhện tuần tra Volume <-> RSI: dùng nguyên bộ vẽ nhện hiện tại, chỉ đổi màu. */
let spVolRsiAssessment = '';
const spVolRsiPatrol = {
  raf:0, canvas:null, start:0, routeKey:'', route:[], lastBuild:0,
  paused:false, resumePending:false, anchor:null, anchorIndex:0, lastX:0, lastY:0,
  nextStop:0, dragHost:null, dragBound:false
};
function spVolRsiTimeLabel(time) {
  let date = null;
  if (typeof time === 'number') date = new Date(time * 1000);
  else if (time && typeof time === 'object' && time.year) date = new Date(Date.UTC(time.year, (time.month || 1)-1, time.day || 1));
  if (!date || !Number.isFinite(date.getTime())) return String(time || '');
  return new Intl.DateTimeFormat('en-GB', {
    timeZone:'Asia/Ho_Chi_Minh', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).format(date).replace(':','h');
}
function spVolRsiBuildRoute(stage) {
  try {
    if (typeof priceChart === 'undefined' || typeof rsiChart === 'undefined' ||
        typeof volumeSeries === 'undefined' || typeof rsiSeries === 'undefined') return [];
    const vols = volumeSeries.data() || [], rsis = rsiSeries.data() || [];
    if (vols.length < 12 || rsis.length < 2) return [];
    const stageRect = stage.getBoundingClientRect();
    const priceEl = $('priceChart'), rsiEl = $('rsiChart');
    if (!priceEl || !rsiEl) return [];
    const priceRect = priceEl.getBoundingClientRect(), rsiRect = rsiEl.getBoundingClientRect();
    const volX = t => {
      const x = priceChart.timeScale().timeToCoordinate(t);
      return Number.isFinite(x) ? priceRect.left-stageRect.left+x : NaN;
    };
    const rsiX = t => {
      const x = rsiChart.timeScale().timeToCoordinate(t);
      return Number.isFinite(x) ? rsiRect.left-stageRect.left+x : NaN;
    };
    const volPoint = v => {
      const x=volX(v.time), y=volumeSeries.priceToCoordinate(Number(v.value));
      return Number.isFinite(x)&&Number.isFinite(y)
        ? {x,y:priceRect.top-stageRect.top+y,time:v.time,kind:'volume',value:Number(v.value)} : null;
    };
    const rsiPoint = v => {
      const x=rsiX(v.time), y=rsiSeries.priceToCoordinate(Number(v.value));
      return Number.isFinite(x)&&Number.isFinite(y)
        ? {x,y:rsiRect.top-stageRect.top+y,time:v.time,kind:'rsi',value:Number(v.value)} : null;
    };
    const avgBefore = index => {
      const from=Math.max(0,index-11), sample=vols.slice(from,index);
      return sample.length ? sample.reduce((s,v)=>s+Math.max(0,Number(v.value)||0),0)/sample.length : 0;
    };
    const ratioAt = index => {
      const avg=avgBefore(index), value=Math.max(0,Number(vols[index]?.value)||0);
      return avg>0 ? value/avg : 0;
    };
    const currentIndex=vols.length-1, currentRsiRaw=rsis[rsis.length-1];
    const currentVol=volPoint(vols[currentIndex]), currentRsi=rsiPoint(currentRsiRaw);
    if(!currentVol||!currentRsi)return [];
    let best=null;
    for(let i=currentIndex-1;i>=11;i--){
      const x=volX(vols[i].time), ratio=ratioAt(i);
      if(!Number.isFinite(x))continue;
      if(ratio>=1.2){best={i,ratio};break;}
    }
    if(!best){
      let max=0;
      for(let i=11;i<currentIndex;i++){
        const ratio=ratioAt(i),x=volX(vols[i].time);
        if(Number.isFinite(x)&&ratio>max){max=ratio;best={i,ratio};}
      }
    }
    if(!best)return [];
    const hotRaw=vols[best.i], hotVol=volPoint(hotRaw);
    const linkedRaw=rsis.find(v=>v.time===hotRaw.time);
    const linkedRsi=linkedRaw?rsiPoint(linkedRaw):null;
    if(!hotVol||!linkedRsi)return [];
    const pct=Math.round((best.ratio-1)*100);
    const currentRatio=ratioAt(currentIndex), currentPct=Math.round((currentRatio-1)*100);
    const hotTime=spVolRsiTimeLabel(hotRaw.time);
    const linkedTone=linkedRsi.value>=70?'quá mua':linkedRsi.value<=30?'quá bán':
      linkedRsi.value>=55?'nghiêng tăng':linkedRsi.value<=45?'nghiêng giảm':'trung tính';
    const currentTone=currentRsi.value>=70?'đang ở vùng quá mua':currentRsi.value<=30?'đang ở vùng quá bán':
      currentRsi.value>=55?'đang nghiêng tăng':currentRsi.value<=45?'đang nghiêng giảm':'đang ở vùng trung tính';
    const volTone=pct>=100?'đột biến rất mạnh':pct>=50?'cao rõ rệt':pct>=20?'cao hơn nền':'không quá nổi bật';
    const currentVolTone=currentPct>=100?'đột biến':currentPct>=50?'cao rõ':currentPct>=20?'nhỉnh hơn nền':'gần mức trung bình';
    spVolRsiAssessment='Volume gần nhất '+(currentPct>=0?'+':'')+currentPct+'% so với SMA11 ('+currentVolTone+'), RSI hiện tại '+currentRsi.value.toFixed(1)+' '+currentTone+'. Cột Volume nổi bật '+(pct>=0?'+':'')+pct+'% tại '+hotTime+' ('+volTone+'); RSI cùng thời điểm '+linkedRsi.value.toFixed(1)+' ('+linkedTone+').';
    const route=[
      {...currentVol,label:'VOL hiện tại '+(currentPct>=0?'+':'')+currentPct+'% · '+spVolRsiTimeLabel(vols[currentIndex].time),assessment:'Volume hiện tại '+(currentPct>=0?'+':'')+currentPct+'% so với SMA11 · '+currentVolTone+'.'},
      {...hotVol,label:'VOL '+(pct>=0?'+':'')+pct+'% · '+hotTime,assessment:'Volume '+(pct>=0?'+':'')+pct+'% so với SMA11 · '+volTone+' · '+hotTime+'.'},
      {...linkedRsi,label:'RSI '+linkedRsi.value.toFixed(1)+' · '+hotTime,assessment:'RSI tại thời điểm Volume nổi bật là '+linkedRsi.value.toFixed(1)+' · '+linkedTone+'.'},
      {...currentRsi,label:'RSI hiện tại '+currentRsi.value.toFixed(1),assessment:'RSI hiện tại '+currentRsi.value.toFixed(1)+' · '+currentTone+'.'}
    ];
    const key=route.map(p=>String(p.time)+':'+p.kind).join('|');
    if(key!==spVolRsiPatrol.routeKey){
      spVolRsiPatrol.routeKey=key;
      spVolRsiPatrol.start=performance.now();
    }
    return route;
  } catch (_) { return []; }
}
function spVolRsiBindDrag(stage) {
  if(spVolRsiPatrol.dragBound)return;
  spVolRsiPatrol.dragBound=true;
  const begin=e=>{
    if(!e.target.closest('#priceChart, #rsiChart')||e.button>0)return;
    const route=spVolRsiPatrol.route||[];
    let nearest=-1,best=Infinity;
    route.forEach((p,i)=>{
      const d=Math.hypot(p.x-spVolRsiPatrol.lastX,p.y-spVolRsiPatrol.lastY);
      if(d<best){best=d;nearest=i;}
    });
    if(nearest<0)return;
    const p=route[nearest];
    // Lưu mốc dữ liệu gốc (thời gian + giá trị series), tuyệt đối không lưu pixel X/Y.
    spVolRsiPatrol.anchor={kind:p.kind,time:p.time,value:p.value};
    spVolRsiPatrol.anchorIndex=nearest;
    spVolRsiPatrol.paused=true;
    spVolRsiPatrol.resumePending=false;
  };
  const end=()=>{
    if(!spVolRsiPatrol.paused)return;
    spVolRsiPatrol.paused=false;
    spVolRsiPatrol.resumePending=true;
    spVolRsiPatrol.lastBuild=0;
  };
  stage.addEventListener('pointerdown',begin,true);
  window.addEventListener('pointerup',end,true);
  window.addEventListener('pointercancel',end,true);
}
function spVolumeRsiPatrolTick(now) {
  spVolRsiPatrol.raf=0;
  const stage=document.querySelector('.chart-stage'), panel=$('spiderScanner');
  if(!stage||!panel||panel.hidden||document.hidden){
    if(spVolRsiPatrol.canvas){spVolRsiPatrol.canvas.remove();spVolRsiPatrol.canvas=null;}
    // Ẩn do thu nhỏ/ẩn panel (không phải do tab nền): ghi mốc để mở lại thì chạy tiếp, không nhảy cóc.
    if(!document.hidden&&!spVolRsiPatrol.fxHiddenAt)spVolRsiPatrol.fxHiddenAt=now;
    spVolRsiPatrol.raf=requestAnimationFrame(spVolumeRsiPatrolTick);return;
  }
  if(spVolRsiPatrol.fxHiddenAt){
    spVolRsiPatrol.start+=now-spVolRsiPatrol.fxHiddenAt;
    spVolRsiPatrol.fxHiddenAt=0;spVolRsiPatrol.lastBuild=0;
  }
  spVolRsiBindDrag(stage);
  spVolRsiPatrol.raf=requestAnimationFrame(spVolumeRsiPatrolTick);
  if(now-(spVolRsiPatrol.lastDraw||0)<30)return;
  spVolRsiPatrol.lastDraw=now;
  const mustRebuild=spVolRsiPatrol.paused||!spVolRsiPatrol.route.length||
    now-spVolRsiPatrol.lastBuild>=700;
  if(mustRebuild){
    let next=spVolRsiBuildRoute(stage);
    if(next.length>=4){
      if(spVolRsiPatrol.anchor){
        const ai=next.findIndex(p=>p.kind===spVolRsiPatrol.anchor.kind&&p.time===spVolRsiPatrol.anchor.time);
        if(ai>=0)next=next.slice(ai).concat(next.slice(0,ai));
      }
      spVolRsiPatrol.route=next;
      if(spVolRsiPatrol.resumePending){
        spVolRsiPatrol.start=now;
        spVolRsiPatrol.resumePending=false;
        spVolRsiPatrol.anchor=null;
      }
    }
    spVolRsiPatrol.lastBuild=now;
  }
  const route=spVolRsiPatrol.route;
  if(route.length<4)return;
  let canvas=spVolRsiPatrol.canvas;
  if(!canvas||!canvas.isConnected){
    canvas=document.createElement('canvas');canvas.id='spiderVolumeRsiFx';
    canvas.setAttribute('aria-hidden','true');
    canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:43;pointer-events:none;overflow:visible';
    stage.appendChild(canvas);spVolRsiPatrol.canvas=canvas;
  }
  const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight),dpr=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  // Tốc độ 78 px/s và kích thước 7.5px đồng nhất với nhện Pivot.
  const phases=[],stopMs=4000;
  let cycle=0;
  for(let i=0;i<route.length;i++){
    const from=route[i],to=route[(i+1)%route.length],distance=Math.hypot(to.x-from.x,to.y-from.y);
    const travel=Math.max(3600,Math.min(6200,3600+distance*0.55));
    phases.push({kind:'move',from,to,duration:travel,index:i});cycle+=travel;
    phases.push({kind:'stop',point:to,duration:stopMs,index:(i+1)%route.length});cycle+=stopMs;
  }
  if(spVolRsiPatrol.paused&&spVolRsiPatrol.anchor){
    const anchorPoint=route.find(p=>p.kind===spVolRsiPatrol.anchor.kind&&p.time===spVolRsiPatrol.anchor.time);
    if(anchorPoint){
      spVolRsiPatrol.lastX=anchorPoint.x;spVolRsiPatrol.lastY=anchorPoint.y;
      spDrawMiniSpider(ctx,anchorPoint.x,anchorPoint.y,5.2,'#a78bfa',now/95,0);
    }
    return;
  }
  const elapsed=Math.max(0,now-spVolRsiPatrol.start)%cycle;
  let t=elapsed,phase=phases[phases.length-1];
  for(const p of phases){if(t<p.duration){phase=p;break;}t-=p.duration;}
  let x,y,angle=0,moving=false,showText=false,assessment='';
  if(phase.kind==='move'){
    const q=Math.max(0,Math.min(1,t/phase.duration));
    x=phase.from.x+(phase.to.x-phase.from.x)*q;
    y=phase.from.y+(phase.to.y-phase.from.y)*q;
    angle=Math.atan2(phase.to.y-phase.from.y,phase.to.x-phase.from.x);moving=true;
  }else{
    x=phase.point.x;y=phase.point.y;
    const next=route[(phase.index+1)%route.length];
    angle=Math.atan2(next.y-y,next.x-x);
    showText=true;assessment=phase.point.assessment||'';
    // Mỗi điểm dừng 4 giây: hiệu ứng sáng và đánh giá tạm thời.
    const q=t/phase.duration,radius=5+q*18;
    ctx.save();ctx.globalAlpha=1-q;ctx.strokeStyle='#c4b5fd';ctx.lineWidth=1.5;
    ctx.shadowColor='#a78bfa';ctx.shadowBlur=10;ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.stroke();
    ctx.globalAlpha=(1-q)*.85;ctx.lineWidth=1;
    for(let k=0;k<8;k++){const a=k*Math.PI/4,r1=radius+2,r2=radius+7;ctx.beginPath();ctx.moveTo(x+Math.cos(a)*r1,y+Math.sin(a)*r1);ctx.lineTo(x+Math.cos(a)*r2,y+Math.sin(a)*r2);ctx.stroke();}
    ctx.restore();
  }
  const bob=moving?Math.sin(now/75)*.85:Math.sin(now/180)*.3;
  // Nhãn chỉ hiện trong thời gian dừng, tự ẩn khi nhện bò tiếp.
  if(showText&&assessment){
    const label=phase.point.label||assessment;
    ctx.save();ctx.font='600 10px system-ui, sans-serif';
    const width=Math.min(w-16,Math.max(104,ctx.measureText(label).width+16));
    const tx=Math.max(8,Math.min(w-width-8,x-width/2));
    const ty=Math.max(20,Math.min(h-8,y-25));
    ctx.fillStyle='rgba(12,20,34,.94)';ctx.strokeStyle='rgba(196,181,253,.9)';ctx.lineWidth=1;
    ctx.beginPath();ctx.roundRect(tx,ty-15,width,22,6);ctx.fill();ctx.stroke();
    ctx.fillStyle='#eee8ff';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(label.slice(0,90),tx+width/2,ty-4,width-12);ctx.restore();
  }
  spVolRsiPatrol.lastX=x;spVolRsiPatrol.lastY=y;
  // Dùng đúng kích thước và bộ vẽ nhện của Pivot, chỉ khác màu tím.
  spDrawMiniSpider(ctx,x,y+bob,5.2,'#a78bfa',now/95,angle);
}
function spVolumeRsiPatrolStart() {
  if(spVolRsiPatrol.raf)return;
  spVolRsiPatrol.start=performance.now();
  spVolRsiPatrol.raf=requestAnimationFrame(spVolumeRsiPatrolTick);
}

let spRadarRaf = 0, spRadarCanvas = null, spRadarNodes = [], spRadarSide = null;
let spRadarPulseAt = 0, spRadarLastRTKey = '';
// Trạng thái dùng chung giữa nhện radar và nhện bắn tơ; không tạo RAF/timer mới.
let spiderSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
let spiderTradeSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
let spRadarLast = 0;
function spStopRadarAnimation() {
  if (spRadarRaf) cancelAnimationFrame(spRadarRaf);
  spRadarRaf = 0;
}
function spStartRadarAnimation(canvas, nodes, side) {
  spRadarCanvas = canvas; spRadarNodes = nodes; spRadarSide = side;
  if (!canvas || !canvas.clientWidth) return;
  spDrawRadar(canvas, nodes, side, performance.now());
  if (spRadarRaf || document.hidden || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const tick = now => {
    spRadarRaf = 0;
    const panel = $('spiderScanner');
    if (!panel || panel.hidden || spTab !== 'radar' || document.hidden ||
        !canvas.isConnected || !panel.querySelector('.sp-pane.on .sp-radar') ||
        (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    if (now - spRadarLast >= (spLiteFx() ? 66 : (spIsStandalone() ? 45 : 30))) { spRadarLast = now; spDrawRadar(canvas, spRadarNodes, spRadarSide, now); }
    spRadarRaf = requestAnimationFrame(tick);
  };
  spRadarRaf = requestAnimationFrame(tick);
}
// Mạng nhện thật: nan hoa + tơ xoắn võng xuống, giọt sương lấp lánh.
function spDrawWeb(ctx, cx, cy, R, n, ang, now) {
  const radii = [0.16, 0.32, 0.49, 0.66, 0.83, 1];
  const hash = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  const P = (i, f) => [cx + Math.cos(ang(i)) * R * f, cy + Math.sin(ang(i)) * R * f];
  const pulseAge = now - spRadarPulseAt;
  const ripple = spRadarPulseAt > 0 && pulseAge >= 0 && pulseAge < 1250 ? Math.sin(pulseAge / 70) * (1 - pulseAge / 1250) * 1.6 : 0;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // nan hoa
  for (let i = 0; i < n; i++) {
    const [x, y] = P(i, 1);
    const g = ctx.createLinearGradient(cx, cy, x, y);
    g.addColorStop(0, 'rgba(190,240,235,.42)'); g.addColorStop(1, 'rgba(120,200,190,.22)');
    ctx.strokeStyle = g; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
  }
  // tơ xoắn võng xuống giữa các nan hoa
  const dews = [];
  radii.forEach((f, k) => {
    ctx.beginPath();
    const ctrls = [];
    for (let i = 0; i < n; i++) {
      const [x1, y1] = P(i, f), [x2, y2] = P((i + 1) % n, f);
      const sag = 0.9 - 0.03 * k;
      const w = Math.sin(now / 1100 + i * 1.3 + k * 0.9) * 0.7 + ripple * (k + 1) / 6;
      const mxp = (x1 + x2) / 2, myp = (y1 + y2) / 2;
      const qx = cx + (mxp - cx) * sag + w, qy = cy + (myp - cy) * sag + w;
      if (i === 0) ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(qx, qy, x2, y2);
      ctrls.push([x1, y1, qx, qy, x2, y2, i]);
    }
    ctx.strokeStyle = k === radii.length - 1 ? 'rgba(160,225,220,.38)' : 'rgba(140,210,205,' + (0.16 + 0.1 * f).toFixed(2) + ')';
    ctx.lineWidth = k === radii.length - 1 ? 1.1 : 0.7; ctx.stroke();
    if (k > 0) ctrls.forEach(c => { if (hash(c[6] + 1, k + 3) > 0.35) dews.push([0.25 * c[0] + 0.5 * c[2] + 0.25 * c[4], 0.25 * c[1] + 0.5 * c[3] + 0.25 * c[5], hash(c[6], k), c[6], k]); });
  });
  // giọt sương trên nan hoa
  for (let i = 0; i < n; i++) for (let k = 1; k < radii.length; k += 2) {
    const [x, y] = P(i, radii[k] * 0.92 + 0.04); dews.push([x, y, hash(i + 9, k), i, k + 20]);
  }
  dews.forEach(([x, y, h, i, k]) => {
    const tw = (Math.sin(now / (520 + h * 500) + h * 40) + 1) / 2;
    const r = 0.9 + h * 1.0;
    const g = ctx.createRadialGradient(x - r * .3, y - r * .3, 0, x, y, r * 1.8);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.55 + tw * 0.4).toFixed(2) + ')'); g.addColorStop(.5, 'rgba(170,235,240,' + (0.22 + tw * 0.3).toFixed(2) + ')'); g.addColorStop(1, 'rgba(170,235,240,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 1.8, 0, Math.PI * 2); ctx.fill();
    if (tw > 0.93) {   // tia lấp lánh
      const L = 2.6 + h * 2;
      ctx.strokeStyle = 'rgba(255,255,255,' + ((tw - 0.93) * 11).toFixed(2) + ')'; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(x - L, y); ctx.lineTo(x + L, y); ctx.moveTo(x, y - L); ctx.lineTo(x, y + L); ctx.stroke();
    }
  });
}
// ===== Môi trường theo con vật: cá bơi trong biển, chim bay giữa trời, tên lửa giữa vũ trụ... =====
// Nhện (và con lạ chưa khai báo) giữ nguyên mạng nhện; con khác vẽ cảnh nền động + lưới sonar thay mạng nhện.
const SP_ENV_OF = { shark: 'sea', whale: 'sea', turtle: 'sea', crab: 'sea',
  eagle: 'sky', crane: 'sky', heli: 'sky', drone: 'sky', dragonfly: 'sky',
  rocket: 'space', ufo: 'space', owl: 'night',
  rabbit: 'meadow', cat: 'meadow', dog: 'meadow', bull: 'meadow', cheetah: 'meadow', bee: 'meadow', beetle: 'meadow',
  squirrel: 'forest', bear: 'forest', monkey: 'forest' };
const SP_ENV = {
  sea:    { bg: ['#0d4a66', '#0a2f4d', '#05192e'], acc: '103,232,249' },
  sky:    { bg: ['#173a66', '#2a5c8d', '#5a8fb8'], acc: '186,230,253' },
  space:  { bg: ['#050816', '#0a0f2c', '#160b33'], acc: '196,181,253' },
  night:  { bg: ['#0a1230', '#101b44', '#1b2a5c'], acc: '253,230,138' },
  meadow: { bg: ['#1d4468', '#2c7566', '#14452a'], acc: '190,242,100' },
  forest: { bg: ['#071f17', '#0c3324', '#05170f'], acc: '134,239,172' },
};
function spEnvId() {
  const id = typeof spActiveSkinId === 'function' ? spActiveSkinId() : 'classic';
  return SP_ENV_OF[id] || 'web';
}
const spH = (a, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
function spBgFish(ctx, x, y, s, a) {   // đàn cá nhỏ ở xa
  ctx.fillStyle = 'rgba(186,240,250,' + a + ')';
  ctx.beginPath(); ctx.ellipse(x, y, s * 1.7, s * 0.8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - s * 1.4, y); ctx.lineTo(x - s * 2.8, y - s * 0.9); ctx.lineTo(x - s * 2.8, y + s * 0.9); ctx.closePath(); ctx.fill();
}
const SP_SCENES = {
  sea(ctx, w, h, t) {
    for (let i = 0; i < 3; i++) {   // tia nắng xuyên mặt nước
      const x = w * (0.18 + i * 0.3) + Math.sin(t / 2600 + i * 2) * 10, sw = w * 0.11, a = 0.05 + 0.04 * Math.sin(t / 1800 + i);
      const g = ctx.createLinearGradient(x, 0, x + h * 0.3, h);
      g.addColorStop(0, 'rgba(170,245,255,' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(170,245,255,0)');
      ctx.fillStyle = g; ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x + sw, 0); ctx.lineTo(x + sw + h * 0.3, h); ctx.lineTo(x + h * 0.3 - sw * 0.3, h); ctx.closePath(); ctx.fill();
    }
    for (let i = 0; i < 5; i++) {   // đàn cá xa bơi ngang
      const x = ((t / 1000 * (12 + i * 3) + i * w * 0.37) % (w + 70)) - 35;
      spBgFish(ctx, x, h * (0.2 + 0.5 * spH(i, 3)) + Math.sin(t / 900 + i * 1.7) * 4, 3 + spH(i, 5) * 2.2, 0.2);
    }
    const sand = ctx.createLinearGradient(0, h - 9, 0, h);
    sand.addColorStop(0, 'rgba(214,190,140,0)'); sand.addColorStop(1, 'rgba(214,190,140,.22)');
    ctx.fillStyle = sand; ctx.fillRect(0, h - 9, w, 9);
    for (let i = 0; i < 14; i++) {   // bong bóng nổi lên
      const y = h + 6 - ((t / 1000 * (16 + spH(i) * 22) + spH(i, 2) * h) % (h + 12));
      const x = w * spH(i, 1) + Math.sin(t / 700 + i * 1.9) * 3, r = 0.8 + spH(i, 4) * 2;
      ctx.strokeStyle = 'rgba(210,248,255,.42)'; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, Math.PI * 2); ctx.fill();
    }
  },
  sky(ctx, w, h, t) {
    const sun = ctx.createRadialGradient(w * 0.82, h * 0.18, 0, w * 0.82, h * 0.18, h * 0.55);
    sun.addColorStop(0, 'rgba(255,236,170,.42)'); sun.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {   // mây trôi
      const cx = ((t / 1000 * (5 + i * 2.2) + i * w * 0.36) % (w + 170)) - 85, cy = h * (0.18 + 0.2 * ((i * 0.37) % 1) + 0.1 * (i % 2)), s = 0.8 + spH(i, 6) * 0.6;
      ctx.fillStyle = 'rgba(255,255,255,.15)';
      [[-14, 2, 10], [0, -4, 13], [15, 1, 11], [27, 4, 8], [4, 5, 12]].forEach(([dx, dy, r]) => { ctx.beginPath(); ctx.arc(cx + dx * s, cy + dy * s, r * s, 0, Math.PI * 2); ctx.fill(); });
    }
    ctx.strokeStyle = 'rgba(15,35,70,.45)'; ctx.lineWidth = 1.1; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {   // chim xa
      const x = ((t / 1000 * (14 + i * 4) + i * w * 0.5) % (w + 40)) - 20, y = h * (0.3 + i * 0.16) + Math.sin(t / 1300 + i) * 5, f = Math.sin(t / 150 + i * 2) * 2.4;
      ctx.beginPath(); ctx.moveTo(x - 5, y - f); ctx.quadraticCurveTo(x - 2, y - 1, x, y); ctx.quadraticCurveTo(x + 2, y - 1, x + 5, y - f); ctx.stroke();
    }
  },
  space(ctx, w, h, t) {
    const neb = (x, y, r, c) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); };
    neb(w * 0.25 + Math.sin(t / 5000) * 6, h * 0.7, w * 0.45, 'rgba(124,58,237,.2)');
    neb(w * 0.8 + Math.cos(t / 6000) * 6, h * 0.3, w * 0.4, 'rgba(56,189,248,.13)');
    for (let i = 0; i < 48; i++) {
      const tw = 0.45 + 0.55 * Math.sin(t / (500 + spH(i, 2) * 900) + i);
      ctx.fillStyle = 'rgba(255,255,255,' + (tw * 0.85).toFixed(2) + ')';
      ctx.beginPath(); ctx.arc(w * spH(i), h * spH(i, 1), 0.4 + spH(i, 3) * 0.9, 0, Math.PI * 2); ctx.fill();
    }
    const px = w * 0.12, py = h * 0.84, pr = h * 0.13, pg = ctx.createRadialGradient(px - pr * 0.4, py - pr * 0.4, 0, px, py, pr);
    pg.addColorStop(0, '#a78bfa'); pg.addColorStop(1, '#312e81');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(221,214,254,.45)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(px, py, pr * 1.7, pr * 0.4, -0.35, 0, Math.PI * 2); ctx.stroke();
    const ph = (t / 1000) % 6.5;
    if (ph < 0.7) {   // sao băng
      const p = ph / 0.7, x = w * 0.92 - p * w * 0.5, y = h * 0.08 + p * h * 0.36;
      const g = ctx.createLinearGradient(x, y, x + 38, y - 14); g.addColorStop(0, 'rgba(255,255,255,' + (1 - p).toFixed(2) + ')'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = g; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 38, y - 14); ctx.stroke();
    }
  },
  night(ctx, w, h, t) {
    for (let i = 0; i < 30; i++) {
      const tw = 0.4 + 0.6 * Math.sin(t / (600 + spH(i, 2) * 900) + i);
      ctx.fillStyle = 'rgba(255,250,220,' + (tw * 0.75).toFixed(2) + ')';
      ctx.beginPath(); ctx.arc(w * spH(i, 7), h * 0.7 * spH(i, 8), 0.4 + spH(i, 3) * 0.8, 0, Math.PI * 2); ctx.fill();
    }
    const mx = w * 0.84, my = h * 0.2, mr = Math.min(w, h) * 0.1;
    const glow = ctx.createRadialGradient(mx, my, mr * 0.5, mx, my, mr * 3);
    glow.addColorStop(0, 'rgba(254,243,199,.32)'); glow.addColorStop(1, 'rgba(254,243,199,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(mx, my, mr * 3, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.clip();   // trăng lưỡi liềm = đĩa trừ vòng lệch
    ctx.fillStyle = '#fef3c7'; ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.arc(mx + mr * 0.5, my - mr * 0.2, mr * 0.9, 0, Math.PI * 2); ctx.fill('evenodd');
    ctx.restore();
    for (let i = 0; i < 2; i++) {   // sương trôi
      const x = ((t / 1000 * (6 + i * 3) + i * w * 0.6) % (w + 200)) - 100, g = ctx.createRadialGradient(x, h * 0.85, 0, x, h * 0.85, w * 0.35);
      g.addColorStop(0, 'rgba(147,170,220,.18)'); g.addColorStop(1, 'rgba(147,170,220,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
  },
  meadow(ctx, w, h, t) {
    [[0.66, 0.05, 'rgba(21,128,61,.32)', 0], [0.78, 0.04, 'rgba(22,101,52,.55)', 2]].forEach(([base, amp, col, ph]) => {
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * base + Math.sin(x / w * 5 + ph) * h * amp);
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    });
    ctx.lineCap = 'round'; ctx.lineWidth = 1.2;
    for (let i = 0; i < 30; i++) {   // cỏ đung đưa
      const x = w * (i + spH(i)) / 30, hh = h * (0.08 + 0.07 * spH(i, 2)), sw = Math.sin(t / 700 + i * 0.8) * 3.2;
      ctx.strokeStyle = 'rgba(74,222,128,' + (0.35 + 0.25 * spH(i, 3)).toFixed(2) + ')';
      ctx.beginPath(); ctx.moveTo(x, h); ctx.quadraticCurveTo(x + sw * 0.4, h - hh * 0.6, x + sw, h - hh); ctx.stroke();
    }
    for (let i = 0; i < 10; i++) {   // phấn hoa bay lên
      const y = h - ((t / 1000 * (6 + spH(i, 2) * 8) + spH(i, 3) * h) % h), x = w * spH(i) + Math.sin(t / 900 + i) * 5;
      ctx.fillStyle = 'rgba(253,240,138,' + (0.25 + 0.3 * spH(i, 4)).toFixed(2) + ')'; ctx.beginPath(); ctx.arc(x, y, 0.9, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 2; i++) {   // bướm
      const cx = w * (0.3 + 0.4 * i) + Math.sin(t / 1700 + i * 3) * w * 0.18, cy = h * (0.42 + 0.12 * i) + Math.sin(t / 1100 + i) * h * 0.08;
      const f = 0.25 + 0.75 * Math.abs(Math.sin(t / 110 + i));
      ctx.fillStyle = i ? 'rgba(253,224,71,.75)' : 'rgba(244,114,182,.75)';
      [-1, 1].forEach(sd => { ctx.beginPath(); ctx.ellipse(cx + sd * 2.6 * f, cy, 3 * f, 2.2, sd * 0.5, 0, Math.PI * 2); ctx.fill(); });
    }
  },
  forest(ctx, w, h, t) {
    for (let i = 0; i < 5; i++) {   // thân cây xa
      const x = w * (0.06 + i * 0.22 + 0.04 * spH(i, 1)), tw = 6 + spH(i, 2) * 5;
      ctx.fillStyle = 'rgba(2,20,12,' + (0.4 + 0.2 * spH(i, 3)).toFixed(2) + ')'; ctx.fillRect(x, 0, tw, h);
    }
    const can = ctx.createRadialGradient(w * 0.5, 0, 0, w * 0.5, 0, w * 0.6);
    can.addColorStop(0, 'rgba(110,231,160,.18)'); can.addColorStop(1, 'rgba(110,231,160,0)');
    ctx.fillStyle = can; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) {   // lá rơi
      const y = ((t / 1000 * (9 + spH(i, 2) * 8) + spH(i, 3) * h) % (h + 10)) - 5, x = w * spH(i) + Math.sin(t / 800 + i * 1.3) * 8;
      ctx.fillStyle = 'rgba(134,239,172,.3)'; ctx.beginPath(); ctx.ellipse(x, y, 3, 1.5, t / 600 + i, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = 0; i < 8; i++) {   // đom đóm
      const x = w * spH(i, 5) + Math.sin(t / 1300 + i * 2) * 12, y = h * (0.35 + 0.5 * spH(i, 6)) + Math.cos(t / 1700 + i) * 8;
      const a = 0.15 + 0.85 * (Math.sin(t / 600 + i * 2.3) + 1) / 2, g = ctx.createRadialGradient(x, y, 0, x, y, 6);
      g.addColorStop(0, 'rgba(253,224,71,' + a.toFixed(2) + ')'); g.addColorStop(1, 'rgba(253,224,71,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
    }
  },
};
function spDrawEnv(ctx, w, h, env, now) {
  const E = SP_ENV[env];
  ctx.save();
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(0, 0, w, h, 10); else ctx.rect(0, 0, w, h);
  ctx.clip();
  const g = ctx.createLinearGradient(0, 0, 0, h);
  E.bg.forEach((c, i) => g.addColorStop(i / (E.bg.length - 1), c));
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  SP_SCENES[env](ctx, w, h, now);
  const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);   // tối viền để chữ nhãn dễ đọc
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.38)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, w, h);
  ctx.restore();
  ctx.strokeStyle = 'rgba(' + E.acc + ',.3)'; ctx.lineWidth = 1;
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(0.5, 0.5, w - 1, h - 1, 10); else ctx.rect(0.5, 0.5, w - 1, h - 1);
  ctx.stroke();
}
// Lưới sonar thay mạng nhện cho các con không phải nhện: vòng đồng tâm + nan + vạch chia
function spDrawSonar(ctx, cx, cy, R, n, ang, now, acc) {
  ctx.save();
  ctx.lineCap = 'round';
  [0.25, 0.5, 0.75, 1].forEach((f, k) => {
    ctx.strokeStyle = 'rgba(' + acc + ',' + (k === 3 ? 0.4 : 0.16 + 0.04 * k).toFixed(2) + ')';
    ctx.lineWidth = k === 3 ? 1.1 : 0.7;
    ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke();
  });
  for (let i = 0; i < n; i++) {
    const x = cx + Math.cos(ang(i)) * R, y = cy + Math.sin(ang(i)) * R;
    const g = ctx.createLinearGradient(cx, cy, x, y);
    g.addColorStop(0, 'rgba(' + acc + ',.34)'); g.addColorStop(1, 'rgba(' + acc + ',.14)');
    ctx.strokeStyle = g; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(' + acc + ',.3)'; ctx.lineWidth = 0.7; ctx.beginPath();
  for (let d = 0; d < 360; d += 15) {   // vạch chia trên vòng ngoài
    const a = d * Math.PI / 180, l = d % 45 ? 2 : 4;
    ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l));
  }
  ctx.stroke();
  ctx.restore();
}
// ===== Con vật tự bơi/bay trong cảnh: đi tới các đỉnh radar (ưu tiên đỉnh mạnh), lượn quanh rồi đi tiếp =====
const SP_ROAM = {   // speed px/s, size = bán kính vẽ con
  sea: { speed: 26, size: 5.4 }, sky: { speed: 34, size: 5 }, space: { speed: 38, size: 5 },
  night: { speed: 28, size: 5 }, meadow: { speed: 20, size: 4.6 }, forest: { speed: 18, size: 4.6 },
};
function spRoam(canvas, pts, nodes, env, now, cx, cy, R) {
  const cfg = SP_ROAM[env];
  let st = canvas._spRoam;
  if (!st) st = canvas._spRoam = { x: cx + R * 0.35, y: cy, h: 0, ti: 0, mode: 'go', until: 0, orb: 0, dir: 1, last: now, dist: 0, trail: [], tAt: 0, arrive: null };
  const dt = Math.min(0.06, Math.max(0, (now - st.last) / 1000)); st.last = now;
  const tgt = pts[st.ti % pts.length];
  let gx = tgt[0], gy = tgt[1];
  if (st.mode === 'linger') {   // lượn vòng quanh đỉnh: đuổi theo một điểm chạy trên quỹ đạo
    st.orb += dt * 1.7 * st.dir;
    gx += Math.cos(st.orb) * 12; gy += Math.sin(st.orb) * 12;
    if (now > st.until) {
      const wts = pts.map((_, i) => i === st.ti ? 0 : 0.25 + (nodes[i]?.s == null ? 0 : nodes[i].s) * 1.5);
      let r = Math.random() * wts.reduce((a, b) => a + b, 0), pick = 0;
      for (let i = 0; i < wts.length; i++) { r -= wts[i]; if (r <= 0) { pick = i; break; } }
      st.ti = pick; st.mode = 'go'; st.dir = Math.random() < 0.5 ? -1 : 1;
    }
  }
  const dx = gx - st.x, dy = gy - st.y, d = Math.hypot(dx, dy);
  const want = Math.atan2(dy, dx);
  let dh = want - st.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh));   // góc lệch ngắn nhất
  st.h += Math.max(-3 * dt, Math.min(3 * dt, dh));                       // quay đầu mềm, không giật
  const spd = cfg.speed * Math.min(1, 0.35 + d / 40);
  const wig = env === 'sea' ? Math.sin(now / 380) * 0.5 : 0;             // cá/cá mập lắc thân khi bơi
  st.x += Math.cos(st.h + wig * 0.4) * spd * dt;
  st.y += Math.sin(st.h + wig * 0.4) * spd * dt;
  st.dist += spd * dt;
  if (st.mode === 'go' && Math.hypot(tgt[0] - st.x, tgt[1] - st.y) < 9) {   // tới đỉnh: dừng lượn và báo cho radar loé sáng
    st.mode = 'linger'; st.until = now + 2200 + Math.random() * 2200;
    st.orb = Math.atan2(st.y - tgt[1], st.x - tgt[0]); st.arrive = { i: st.ti % pts.length, t: now };
  }
  // r cố định theo từng bong bóng (trước đây suy ra từ chỉ số mảng nên đổi liên tục => nhấp nháy/rung)
  if (now - st.tAt > 70) { st.tAt = now; st.bubbleSeq = ((st.bubbleSeq || 0) + 1) % 5; st.trail.push({ x: st.x, y: st.y, t: now, r: 0.8 + st.bubbleSeq * 0.35 }); }
  st.trail = st.trail.filter(p => now - p.t < 1100);
  return { x: st.x, y: st.y, h: st.h + wig * 0.25, phase: st.dist * 0.45 };
}
function spDrawRoamTrail(ctx, st, env, now, acc) {
  ctx.save();
  if (env === 'sea') {   // bong bóng nhả ra phía sau, nổi dần lên
    st.trail.forEach(p => {
      const a = 1 - (now - p.t) / 1100, r = p.r || 1;
      ctx.strokeStyle = 'rgba(210,248,255,' + (a * 0.55).toFixed(2) + ')'; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.arc(p.x + Math.sin(p.t / 200) * 1.5, p.y - (now - p.t) * 0.012, r, 0, Math.PI * 2); ctx.stroke();
    });
  } else if (st.trail.length > 1) {   // vệt bay/vệt chân mờ dần
    ctx.lineCap = 'round';
    for (let i = 1; i < st.trail.length; i++) {
      const a = 1 - (now - st.trail[i].t) / 1100;
      ctx.strokeStyle = 'rgba(' + acc + ',' + (a * 0.4).toFixed(2) + ')'; ctx.lineWidth = 1.6 * a + 0.4;
      ctx.beginPath(); ctx.moveTo(st.trail[i - 1].x, st.trail[i - 1].y); ctx.lineTo(st.trail[i].x, st.trail[i].y); ctx.stroke();
    }
  }
  ctx.restore();
}
function spDrawRadar(canvas, nodes, side, now = performance.now()) {
  if (!canvas || !canvas.clientWidth) return;
  const signature = nodes.map(nd => nd.name + ':' + (nd.s == null ? '-' : nd.s.toFixed(3)) + ':' + nd.t).join('|');
  if (canvas.dataset.spSignature !== signature) {
    canvas.dataset.spSignature = signature;
    canvas._spChangedAt = now;
  }
  const changeAge = now - (canvas._spChangedAt || now);
  const w = canvas.clientWidth, h = canvas.clientHeight || 150;
  const dpr = Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1));   // giới hạn 2x: iPhone 3x vẽ nhiều gấp ~2,25 lần điểm ảnh, dễ giật
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // Panel thu gọn (mini): bỏ nhãn 2 dòng quanh đỉnh để radar to hơn gấp ~1,6 lần, chỉ giữ điểm + đỉnh yếu nhất.
  const mini = !!(canvas.closest && canvas.closest('.sp-collapsed'));
  const n = nodes.length, cx = w / 2, cy = h / 2 + (mini ? 1 : 2), R = mini ? Math.max(14, Math.min(w / 2 - 14, h / 2 - 9)) : Math.min(w / 2 - 34, h / 2 - 22);
  const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
  const pt = (i, f) => [cx + Math.cos(ang(i)) * R * f, cy + Math.sin(ang(i)) * R * f];
  const env = spEnvId(), acc = env === 'web' ? null : SP_ENV[env].acc;
  if (env === 'web') spDrawWeb(ctx, cx, cy, R, n, ang, now);
  else { spDrawEnv(ctx, w, h, env, now); spDrawSonar(ctx, cx, cy, R, n, ang, now, acc); }
  // Tia quét radar quay liên tục quanh mạng nhện.
  const sweep = (now / 1900) % (Math.PI * 2) - Math.PI / 2;
  ctx.save();
  // Chỉ giữ vùng quét hình quạt, không vẽ tia vàng sắc chạy quanh radar.
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, sweep - 0.36, sweep); ctx.closePath();
  ctx.fillStyle = acc ? 'rgba(' + acc + ',.18)' : 'rgba(255,176,72,.16)'; ctx.fill();
  ctx.restore();
  const pulseAge = now - spRadarPulseAt;
  if (spRadarPulseAt > 0 && pulseAge >= 0 && pulseAge < 1250) {
    const p = pulseAge / 1250;
    ctx.beginPath(); ctx.arc(cx, cy, 5 + p * (R - 5), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(74,222,190,' + ((1 - p) * .62).toFixed(3) + ')';
    ctx.lineWidth = 1.6; ctx.stroke();
  }
  const known = nodes.some(nd => nd.s != null);
  const main = side === 'SELL' ? '240,107,126' : '39,201,149';
  if (known) {
    ctx.beginPath();
    nodes.forEach((nd, i) => { const [x, y] = pt(i, nd.s == null ? 0.06 : Math.max(0.06, nd.s)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.fillStyle = 'rgba(' + main + ',.2)'; ctx.fill();
    ctx.strokeStyle = 'rgba(' + main + ',.9)'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  let weakest = -1, low = 2;
  nodes.forEach((nd, i) => { if (nd.s != null && nd.s < low) { low = nd.s; weakest = i; } });
  ctx.font = '700 9px system-ui, sans-serif'; ctx.textBaseline = 'middle';
  nodes.forEach((nd, i) => {
    const [x, y] = pt(i, nd.s == null ? 0.06 : Math.max(0.06, nd.s));
    const pulse = (Math.sin(now / 360 + i * 1.7) + 1) / 2;
    ctx.beginPath(); ctx.arc(x, y, 5 + pulse * 2.2, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(110,255,222,' + (0.12 + pulse * 0.22) + ')'; ctx.lineWidth = 1; ctx.stroke();
    const arr = acc && canvas._spRoam && canvas._spRoam.arrive;
    if (arr && arr.i === i && now - arr.t < 1000) {   // con vật vừa tới đỉnh: vòng sóng lan ra
      const q = (now - arr.t) / 1000;
      ctx.beginPath(); ctx.arc(x, y, 4 + q * 16, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(' + acc + ',' + ((1 - q) * 0.8).toFixed(2) + ')'; ctx.lineWidth = 1.4; ctx.stroke();
    }
    if (changeAge >= 0 && changeAge < 1100) {
      const flash = 1 - changeAge / 1100;
      ctx.beginPath(); ctx.arc(x, y, 4 + (1 - flash) * 13, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,239,166,' + (flash * 0.8) + ')'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(x, y, 3.2 + pulse * 0.8, 0, Math.PI * 2); ctx.fillStyle = spColor(nd.s); ctx.fill();
    if (mini) {   // mini: không in nhãn; chỉ gắn tên + giá trị cho đỉnh yếu nhất (nếu < 0.5)
      if (i === weakest && nd.s != null && nd.s < 0.5) {
        const tx = Math.min(w - 16, Math.max(16, x + (cx - x) * 0.32)), ty = Math.min(h - 6, Math.max(7, y + (cy - y) * 0.32 + (y < cy ? 7 : -7)));
        const label = nd.name + ' ' + nd.t;
        ctx.save(); ctx.font = '800 8px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(3,10,22,.85)'; ctx.strokeText(label, tx, ty);
        ctx.fillStyle = spColor(nd.s); ctx.fillText(label, tx, ty); ctx.restore();
      }
      return;
    }
    const lx = cx + Math.cos(ang(i)) * (R + 13), ly = cy + Math.sin(ang(i)) * (R + 13);
    ctx.textAlign = Math.abs(Math.cos(ang(i))) < 0.25 ? 'center' : Math.cos(ang(i)) > 0 ? 'left' : 'right';
    const lxx = Math.abs(Math.cos(ang(i))) < 0.25 ? lx : lx + (Math.cos(ang(i)) > 0 ? -4 : 4);
    if (acc) {   // viền tối quanh chữ để đọc được trên nền cảnh
      ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(3,10,22,.75)';
      ctx.strokeText(nd.name, lxx, ly - 5); ctx.strokeText(nd.t, lxx, ly + 5); ctx.restore();
    }
    ctx.fillStyle = acc ? '#d3e2f0' : '#8aa3b9'; ctx.fillText(nd.name, lxx, ly - 5);
    ctx.fillStyle = spColor(nd.s); ctx.fillText(nd.t, lxx, ly + 5);
  });
  if (mini && known) {   // huy hiệu góc trái trên: hướng, đọc ra ngay không cần chữ nhỏ
    ctx.font = '900 9px system-ui, sans-serif'; ctx.lineWidth = 3;
    const arrow = side === 'SELL' ? '▼ SELL' : side === 'BUY' ? '▲ BUY' : '';
    if (arrow) { ctx.strokeText(arrow, 5, 16); ctx.fillStyle = col; ctx.fillText(arrow, 5, 16); }
    ctx.restore();
  }
  // Nhện bò trên chính các đoạn thẳng nối các đỉnh tín hiệu (Tin → Giá → RSI...).
  // Không bò theo vòng lưới cố định; vị trí luôn bám theo giá trị radar hiện tại.
  if (n >= 2) {
    const vertices = nodes.map((nd, i) => pt(i, nd.s == null ? 0.06 : Math.max(0.06, nd.s)));
    // Nhện Radar tuần tra chậm, độc lập tốc độ với nhện trên chart.
    // Liên kết chỉ đổi màu/nhãn, không kéo Radar chạy nhanh theo tiến trình chart.
    const radarLink = spiderTradeSharedLink.active ? spiderTradeSharedLink : spiderSharedLink;
    const linkMatches = radarLink.active
      && String($('symbol').value || '').toUpperCase() === radarLink.symbol;
    let sx, sy, heading, gait = now / 150, wob = Math.sin(now / 650) * 0.10, size = 3.8;
    if (acc) {   // không phải nhện: tự bơi/bay tự do trong cảnh thay vì bò theo cạnh đa giác
      const rm = spRoam(canvas, vertices, nodes, env, now, cx, cy, R);
      spDrawRoamTrail(ctx, canvas._spRoam, env, now, acc);
      sx = rm.x; sy = rm.y; heading = rm.h; gait = rm.phase; wob = 0; size = SP_ROAM[env].size;
    } else {
      const crawl = (now / 14500) % n;
      const edge = Math.floor(crawl), along = crawl - edge;
      const [ax, ay] = vertices[edge];
      const [bx, by] = vertices[(edge + 1) % n];
      sx = ax + (bx - ax) * along;
      sy = ay + (by - ay) * along;
      heading = Math.atan2(by - ay, bx - ax);
    }
    const linkedColor = linkMatches
      ? (radarLink.phase === 'danger' ? '#fb8796' : radarLink.phase === 'carry' ? '#ffe08a' : '#8debd1')
      : '#ffc16b';
    spDrawMiniSpider(ctx, sx, sy, size, linkedColor, gait, heading + wob);
    // Giữ nhãn +H/+L cho cả tuần tra; chỉ chế độ tuần tra không có hiệu ứng phóng tơ. 
    const showPreyTag = linkMatches && radarLink.prey;
    if (showPreyTag) {
      ctx.save();
      ctx.font = '800 9px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffe39a';
      ctx.fillText(radarLink.prey, sx + 8, sy - 7);
      ctx.restore();
    }
  }
  if (!known) {
    ctx.fillStyle = '#6f8498'; ctx.textAlign = 'center'; ctx.font = '600 10px system-ui, sans-serif';
    ctx.fillText('Chưa có tín hiệu', cx, cy);
  }
}

function spTodayResults() {
  const rows = (Array.isArray(tradeHistoryRows) ? tradeHistoryRows : [])
    .filter(p => Number(p.closed_at) > 0 && isTodaySignal({ signal_time: Number(p.closed_at) }))
    .sort((a, b) => Number(b.closed_at) - Number(a.closed_at));
  return rows.map(p => ({ profit: Number(p.profit) || 0, symbol: p.symbol }));
}

function spMood(latest, checks, results, other, openPositions) {
  const W = spWho(), WC = spWhoCap();
  const now = Date.now() / 1000;
  const positions = Array.isArray(openPositions) ? openPositions : [];
  if (positions.length) {
    const net = positions.reduce((sum, p) => sum + (Number.isFinite(Number(p.profit)) ? Number(p.profit) : 0), 0);
    const p = positions[0];
    const side = String(p.type || p.direction || p.side || '').toUpperCase();
    const isBuy = side === 'BUY' || side === 'POSITION_TYPE_BUY' || side === '0' || Number(p.type) === 0;
    const isSell = side === 'SELL' || side === 'POSITION_TYPE_SELL' || side === '1' || Number(p.type) === 1;
    const entry = Number(p.entry), sl = Number(p.sl), tp = Number(p.tp);
    const price = Number(latestMarketPrice);
    const protectedSL = entry > 0 && sl > 0 && (isBuy ? sl >= entry : isSell ? sl <= entry : false);
    let tpProgress = null;
    if ((isBuy || isSell) && entry > 0 && tp > 0 && price > 0 && tp !== entry) {
      tpProgress = isBuy ? (price - entry) / (tp - entry) : (entry - price) / (entry - tp);
    }
    const countText = positions.length > 1 ? positions.length + ' lệnh đang chạy' : 'Lệnh đang chạy';
    if (tpProgress != null && tpProgress >= 0.85)
      return { k: 'happy', state: 'SẮP CHẠM TP', text: '' + WC + ' áp sát mục tiêu, đang canh chốt lời' };
    if (protectedSL)
      return { k: 'happy', state: 'ĐANG BẢO VỆ', text: countText + ' · ' + WC + ' đã dời SL để bảo vệ vốn' };
    if (net > 0)
      return { k: 'happy', state: 'ĐANG CÓ LỜI', text: countText + ' · ' + WC + ' đang cố gắng giữ đà lợi nhuận +' + net.toFixed(2) + ' USD' };
    if (net < 0)
      return { k: 'sad', state: 'ĐANG ÂM', text: countText + ' · ' + WC + ' đang phòng thủ ' + net.toFixed(2) + ' USD' };
    return { k: 'prey', state: 'ĐANG THEO DÕI', text: countText + ' · ' + WC + ' bám sát biến động, chờ cơ hội' };
  }
  if (spNews && spNews.blocked) return { k: 'alert', state: 'CẢNH BÁO', text: 'Tin tức đang chặn, ' + W + ' đứng yên chờ' };
  if (checks.outOfHours) return { k: 'sleep', state: 'NGỦ', text: 'Ngoài giờ giao dịch, ' + W + ' nghỉ một nhịp…' };
  if (latest && String(latest.signal_type || '').toUpperCase() === 'RT') {
    const age = now - (Number(latest.signal_time) - brokerOffsetSec);
    if (age >= -60 && age < 300) return { k: 'prey', state: 'SĂN TÍN HIỆU', text: 'Tín hiệu realtime vừa xuất hiện, ' + W + ' đang áp sát tín hiệu!' };
  }
  if (other) {
    const sd = spSideOf(other);
    return { k: 'prey', state: 'MÃ KHÁC', link: other, text: String(other.symbol || '') + ' vừa có tín hiệu ' + (sd === 'BUY' ? '▲' : '▼') + ', chạm để xem' };
  }
  if (results.length) {
    if (results[0].profit > 0) return { k: 'happy', state: 'GIAO DỊCH VỪA THẮNG', text: 'Nhiệm vụ trước đã xong, ' + W + ' đang tuần tra tiếp' };
    if (results[0].profit < 0) return { k: 'sad', state: 'GIAO DỊCH VỪA THUA', text: '' + WC + ' vừa khép lại một lệnh, đang tìm nhịp mới' };
  }
  return latest ? { k: '', state: 'CHỜ XÁC NHẬN', text: WC + ' đã thấy tín hiệu, đang chờ nến xác nhận' } : { k: '', state: 'ĐANG TUẦN TRA', text: 'Chưa có lệnh, ' + W + ' đang tuần tra tìm tín hiệu…' };
}

function spCollectToday(signals) {
  (Array.isArray(signals) ? signals : []).forEach(s => {
    if (!s || !(Number(s.time1) > 0) || !isTodaySignal(s)) return;
    spPool.set(signalKey(s), s);
  });
  if (spPool.size > 200) [...spPool.keys()].slice(0, spPool.size - 120).forEach(k => spPool.delete(k));
}
function spDivergenceChatLines() {
  const unique = new Map();
  [...spPool.values(), ...(Array.isArray(spList) ? spList : []), ...(Array.isArray(rtSignals) ? rtSignals : [])]
    .forEach(s => {
      const t = Number(s && (s.signal_time || s.time2));
      if (!(t > 0) || !s.symbol) return;
      unique.set(signalKey(s), s);
    });
  const rows = [...unique.values()];
  const todayStart = (() => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone:'Asia/Ho_Chi_Minh', year:'numeric', month:'2-digit', day:'2-digit'
    }).formatToParts(new Date());
    const get = type => Number(parts.find(p => p.type === type)?.value || 0);
    return Date.UTC(get('year'), get('month') - 1, get('day')) / 1000 - 7 * 3600;
  })();
  const todayRows = rows.filter(s => {
    const t = Number(s.signal_time || s.time2) - brokerOffsetSec;
    return t >= todayStart;
  });
  const todayText = todayRows.length
    ? 'Hôm nay đã ghi nhận ' + todayRows.length + ' tín hiệu phân kỳ'
    : 'Hôm nay chưa có tín hiệu phân kỳ mới';
  const d1 = spD1Trend();
  const trendText = !d1 ? 'Xu hướng D1 đang chờ đủ dữ liệu nến'
    : d1 === 'UP' ? 'Xu hướng ngày đang nghiêng tăng'
    : d1 === 'DOWN' ? 'Xu hướng ngày đang nghiêng giảm'
    : 'Xu hướng ngày hiện đi ngang, chưa rõ hướng';
  return [trendText, todayText];
}
function spRealtimeChatLines(signal) {
  if (!signal || String(signal.signal_type || '').toUpperCase() !== 'RT') return [];
  const age = Date.now()/1000 - (Number(signal.signal_time) - brokerOffsetSec);
  if (!(age >= -60 && age < 300)) return [];
  const side = spSideOf(signal);
  const direction = side === 'BUY' ? 'BUY' : side === 'SELL' ? 'SELL' : 'hai chiều';
  const kind = String(signal.divergence || 'phân kỳ').replace(/_/g, ' ').toLowerCase();
  const lines = [
    'Vừa phát hiện ' + kind + ' ' + direction + ' trên ' + String(signal.symbol || '').toUpperCase() + ' ' + String(signal.timeframe || '')
  ];
  const r1 = spNum(signal.rsi1), r2 = spNum(signal.rsi2);
  const diff = spNum(signal.rsi_diff) ?? (r1 != null && r2 != null ? Math.abs(r1-r2) : null);
  if (diff != null) lines.push('Hai đỉnh/đáy RSI lệch nhau ' + diff.toFixed(1) + ' điểm');
  const vr = spNum(signal.volume_ratio);
  if (vr != null) lines.push('Khối lượng đạt ' + vr.toFixed(1) + ' lần mức tham chiếu');
  const dist = spNum(signal.distance_bars);
  if (dist != null && dist > 0) lines.push('Hai pivot cách nhau ' + dist.toFixed(0) + ' nến');
  const d1 = spD1Trend();
  if (d1 && side) {
    const aligned = (side === 'BUY' && d1 === 'UP') || (side === 'SELL' && d1 === 'DOWN');
    lines.push(d1 === 'FLAT' ? 'D1 đang đi ngang · tín hiệu chưa có xu hướng ngày hỗ trợ' :
      aligned ? 'Tín hiệu đang cùng hướng xu hướng D1' : 'Lưu ý: tín hiệu đang ngược xu hướng D1');
  }
  return lines;
}

function spiderPlusRender(panel, latest, list) {
  if (!panel || !panel.querySelector('.sp-body')) return;
  spRefreshWhoNames();
  spRefreshNewsStateFromSettings();
  const side = spSideOf(latest);
  const checks = spChecks(side);
  const results = spTodayResults();
  // Tín hiệu RT mới (dưới 5 phút) của mã khác mã đang mở
  const curSym = String($('symbol').value || '').toUpperCase();
  const nowSec = Date.now() / 1000;
  const tsOf = s => Number(s.signal_time || s.time2) || 0;
  let other = null;
  spPool.forEach(s => {
    if (String(s.symbol || '').toUpperCase() === curSym || !spSideOf(s) || String(s.signal_type || '').toUpperCase() !== 'RT') return;
    const age = nowSec - (Number(s.signal_time) - brokerOffsetSec);
    if (age >= -60 && age < 300 && (!other || tsOf(s) > tsOf(other))) other = s;
  });
  const openForMood = (Array.isArray(chartOpenPositions) ? chartOpenPositions : [])
    .filter(p => String(p.symbol || '').toUpperCase() === curSym);
  const mood = spMood(latest, checks, results, other, openForMood);

  panel.className = panel.className.replace(/\bsp-m-\S+/g, '').trim();
  if (mood.k) panel.classList.add('sp-m-' + mood.k);
  panel.classList.toggle('sp-collapsed', spCollapsed);
  // Thu nhỏ: không có radar để vẽ nên dừng vòng lặp radar (các animation pivot/volume/entry trên chart vẫn chạy).
  if (spTab !== 'radar' || spCollapsed || panel.hidden) spStopRadarAnimation();
  spSpiderChat(panel, mood);
  const toggle = panel.querySelector('.sp-min-toggle');
  toggle.textContent = spCollapsed ? '+' : '−';
  toggle.setAttribute('aria-expanded', String(!spCollapsed));

  const dirEl = panel.querySelector('.sp-dir');
  dirEl.textContent = side === 'BUY' ? '▲ BUY' : side === 'SELL' ? '▼ SELL' : '';
  dirEl.hidden = !side;
  dirEl.classList.toggle('sell', side === 'SELL');
  const currentSymbol = String($('symbol').value || '').toUpperCase();
  const displaySymbol = latest ? String(latest.symbol || currentSymbol) : currentSymbol;
  const displayTf = latest ? String(latest.timeframe || '—') : '';
  const openForSymbol = (Array.isArray(chartOpenPositions) ? chartOpenPositions : [])
    .filter(p => String(p.symbol || '').toUpperCase() === currentSymbol && Number.isFinite(Number(p.profit)));
  const totalSymbolProfit = openForSymbol.reduce((sum, p) => sum + Number(p.profit), 0);
  const hasOpenProfit = openForSymbol.length > 0;
  const profitSuffix = hasOpenProfit ? ' ' + (totalSymbolProfit > 0 ? '+' : '') + totalSymbolProfit.toFixed(2) + ' USD' : '';
  const symEl = panel.querySelector('.sp-sym');
  // Có lệnh đang chạy (hiện profit) thì bỏ khung thời gian cho ngắn gọn.
  symEl.textContent = displaySymbol + (displayTf && !hasOpenProfit ? ' · ' + displayTf : '') + profitSuffix;
  symEl.classList.toggle('profit', hasOpenProfit && totalSymbolProfit >= 0);
  symEl.classList.toggle('loss', hasOpenProfit && totalSymbolProfit < 0);
  const typeEl = panel.querySelector('.sp-type');
  typeEl.textContent = latest && latest.signal_type ? String(latest.signal_type) : '';
  typeEl.hidden = !latest || !latest.signal_type;

  const badge = panel.querySelector('.sp-badge');
  const showOtherBadge = !!(other && (!latest || signalKey(other) !== signalKey(latest)));
  if (showOtherBadge) {
    const osd = spSideOf(other);
    badge.textContent = String(other.symbol || '') + ' ' + (osd === 'BUY' ? '▲' : '▼');
    badge.dataset.k = signalKey(other);
  } else {
    badge.textContent = latest && String(latest.symbol || '').toUpperCase() !== currentSymbol
      ? '' : (side ? (side === 'BUY' ? '▲ BUY' : '▼ SELL') : '');
    delete badge.dataset.k;
  }
  const spRtFresh = x => {
    if (!x || String(x.signal_type || '').toUpperCase() !== 'RT') return false;
    const age = nowSec - (Number(x.signal_time || x.time2) - brokerOffsetSec);
    return age >= -60 && age < 300;
  };
  // Thu nhỏ: hướng chỉ hiện khi có tín hiệu realtime (dưới 5 phút); còn lại chỉ là bản tin chạy chữ.
  panel.classList.toggle('sp-rt-live', !!((side && spRtFresh(latest)) || showOtherBadge));
  badge.classList.toggle('other', showOtherBadge);
  badge.classList.toggle('sp-act', showOtherBadge);
  badge.classList.toggle('sell', !showOtherBadge && side === 'SELL');

  panel.querySelectorAll('.sp-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === spTab));
  panel.querySelectorAll('.sp-pane').forEach(p => p.classList.toggle('on', p.dataset.pane === spTab));

  if (spTab === 'radar' && !spCollapsed) spRenderInfo(panel, latest);

  // Checklist
  if (spTab === 'check') {
    panel.querySelector('.sp-checks').innerHTML = checks.items.map(it =>
      '<div class="sp-chk ' + (it.state === 'unk' ? '' : it.state) + '"><i></i><b>' + esc(it.label) + '</b><span>' + esc(it.text) + '</span></div>').join('');
    const v = panel.querySelector('.sp-verdict');
    v.textContent = checks.verdict; v.className = 'sp-verdict ' + checks.vcls;
  }

  // Timeline + kết quả hôm nay
  if (spTab === 'today') {
    const sym = String($('symbol').value || '').toUpperCase();
    const dots = [...spPool.values()].filter(s => String(s.symbol || '').toUpperCase() === sym)
      .sort((a, b) => Number(a.signal_time || a.time2) - Number(b.signal_time || b.time2)).slice(-14);
    const line = panel.querySelector('.sp-line');
    line.innerHTML = dots.length ? dots.map(s => {
      const sell = spSideOf(s) === 'SELL', rt = String(s.signal_type || '').toUpperCase() === 'RT';
      const side = sell ? 'SELL' : 'BUY', type = rt ? 'RT' : 'HIST';
      const t = new Date((Number(s.signal_time || s.time2) - brokerOffsetSec) * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
      return '<span class="sp-dot ' + (sell ? 'sell ' : 'buy ') + (rt ? 'rt' : 'hist') + '" aria-label="' + esc(side + ' ' + type + ' ' + s.symbol + ' ' + t) + '">'
        + '<b>' + side + '</b><i>' + type + '</i><small>' + t + '</small></span>';
    }).join('') : '<span class="sp-sum">Chưa có tín hiệu hôm nay cho mã này</span>';
    panel.querySelector('.sp-sum-sig').textContent = dots.length ? dots.length + ' tín hiệu hôm nay' : '';
    const wins = results.filter(r => r.profit > 0).length, losses = results.filter(r => r.profit < 0).length;
    const net = results.reduce((a, r) => a + r.profit, 0);
    panel.querySelector('.sp-res').innerHTML = results.slice(0, 16).reverse().map(r => '<i class="' + (r.profit < 0 ? 'l' : '') + '" title="' + esc(r.symbol || '') + '"></i>').join('');
    panel.querySelector('.sp-sum-res').textContent = results.length
      ? 'Hôm nay: ' + wins + ' thắng · ' + losses + ' thua · ' + (net > 0 ? '+' : '') + net.toFixed(2) : 'Hôm nay chưa có lệnh đóng';
  }
  if (spTab === 'today') spRenderScan(panel, checks);
  if (spTab === 'news') spRenderNews(panel);
  spDrawTradeSilk();
}

// Tab Quét mã: tín hiệu mới nhất hôm nay của từng mã
function spRenderScan(panel, curChecks) {
  const cur = String($('symbol').value || '').toUpperCase();
  const ts = s => Number(s.signal_time || s.time2) || 0;
  const rank = s => (String(s.signal_type || '').toUpperCase() === 'RT' ? 1 : 0);
  const best = new Map();
  spPool.forEach(s => {
    if (!spSideOf(s)) return;
    const k = String(s.symbol || '').toUpperCase();
    const o = best.get(k);
    if (!o || rank(s) > rank(o) || (rank(s) === rank(o) && ts(s) > ts(o))) best.set(k, s);
  });
  const allSyms = [...$('symbol').options].map(o => String(o.value || o.text).toUpperCase());
  const rows = [...best.entries()].map(([sym, s]) => {
    const side = spSideOf(s);
    const ck = sym === cur ? curChecks : spChecks(side);
    let vd, cls;
    if (sym === cur) { vd = ck.verdict.replace('CHƯA CÓ TÍN HIỆU CHO MÃ NÀY', '—'); cls = ck.vcls; }
    else if (ck.items.slice(0, 3).some(x => x.state === 'bad')) { vd = 'NÊN CHỜ'; cls = 'bad'; }
    else { vd = 'MỞ MÃ ĐỂ DÒ'; cls = ''; }
    return { sym, s, side, vd, cls };
  }).sort((a, b) => ts(b.s) - ts(a.s)).slice(0, 8);
  const list = panel.querySelector('.sp-scanlist');
  list.innerHTML = rows.length ? rows.map(r => {
    const t = new Date((ts(r.s) - brokerOffsetSec) * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
    return '<button type="button" class="sp-row sp-act' + (r.sym === cur ? ' cur' : '') + '" data-k="' + esc(signalKey(r.s)) + '" aria-label="' + esc(r.sym + ' ' + r.side) + '">'
      + '<span class="d ' + (r.side === 'BUY' ? 'buy' : 'sell') + '">' + (r.side === 'BUY' ? '▲' : '▼') + '</span>'
      + '<span class="s">' + esc(r.sym) + '</span><span class="tf">' + esc(String(r.s.timeframe || '')) + ' · ' + t + '</span>'
      + '<i class="vd ' + r.cls + '" title="' + esc(r.vd) + '"></i></button>';
  }).join('') : '<span class="sp-sum">Chưa có tín hiệu nào hôm nay</span>';
  const none = allSyms.filter(x => !best.has(x)).length;
  panel.querySelector('.sp-sum-scan').textContent = rows.length
    ? rows.length + ' mã có tín hiệu' + (none > 0 ? ' · ' + none + ' mã chưa có' : '') + ' · chạm để mở · chấm xám: mở mã để dò đủ' : '';
}

function spRenderNews(panel) {
  const now = Date.now();
  const horizon = now + 7 * 24 * 60 * 60 * 1000;
  const unique = new Map();
  spSettingsNewsEvents().forEach(e => {
    if (!Number.isFinite(e.timeMs) || e.timeMs < now || e.timeMs > horizon) return;
    const currency = String(e.currency || 'ALL').toUpperCase();
    const title = String(e.title || 'Tin kinh tế').trim();
    const key = Math.round(e.timeMs / 60000) + '|' + currency + '|' + title.toLowerCase();
    if (!unique.has(key)) unique.set(key, { ...e, currency, title });
  });
  const events = [...unique.values()].sort((a,b) => a.timeMs - b.timeMs).slice(0, 30);
  const list = panel.querySelector('.sp-news-list');
  if (!list) return;
  // Tin trong 15 phút tới được đưa lên đầu danh sách và làm nổi bật.
  const imminent = events.filter(e => e.timeMs - now <= 15 * 60000);
  const ordered = [...imminent, ...events.filter(e => !imminent.includes(e))];
  list.innerHTML = ordered.length ? ordered.map(e => {
    const date = new Date(e.timeMs).toLocaleDateString('vi-VN', {
      timeZone:'Asia/Ho_Chi_Minh', day:'2-digit', month:'2-digit', year:'numeric'
    });
    const time = spNewsTime(e.timeMs);
    const impact = String(e.impact || 'Tin kinh tế');
    const isImminent = e.timeMs - now <= 15 * 60000;
    return '<article class="sp-news-item' + (isImminent ? ' sp-news-imminent' : '') + '">'
      + (isImminent ? '<div class="sp-news-alert">SẮP RA TIN</div>' : '')
      + '<div class="sp-news-datetime"><time>' + date + ' · ' + time + ' GMT+7</time>'
      + '<span class="sp-news-currency">' + esc(e.currency) + '</span></div>'
      + '<div class="sp-news-title">' + esc(e.title) + '</div>'
      + '<div class="sp-news-foot"><span>' + esc(impact) + '</span><span>' + esc(spNewsCountdown(e.timeMs, now)) + '</span></div>'
      + '</article>';
  }).join('') : '<div class="sp-news-empty">Chưa có tin sắp công bố trong 7 ngày tới.</div>';
  if (imminent.length && list.parentElement) list.parentElement.scrollTop = 0;
  const meta = panel.querySelector('.sp-news-meta');
  if (meta) meta.textContent = 'LỊCH KINH TẾ · ' + events.length + ' SỰ KIỆN · GMT+7';
}

// Tab "Lệnh": đang có lệnh thì theo dõi lệnh, chưa có thì tóm tắt tín hiệu mới nhất.
function spPx(v, symbol) { return Number(v) > 0 ? fmtPrice(Number(v), symbol) : '—'; }

function spRiskMoney() {
  const r = Number(eaState.settings.risk_money);
  return r > 0 ? r : (Number($('riskMoney')?.value) || 0);
}

function spCandleClock(tf) {
  const sec = SP_TF_SEC[String(tf || '').toUpperCase()] || 900;
  const left = sec - (Math.floor(Date.now() / 1000) + brokerOffsetSec) % sec;
  const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
  return (mm >= 60 ? Math.floor(mm / 60) + 'h' + String(mm % 60).padStart(2, '0') : mm + ':' + ss);
}

function spPositionCard(p, symbol) {
  const dir = String(p.direction || p.type || '').toUpperCase();
  const buy = dir.includes('BUY');
  const entry = Number(p.entry) || 0, sl = Number(p.sl) || 0, tp = Number(p.tp) || 0;
  const profit = Number(p.profit) || 0, price = Number(latestMarketPrice) || 0;
  const risk = spRiskMoney(), lot = Number(p.volume ?? p.lot) || 0;
  const r = risk > 0 ? profit / risk : null;
  const safe = entry > 0 && sl > 0 && (buy ? sl >= entry : sl <= entry);
  let bar = '';
  if (sl > 0 && tp > 0 && tp !== sl && price > 0) {
    // 0% = SL, 100% = TP (đúng cho cả BUY và SELL)
    const at = v => (spClamp((v - sl) / (tp - sl)) * 100).toFixed(1) + '%';
    bar = '<div class="sp-track">' + (entry > 0 ? '<i style="left:' + at(entry) + '"></i>' : '')
      + '<b style="left:' + at(price) + '">🕷</b></div>'
      + '<div class="sp-ends"><span>SL ' + spPx(sl, symbol) + '</span><span>TP ' + spPx(tp, symbol) + '</span></div>';
  } else {
    bar = '<div class="sp-ends"><span>SL ' + spPx(sl, symbol) + '</span><span>TP ' + spPx(tp, symbol) + '</span></div>';
  }
  return '<div class="sp-card"><div class="sp-kv"><b class="' + (buy ? 'up' : 'down') + '">' + (buy ? '▲ BUY' : '▼ SELL') + (lot ? ' ' + lot : '') + '</b>'
    + '<b class="' + (profit < 0 ? 'down' : 'up') + '">' + (profit > 0 ? '+' : '') + profit.toFixed(2) + ' USD'
    + (r == null ? '' : ' · ' + (r > 0 ? '+' : '') + r.toFixed(1) + 'R') + '</b></div>' + bar
    + '<div class="sp-kv"><span>Entry ' + spPx(entry, symbol) + '</span><span class="' + (safe ? 'up' : '') + '">'
    + (sl <= 0 ? 'Chưa đặt SL' : safe ? 'Đã bảo vệ vốn' : 'SL còn rủi ro') + '</span></div></div>';
}

function spSignalCard(s, symbol) {
  const side = spSideOf(s);
  if (!s || !side) return '<div class="sp-card sp-none">Chưa có tín hiệu cho mã này</div>';
  const buy = side === 'BUY', sigSym = String(s.symbol || '').toUpperCase();
  const tf = String(s.timeframe || 'M15').toUpperCase(), sec = SP_TF_SEC[tf] || 900;
  const nowBroker = Math.floor(Date.now() / 1000) + brokerOffsetSec;
  const bars = Math.max(0, Math.floor(nowBroker / sec) - Math.floor(Number(s.signal_time || s.time2) / sec));
  const rt = String(s.signal_type || '').toUpperCase() === 'RT';
  const hid = /^hid/i.test(String(s.divergence || ''));
  const strength = String(s.strength || '').toUpperCase();
  let html = '<div class="sp-card"><div class="sp-kv"><b class="' + (buy ? 'up' : 'down') + '">' + (buy ? '▲ BUY' : '▼ SELL') + ' · ' + (hid ? 'Hidden' : 'Regular') + '</b>'
    + '<b>' + esc(strength || (rt ? 'RT' : 'HIST')) + '</b></div>'
    + '<div class="sp-kv"><span>' + esc(sigSym) + ' ' + esc(tf) + '</span><span>' + (bars === 0 ? 'Đỉnh/đáy ở nến này' : 'Đỉnh/đáy ' + bars + ' nến trước') + '</span></div>';
  // Chỉ gợi ý mức giá cho tín hiệu realtime còn mới, đúng mã đang mở.
  const price = Number(latestMarketPrice) || 0;
  if (sigSym !== symbol) html += '<button type="button" class="sp-open sp-link sp-act" data-k="' + esc(signalKey(s)) + '">Mở ' + esc(sigSym) + ' để xem Entry/SL/TP</button>';
  else if (!rt || bars > 1) html += '<div class="sp-none">Tín hiệu đã cũ, không gợi ý lệnh</div>';
  else if (price > 0) {
    const digits = priceDigits(sigSym);
    const tick = mt5TickSize > 0 ? mt5TickSize : Math.pow(10, -digits);
    const pts = Number(eaState.settings.spread_buffer_points) || 0;
    const sl = computeCandleExtremeSl(s, price, pts > 0 ? pts * tick : defaultGap(price) * 0.25);
    const rr = Number(eaState.settings.reward_risk_ratio) > 0 ? Number(eaState.settings.reward_risk_ratio) : 2;
    const dist = sl > 0 ? Math.abs(price - sl) : 0;
    if (dist > 0 && (buy ? sl < price : sl > price)) {
      const lot = calculateEaLot(sigSym, dist, spRiskMoney());
      html += '<div class="sp-levels"><span>Entry<b>' + spPx(price, sigSym) + '</b></span><span>SL<b class="down">' + spPx(sl, sigSym) + '</b></span>'
        + '<span>TP 1:' + rr + '<b class="up">' + spPx(buy ? price + dist * rr : price - dist * rr, sigSym) + '</b></span>'
        + '<span>Lot<b>' + (lot && lot.ok ? lot.lot.toFixed(lot.lotDigits) : '—') + '</b></span></div>';
    }
  }
  const num = (v, d) => spNum(v) == null ? '—' : spNum(v).toFixed(d);
  return html + '<div class="sp-kv sp-dim"><span>RSI lệch ' + num(s.rsi_diff, 1) + '</span><span>Vol ' + num(s.volume_ratio, 1) + 'x</span><span>' + num(s.distance_bars, 0) + ' nến</span></div></div>';
}

function spRenderInfo(panel, latest) {
  const box = panel.querySelector('.sp-info');
  if (!box) return;
  const symbol = String($('symbol').value || '').toUpperCase();
  const all = Array.isArray(chartOpenPositions) ? chartOpenPositions : [];
  const mine = all.filter(p => String(p.symbol || '').toUpperCase() === symbol);
  const others = all.filter(p => String(p.symbol || '').toUpperCase() !== symbol);
  let html = mine.length ? mine.map(p => spPositionCard(p, symbol)).join('') : spSignalCard(latest, symbol);
  if (others.length) {
    const net = others.reduce((a, p) => a + (Number(p.profit) || 0), 0);
    html += '<div class="sp-foot"><span>' + others.length + ' lệnh ở mã khác</span><span class="' + (net < 0 ? 'down' : 'up') + '">' + (net > 0 ? '+' : '') + net.toFixed(2) + ' USD</span></div>';
  }
  const tf = String($('tf')?.value || 'M15').toUpperCase();
  const ev = spNews && spNews.event;
  html += '<div class="sp-foot"><span>Đóng nến ' + esc(tf) + ': ' + spCandleClock(tf) + '</span><span>'
    + (spNews == null ? 'Tin: —' : spNews.blocked ? '<b class="down">Tin: đang chặn</b>' : ev ? esc(ev.currency) + ' ' + esc(spNewsCountdown(ev.timeMs)) : 'Tin: OK') + '</span></div>';
  if (box._html !== html) { box._html = html; box.innerHTML = html; }
}

function spiderPlusRefresh() {
  const panel = $('spiderScanner');
  if (!panel || panel.hidden) return;
  spiderPlusRender(panel, spLatest, spList);
}

function spiderPlusUpdate(panel, signals) {
  const list = Array.isArray(signals) ? signals.filter(Boolean) : [];
  spCollectToday(list);
  spList = list;
  const ts = s => { const n = Number(s && (s.signal_time ?? s.time2)); return Number.isFinite(n) ? n : 0; };
  const rank = s => (String(s.signal_type || '').toUpperCase() === 'RT' ? 1 : 0);
  const sorter = (a, b) => (rank(b) - rank(a)) || (ts(b) - ts(a));
  const sym = String($('symbol').value || '').toUpperCase();
  const all = [...spPool.values(), ...list].filter(s => spSideOf(s));
  const mine = all.filter(s => String(s.symbol || '').toUpperCase() === sym).sort(sorter);
  const nowSec = Date.now() / 1000;
  // Chỉ RT còn mới của symbol khác mới được quyền đưa panel rời symbol hiện tại.
  const otherRealtime = all.filter(s => {
    if (String(s.symbol || '').toUpperCase() === sym) return false;
    if (String(s.signal_type || '').toUpperCase() !== 'RT') return false;
    const age = nowSec - (Number(s.signal_time || s.time2) - brokerOffsetSec);
    return age >= -60 && age < 300;
  }).sort(sorter);
  // Không fallback sang HIST của symbol khác: nếu không có RT khác mã,
  // panel tiếp tục hiển thị tín hiệu của symbol đang mở.
  spLatest = otherRealtime[0] || mine[0] || null;
  const newestRT = all.filter(s => {
    if (String(s.signal_type || '').toUpperCase() !== 'RT' || !spSideOf(s)) return false;
    const age = nowSec - (Number(s.signal_time || s.time2) - brokerOffsetSec);
    return age >= -60 && age < 300;
  }).sort(sorter)[0];
  if (newestRT) {
    const rtKey = signalKey(newestRT);
    if (rtKey && rtKey !== spRadarLastRTKey) {
      spRadarLastRTKey = rtKey;
      spRadarPulseAt = performance.now();
      panel.classList.remove('sp-rt-pulse');
      void panel.offsetWidth;
      panel.classList.add('sp-rt-pulse');
      setTimeout(() => panel.classList.remove('sp-rt-pulse'), 1250);
    }
  }
  spiderPlusRender(panel, spLatest, list);
}

async function spLoadServerNewsCache() {
  if (!apiAccessGranted) {
    spNewsEvents = [];
    spNewsFeedMeta = null;
    return;
  }
  try {
    // Đọc cache đã đồng bộ trên server; endpoint này không gọi Finance Calendar và không tiêu quota nhà cung cấp.
    const response = await apiFetch(API_BASE + '/api/news/cache', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (!data || !Array.isArray(data.events)) return;
    spNewsEvents = data.events.filter(e => e && String(e.impact || '').toLowerCase() === 'high' && (e.time || e.timestamp));
    spNewsFeedMeta = data.feed || null;
  } catch (e) {
    console.warn('Spider không đọc được lịch tin cache:', e);
  }
}

let spNewsLoaded = false, spNewsBusy = false;
async function spPollNews() {
  if (!apiAccessGranted || spNewsBusy) return;
  spNewsBusy = true;
  try {
    // Tải song song: lịch tin không phải chờ cài đặt EA
    await Promise.all([
      spLoadServerNewsCache().then(() => { spNewsLoaded = true; spRefreshNewsStateFromSettings(); spiderPlusRefresh(); }),
      Promise.resolve().then(() => syncEaSettings()).catch(() => {})
    ]);
    spRefreshNewsStateFromSettings();
    spiderPlusRefresh();
  } finally { spNewsBusy = false; }
}

// Ô giá trị SL/TP được neo vào thang giá bên phải, tại đúng tọa độ mức giá.
function appendSpiderAxisLabel(group, x, y, key, value, scaleWidth, ticket) {
  const ns = 'http://www.w3.org/2000/svg';
  const width = Math.max(30, Math.min(58, scaleWidth - 2));
  const height = 16;
  const box = document.createElementNS(ns, 'g');
  box.setAttribute('class', 'st-axis-label st-' + key);
  box.setAttribute('data-ticket', String(ticket));
  box.setAttribute('data-key', key);
  box.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')');
  const motion = document.createElementNS(ns, 'g');
  motion.setAttribute('class', 'st-axis-hit-motion');
  const rect = document.createElementNS(ns, 'rect');
  rect.setAttribute('x', (-width / 2).toFixed(1));
  rect.setAttribute('y', (-height / 2).toFixed(1));
  rect.setAttribute('width', width.toFixed(1));
  rect.setAttribute('height', height);
  rect.setAttribute('rx', '3');
  motion.appendChild(rect);
  const text = document.createElementNS(ns, 'text');
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('y', '3');
  text.setAttribute('textLength', Math.max(22, width - 5).toFixed(1));
  text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  text.textContent = value;
  motion.appendChild(text);
  box.appendChild(motion);
  group.appendChild(box);
}

// Trạng thái lệnh gọn trong modal; chỉ đọc dữ liệu vị thế đang có, không tác động giao dịch.
// ===== Tơ nhện từ entry tới SL / TP của lệnh đang mở =====
// ===== Hiệu ứng kết thúc lệnh: ăn mồi (TP) / co rúm (SL) =====
const spFinale = { list: [], raf: 0, cv: null };
function spCheckClosed(sym, openSet) {
  const nowT = performance.now();
  for (const [ticket, sn] of spTradeSnap) {
    if (sn.sym !== sym) { spTradeSnap.delete(ticket); continue; }
    if (openSet.has(ticket)) { sn.missAt = 0; continue; }
    if (!sn.missAt) { sn.missAt = nowT; continue; }
    if (nowT - sn.missAt < 900) continue;      // đợi để chắc chắn lệnh đã đóng thật
    spTradeSnap.delete(ticket);
    if (Math.abs(sn.profit) < 0.005) continue;
    spStartFinale(sn);
  }
}
function spStartFinale(sn) {
  const stage = document.querySelector('.chart-stage');
  if (!stage) return;
  if (!spFinale.cv || !spFinale.cv.isConnected) {
    const cv = document.createElement('canvas');
    cv.id = 'spiderFinaleFx';
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:19;pointer-events:none';
    stage.appendChild(cv); spFinale.cv = cv;
  }
  const win = sn.profit > 0;
  const sp = [];
  for (let i = 0; i < (win ? 22 : 12); i++) sp.push({ a: Math.random() * Math.PI * 2, v: 20 + Math.random() * 70, r: 0.8 + Math.random() * 1.8, l: 0.8 + Math.random() * 0.9 });
  spFinale.list.push({ sn, win, t0: performance.now(), sp });
  spSltp.bursts = [];   // lệnh đã đóng: bỏ trạng thái chọn/sóng chạm của tơ cũ
  spSltpClearSelection();
  if (!spFinale.raf) spFinale.raf = requestAnimationFrame(spFinaleTick);
}
function spFinaleTick(now) {
  spFinale.raf = 0;
  const cv = spFinale.cv;
  if (!cv || !cv.isConnected) { spFinale.list = []; return; }
  const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1));
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
  spFinale.list = spFinale.list.filter(f => {
    const T = (now - f.t0) / 1000, sn = f.sn;
    if (f.win) {
      const DUR = 3.6; if (T > DUR) return false;
      const gold = '#fde68a', tx = sn.tx, ty = sn.ty;
      const run = ease(T / 0.9);
      const x = sn.x + (tx - sn.x) * run, y = sn.y + (ty - sn.y) * run;
      const head = Math.atan2(ty - sn.y, tx - sn.x);
      // con mồi phát sáng, bị quấn tơ và nhỏ dần
      const preyR = T < 1.0 ? 7 + Math.sin(T * 14) * 1.2 : Math.max(0, 7 * (1 - ease((T - 1.5) / 0.9)));
      if (preyR > 0.2) {
        const g = ctx.createRadialGradient(tx, ty, 0, tx, ty, preyR * 3);
        g.addColorStop(0, 'rgba(255,240,170,.95)'); g.addColorStop(.35, 'rgba(250,204,21,.5)'); g.addColorStop(1, 'rgba(250,204,21,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(tx, ty, preyR * 3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff7cc'; ctx.beginPath(); ctx.arc(tx, ty, preyR * .55, 0, Math.PI * 2); ctx.fill();
      }
      if (T > 0.8 && T < 2.4) {      // tơ quấn mồi
        const wrap = ease((T - 0.8) / 0.9), fade = 1 - ease((T - 1.8) / 0.6);
        ctx.strokeStyle = 'rgba(255,248,210,' + (0.75 * fade).toFixed(2) + ')'; ctx.lineWidth = 0.8;
        for (let k = 0; k < 5; k++) {
          ctx.beginPath();
          for (let s = 0; s <= 24; s++) { const u = s / 24 * wrap, a = u * Math.PI * 2 * 1.5 + k * 1.26; const rr = 9 - k * 0.5 + Math.sin(u * 9) * 1.2; const px = tx + Math.cos(a) * rr, py = ty + Math.sin(a * 0.9) * rr * 0.7; s ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
          ctx.stroke();
        }
      }
      // nhện nhún nhảy ăn mừng
      const bounce = T > 1.0 ? -Math.abs(Math.sin((T - 1.0) * 7)) * 4 * (1 - ease((T - 1.0) / 2.4)) : 0;
      const alpha = 1 - ease((T - 2.9) / 0.7);
      ctx.globalAlpha = Math.max(0, alpha);
      spDrawMiniSpider(ctx, x, y + bounce, 7.5, gold, T * 22, T < 0.9 ? head : head + Math.sin(T * 5) * 0.3);
      ctx.globalAlpha = 1;
      // tia sáng + xu bay
      f.sp.forEach(p => {
        const tt = T - 1.2; if (tt < 0 || tt > p.l * 1.6) return;
        const px = tx + Math.cos(p.a) * p.v * tt, py = ty + Math.sin(p.a) * p.v * tt + 40 * tt * tt;
        ctx.fillStyle = 'rgba(253,230,138,' + (1 - tt / (p.l * 1.6)).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(px, py, p.r, 0, Math.PI * 2); ctx.fill();
      });
      if (T > 1.1) {
        const tt = T - 1.1;
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - tt / 2.2);
        ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(5,13,24,.9)'; ctx.fillStyle = '#fde68a';
        const txt = (sn.profitText || '') + ' ✦'; ctx.strokeText(txt, tx, ty - 14 - tt * 22); ctx.fillText(txt, tx, ty - 14 - tt * 22); ctx.restore();
      }
    } else {
      const DUR = 3.2; if (T > DUR) return false;
      const red = '#fb7185';
      // giật mình -> co chân -> lật ngửa rơi nhẹ
      const curl = ease(T / 0.7);
      const jitter = T < 0.5 ? (Math.random() - .5) * 3 * (1 - T / 0.5) : 0;
      const fall = T > 0.6 ? ease((T - 0.6) / 1.2) * 16 : 0;
      const roll = T > 0.6 ? ease((T - 0.6) / 1.0) * Math.PI : 0;
      const alpha = 1 - ease((T - 2.4) / 0.8);
      if (T < 1.1) {   // vòng sốc đỏ
        const p = T / 1.1; ctx.strokeStyle = 'rgba(251,113,133,' + ((1 - p) * .75).toFixed(2) + ')'; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(sn.x, sn.y, 6 + p * 34, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.save(); ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(sn.x + jitter, sn.y + fall); ctx.rotate(roll); ctx.translate(-sn.x, -sn.y);
      spDrawMiniSpider(ctx, sn.x, sn.y, 7.5 * (1 - 0.15 * curl), T > 0.6 ? '#94a3b8' : red, T * 30 * (1 - curl), sn.ang, curl);
      ctx.restore();
      // mồ hôi / dấu X mắt
      if (T > 0.1 && T < 1.8) {
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - T / 1.8); ctx.fillStyle = '#7dd3fc';
        ctx.beginPath(); ctx.ellipse(sn.x + 8, sn.y - 9 + T * 6, 1.4, 2.2, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
      f.sp.forEach(p => {
        const tt = T - 0.1; if (tt < 0 || tt > p.l) return;
        ctx.fillStyle = 'rgba(148,163,184,' + (0.7 * (1 - tt / p.l)).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(sn.x + Math.cos(p.a) * p.v * 0.5 * tt, sn.y + 10 + Math.sin(p.a) * p.v * 0.25 * tt, p.r, 0, Math.PI * 2); ctx.fill();
      });
      if (T > 0.3) {
        const tt = T - 0.3;
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - tt / 2.4);
        ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(5,13,24,.9)'; ctx.fillStyle = '#fda4af';
        const txt = (sn.profitText || '') + ' 💧'; ctx.strokeText(txt, sn.x, sn.y - 16 - tt * 10); ctx.fillText(txt, sn.x, sn.y - 16 - tt * 10); ctx.restore();
      }
    }
    return true;
  });
  if (spFinale.list.length) spFinale.raf = requestAnimationFrame(spFinaleTick);
  else { cv.remove(); spFinale.cv = null; }
}
// ===== Chống giật khi kéo SL/TP / chart =====
// Đang kéo: bỏ hiệu ứng trang trí (sương, tia sáng, giọt rơi), radar vẽ thưa hơn.
// Chạy dạng ứng dụng trên màn hình chính (Add to Home Screen): dùng chế độ nhẹ cho các hiệu ứng trang trí.
function spIsStandalone() {
  try { return !!navigator.standalone || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (_) { return false; }
}
function spLiteFx() {
  try { return !!(activeRealDragItem || activeFormDragKey || isChartPointerDown); } catch (_) { return false; }
}
// syncChartPriceOverlays gọi spDrawTradeSilk cho từng sự kiện kéo VÀ từng frame; mỗi lần dựng lại toàn bộ SVG
// + đọc layout. Gộp lại: tối đa ~1 lần/12ms, lần bị bỏ qua được vẽ bù ngay sau đó nên tơ không bị trễ.
let spSilkAt = 0, spSilkTimer = 0;
function spDrawTradeSilkThrottled() {
  const now = performance.now();
  if (now - spSilkAt < 12) {
    if (!spSilkTimer) spSilkTimer = setTimeout(() => { spSilkTimer = 0; spSilkAt = performance.now(); spDrawTradeSilk(); }, 14);
    return;
  }
  spSilkAt = now;
  spDrawTradeSilk();
}
// Mất pointerup (thả chuột ngoài cửa sổ, popup chen ngang...) làm trạng thái kéo bị kẹt đến khi reload:
// thấy chuột không còn nhấn mà vẫn đang "kéo" thì dọn ngay, không gửi thay đổi SL/TP nào.
document.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
  if (activeRealDragItem) {
    activeRealDragItem = null;
    try { clearSpiderTradePreview(); renderRealLines(); } catch (_) {}
  }
  if (activeFormDragKey) {
    const line = dragLevels[activeFormDragKey];
    if (line) { line.dataset.drag = '0'; line.dataset.dragMoved = '0'; }
    activeFormDragKey = null;
    try { setLevelLines(); } catch (_) {}
  }
}, true);
// ===== Tự bỏ chọn tơ SL/TP sau 30s nếu không kéo đường đã chọn =====
const SP_SLTP_SELECT_TIMEOUT = 30000;
let spSltpSelectTimer = 0;
let spSltpSelectActiveAt = 0;
let spSltpDragStarted = false;
function spSltpClearSelection() {
  clearTimeout(spSltpSelectTimer);
  spSltpSelectTimer = 0;
  const svg = $('spiderTradeFx');
  if (!svg) return;
  svg.dataset.selectedTicket = '';
  svg.dataset.selectedKey = '';
  svg.querySelectorAll('.st-hit.st-selected').forEach(node => node.classList.remove('st-selected'));
}
// Gọi khi vừa chọn / vừa kéo xong: tính lại 30s từ lúc này (không còn chọn thì chỉ hủy hẹn giờ).
function spSltpSelectTouch() {
  clearTimeout(spSltpSelectTimer);
  spSltpSelectTimer = 0;
  spSltpSelectActiveAt = performance.now();
  const svg = $('spiderTradeFx');
  if (!svg || !svg.dataset.selectedTicket) return;
  spSltpSelectTimer = setTimeout(spSltpSelectCheck, SP_SLTP_SELECT_TIMEOUT);
}
function spSltpSelectCheck() {
  spSltpSelectTimer = 0;
  const svg = $('spiderTradeFx');
  if (!svg || !svg.dataset.selectedTicket) return;
  // Đang kéo đường đã chọn thì coi là có tương tác, hoãn lại
  if (activeRealDragItem) {
    spSltpSelectActiveAt = performance.now();
    spSltpSelectTimer = setTimeout(spSltpSelectCheck, 1000);
    return;
  }
  const left = SP_SLTP_SELECT_TIMEOUT - (performance.now() - spSltpSelectActiveAt);
  if (left > 50) { spSltpSelectTimer = setTimeout(spSltpSelectCheck, left); return; }
  spSltpClearSelection();
}
// Thả tay sau khi kéo: bắt đầu đếm lại 30s
['pointerup', 'pointercancel'].forEach(type => window.addEventListener(type, () => {
  if (!spSltpDragStarted) return;
  spSltpDragStarted = false;
  spSltpSelectTouch();
}, true));
function spSag(x0, x1) { return Math.max(10, Math.min(34, Math.abs(x1 - x0) * 0.1)); }
function spDrawTradeSilk() {
  const stage = document.querySelector('.chart-stage');
  const panel = $('spiderScanner');
  const old = $('spiderTradeFx');
  const sym = String($('symbol').value || '').toUpperCase();
  const pos = (Array.isArray(chartOpenPositions) ? chartOpenPositions : [])
    .filter(p => String(p.symbol || '').toUpperCase() === sym && Number(p.entry) > 0 && (Number(p.sl) > 0 || Number(p.tp) > 0));
  spCheckClosed(sym, new Set(pos.map(p => String(p.ticket ?? p.id ?? ''))));
  if (!stage || !panel || panel.hidden || !pos.length) {
    if (old) old.remove();
    spGeo = [];
    spiderTradeSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
    spCrawlStop();
    return;
  }
  let svg = old;
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'spiderTradeFx'; svg.setAttribute('aria-hidden', 'true');
    stage.appendChild(svg);
    // Bắt pointerdown ở capture phase để chart không nhận thao tác trên tơ nhện và bật crosshair.
    svg.addEventListener('pointerdown', event => {
      const hit = event.target.closest && event.target.closest('.st-hit');
      if (hit) {
        event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
        const hitTicket = hit.dataset.ticket || '';
        const hitKey = hit.dataset.key || '';
        const sameSelection = svg.dataset.selectedTicket === hitTicket && svg.dataset.selectedKey === hitKey;
        svg.querySelectorAll('.st-hit').forEach(node => node.classList.remove('st-selected'));
        if (sameSelection) {
          svg.dataset.selectedTicket = '';
          svg.dataset.selectedKey = '';
        } else {
          hit.classList.add('st-selected');
          svg.dataset.selectedTicket = hitTicket;
          svg.dataset.selectedKey = hitKey;
        }
        spSltpSelectTouch();   // chọn mới → đếm 30s; bỏ chọn → hủy hẹn giờ
        return;
      }
      const spider = event.target.closest && event.target.closest('.st-spider');
      if (!spider || activeRealDragItem) return;
      // Chặn pointerdown lan xuống chart để chạm nhện không bật crosshair;
      // không chặn click, nên hộp chi tiết lệnh hiện tại vẫn mở bình thường.
      event.stopPropagation();
      const ticketId = spider.dataset.ticket || '';
      const symNow = String($('symbol').value || '').toUpperCase();
      const p = (Array.isArray(chartOpenPositions) ? chartOpenPositions : []).find(item => String(item.symbol || '').toUpperCase() === symNow && String(item.ticket ?? item.id ?? '') === ticketId);
      if (!p) return;
      // Chạm Entry: bật/tắt đường Entry; giữ event để cơ chế chi tiết lệnh hiện tại tiếp tục xử lý.
      if (svg.dataset.selectedTicket !== ticketId || !['sl', 'tp'].includes(svg.dataset.selectedKey) || realSltpLocked) {
        svg.dataset.entryGuideTicket = svg.dataset.entryGuideTicket === ticketId ? '' : ticketId;
        return;
      }
      // Chỉ kéo khi người dùng đã chọn rõ đường tơ SL/TP của đúng lệnh.
      const key = svg.dataset.selectedKey;
      const price = Number(p[key]);
      if (!(price > 0)) return;
      const payload = { kind: 'position', data: p };
      let line = realLineEls.find(item => item.key === key && item.el.dataset.ticket === ticketId)?.el;
      if (!line) {
        line = document.createElement('div');
        line.className = 'real-line pos-' + key;
        line.innerHTML = '<span class="rl-tag"></span><span class="rl-price"></span>';
      }
      event.preventDefault(); event.stopPropagation();
      activeRealDragItem = {
        el: line, captureEl: spider, payload, key, ticketId,
        startPrice: price, currentPrice: price,
        startX: event.clientX, startY: event.clientY, moved: false,
      };
      try { spider.setPointerCapture(event.pointerId); } catch (_) {}
      spSltpDragStarted = true;
      spSltpSelectTouch();   // bắt đầu kéo đường đã chọn = có tương tác
    }, true);
  }
  if (activeRealDragItem && activeRealDragItem.captureEl && activeRealDragItem.captureEl.isConnected) return;
  const stageRect = stage.getBoundingClientRect(), host = $('priceChart').getBoundingClientRect();
  if (host.width < 120 || host.height < 60) return;   // bố cục chưa sẵn sàng khi vừa mở lại
  const ox = host.left - stageRect.left, oy = host.top - stageRect.top;
  const psw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ps-w')) || 60;
  const xr = ox + host.width - psw - 10;
  const px = Number(latestMarketPrice) > 0 ? Number(latestMarketPrice) : null;
  let html = '';
  const geo = [];
  pos.forEach(p => {
    const ticket = String(p.ticket ?? p.id ?? '');
    const entry = Number(p.entry), yE = candleSeries.priceToCoordinate(entry);
    if (!Number.isFinite(yE)) return;
    let xE = priceChart.timeScale().timeToCoordinate(Number(p.opened_at));
    xE = Number.isFinite(xE) ? ox + Math.min(Math.max(xE, 112), host.width - psw - 60) : ox + 112;
    const y0 = oy + yE;
    [['SL', 'sl', Number(p.sl)], ['TP', 'tp', Number(p.tp)]].forEach(([name, key, lvl]) => {
      if (!(lvl > 0)) return;
      const yl = candleSeries.priceToCoordinate(lvl);
      if (!Number.isFinite(yl)) return;
      const y1 = oy + yl, mx = (xE + xr) / 2, my = (y0 + y1) / 2 + spSag(xE, xr);
      const dist = Math.abs(entry - lvl);
      const near = px != null && dist > 0 && Math.abs(px - lvl) / dist < 0.2;
      const d = 'M' + xE.toFixed(1) + ' ' + y0.toFixed(1) + ' Q' + mx.toFixed(1) + ' ' + my.toFixed(1) + ' ' + xr.toFixed(1) + ' ' + y1.toFixed(1);
      const money = levelMoney({ kind: 'position', data: p }, lvl);
      const moneyText = money === null ? '' : (money > 0.004 ? '+' : money < -0.004 ? '−' : '') + Math.abs(money).toFixed(2);
      const profit = Number(p.profit);
      const profitText = Number.isFinite(profit) ? (profit > 0.004 ? '+' : profit < -0.004 ? '−' : '') + Math.abs(profit).toFixed(2) : '';
      geo.push({ ticket, key, xE, y0, mx, my, xr, y1, entry, lvl, moneyText, profitText });
      const axisText = name + (moneyText ? ' ' + moneyText : '');
      html += '<path class="st-line' + (near ? ' st-near' : '') + '" data-ticket="' + ticket + '" data-key="' + key + '" d="' + d + '"/>'
        + '<path class="st-hit' + (svg.dataset.selectedTicket === ticket && svg.dataset.selectedKey === key ? ' st-selected' : '') + '" data-ticket="' + ticket + '" data-key="' + key + '" d="' + d + '"/>'
        + '<g class="st-axis-label st-' + key + '" data-ticket="' + ticket + '" data-key="' + key + '" transform="translate(' + (ox + host.width - psw / 2).toFixed(1) + ' ' + y1.toFixed(1) + ')"><g class="st-axis-hit-motion"><rect x="' + (-Math.max(30, Math.min(58, psw - 2)) / 2).toFixed(1) + '" y="-8" width="' + Math.max(30, Math.min(58, psw - 2)).toFixed(1) + '" height="16" rx="3"/><text text-anchor="middle" y="3">' + axisText + '</text></g></g>';
    });
    let es = spEntry.get(ticket);
    if (!es) { es = { dx: 0, tx: 0, fx: -1, fxT: -1, face: -1, faceAt: performance.now(), state: 'pause', until: performance.now() + 800, phase: 0, look: 0, seed: Math.random() * 50 }; spEntry.set(ticket, es); }
    if (es.face !== -1 && es.face !== 1) es.face = (es.fxT || es.fx || -1) < 0 ? -1 : 1;
    if (!Number.isFinite(es.faceAt)) es.faceAt = performance.now();
    // Entry spider chỉ tuần tra trong 2/3 chiều rộng chart tính từ cạnh phải.
    // Áp dụng theo kích thước thực tế nên vẫn đúng khi điện thoại xoay ngang.
    const leftPatrolX = Math.max(ox + 25, xr - (xr - ox) * (2 / 3));
    es.min = leftPatrolX - xE;
    es.max = (xr - 34) - xE;
    if (es.max < es.min) es.max = es.min;
    if (es.edgeDir == null) es.edgeDir = -1;
    // Giữ nguyên vị trí nhện trên màn hình khi xoay/đổi kích thước. Lệch trái khỏi vùng
    // tuần tra thì KHÔNG nhảy vị trí, nhện sẽ tự bò về. Bên phải chỉ chặn để không mất khỏi màn.
    // Chỉ giữ vị trí màn hình lúc đổi bề rộng (chờ thêm 800ms cho chart co giãn xong).
    // Kéo chart bình thường thì dx giữ nguyên nên nhện trôi theo chart.
    if (es.hostW != null && Math.abs(es.hostW - host.width) > 1) es.holdUntil = performance.now() + 800;
    es.hostW = host.width;
    if (es.x != null && performance.now() < es.holdUntil) es.dx = es.x - xE;
    es.dx = Math.min(es.max, Math.max(ox + 25 - xE, es.dx));
    html += '<line x1="' + (xE + es.min).toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + (xE + es.max).toFixed(1) + '" y2="' + y0.toFixed(1) + '" stroke="rgba(147,197,253,.28)" stroke-width="1" stroke-dasharray="1.5 4" stroke-linecap="round" pointer-events="none"/>'
      + (svg.dataset.entryGuideTicket === ticket ? '<line class="st-entry-guide" x1="' + ox.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + (xr - 2).toFixed(1) + '" y2="' + y0.toFixed(1) + '" stroke="#93c5fd" stroke-width="1.35" stroke-dasharray="6 4" opacity=".95" pointer-events="none"/>' : '');
    const lotV = Number(p.volume ?? p.lots ?? p.lot);
    const isBuyP = /BUY|^0$/i.test(String(p.direction ?? p.type ?? p.side ?? ''));
    const lotTag = Number.isFinite(lotV) && lotV > 0
      ? '<text class="st-lot" y="-17" text-anchor="middle" pointer-events="none" style="font:800 10px system-ui,sans-serif;paint-order:stroke;stroke:rgba(5,13,24,.95);stroke-width:3px;fill:' + (isBuyP ? '#86efac' : '#fda4af') + '">' + (isBuyP ? '▲ ' : '▼ ') + lotV.toFixed(2) + '</text>' : '';
    const profitV = Number(p.profit);
    const profitTag = Number.isFinite(profitV)
      ? '<text class="st-profit" y="-30" text-anchor="middle" pointer-events="none" style="font:900 10px system-ui,sans-serif;paint-order:stroke;stroke:rgba(5,13,24,.96);stroke-width:3.5px;fill:' + (profitV > 0.004 ? '#86efac' : profitV < -0.004 ? '#fda4af' : '#e2e8f0') + '">' + (profitV > 0.004 ? '+' : profitV < -0.004 ? '−' : '') + Math.abs(profitV).toFixed(2) + '</text>' : '';
    html += '<g class="st-spider" data-ticket="' + ticket + '" data-ex="' + xE.toFixed(1) + '" data-ey="' + y0.toFixed(1) + '" transform="translate(' + (xE + es.dx).toFixed(1) + ' ' + y0.toFixed(1) + ')"><circle class="st-grab" r="22"/><circle class="st-halo" r="11"/><circle class="st-edge-alert" r="18" fill="none" stroke="#fbbf24" stroke-width="2" opacity="0" pointer-events="none"/><g class="st-drag-orb" pointer-events="none"><circle class="st-drag-orb-core" r="4.2"/><circle class="st-drag-orb-ring" r="9"/><path class="st-drag-orb-tail" d="M-13 0 Q0 -5 13 0"/></g>' + profitTag + lotTag + '</g>';
  });
  svg.innerHTML = html;
  spGeo = geo;
  // Neo đầu tơ ngay tại vị trí nhện đang đứng, không vẽ lại từ điểm vào lệnh ban đầu
  // (nếu không, mỗi lần vẽ lại tơ sẽ loé ở điểm cũ rồi mới nhảy về nhện).
  geo.forEach(g => {
    const es = spEntry.get(g.ticket);
    if (!es) return;
    g.xE += es.dx;
    g.mx = (g.xE + g.xr) / 2;
    g.my = (g.y0 + g.y1) / 2 + spSag(g.xE, g.xr);
    const d = 'M' + g.xE.toFixed(1) + ' ' + g.y0.toFixed(1) + ' Q' + g.mx.toFixed(1) + ' ' + g.my.toFixed(1) + ' ' + g.xr.toFixed(1) + ' ' + g.y1.toFixed(1);
    svg.querySelectorAll('.st-line[data-ticket="' + g.ticket + '"][data-key="' + g.key + '"], .st-hit[data-ticket="' + g.ticket + '"][data-key="' + g.key + '"]')
      .forEach(path => path.setAttribute('d', d));
  });
  spCrawlStart();
}
// ===== Nhện bò sống động trên tơ SL/TP =====
let spGeo = [];
const spCrawl = { svg: null, map: new Map(), raf: 0, last: 0 };
let spCrawlHiddenAt = 0;
// Tạm dừng chuyển động nhện khi người dùng kéo thang giá bên phải.
// Không tích lũy dt trong lúc kéo để nhện không chạy bù khi thả tay.
let spPriceScaleDrag = null;
let spChartDragPointerId = null;
let spChartDragPending = null;
let spDragAnimationStyleReady = false;
function spEnsureDragAnimationStyle() {
  if (spDragAnimationStyleReady) return;
  const style = document.createElement('style');
  style.id = 'sp-entry-drag-animation-style';
  style.textContent = `
    #spiderTradeFx .st-spider .st-drag-orb { opacity:0; transform-origin:0 0; }
    #spiderTradeFx .st-spider .st-drag-orb-core { fill:#bfdbfe; stroke:#eff6ff; stroke-width:1.2; filter:drop-shadow(0 0 5px rgba(96,165,250,.95)); }
    #spiderTradeFx .st-spider .st-drag-orb-ring { fill:none; stroke:#93c5fd; stroke-width:1.5; stroke-dasharray:7 4; transform-origin:0 0; }
    #spiderTradeFx .st-spider .st-drag-orb-tail { fill:none; stroke:#60a5fa; stroke-width:1.4; stroke-linecap:round; stroke-dasharray:3 3; }
    #spiderTradeFx .st-spider.st-drag-animation .st-drag-orb { opacity:1; animation:stDragOrbFloat .72s ease-in-out infinite alternate; }
    #spiderTradeFx .st-spider.st-drag-animation .st-drag-orb-ring { animation:stDragOrbSpin 1.15s linear infinite; }
    #spiderTradeFx .st-spider.st-drag-animation .st-halo { opacity:.95; animation:stDragOrbPulse .8s ease-in-out infinite alternate; }
    @keyframes stDragOrbFloat { from { transform:translateY(-1px) scale(.92); } to { transform:translateY(1px) scale(1.12); } }
    @keyframes stDragOrbSpin { to { transform:rotate(360deg); } }
    @keyframes stDragOrbPulse { from { r:9; opacity:.35; } to { r:14; opacity:.9; } }
  `;
  document.head.appendChild(style);
  spDragAnimationStyleReady = true;
}
function spSetEntryDragAnimation(active) {
  const svg = document.getElementById('spiderTradeFx');
  if (!svg) return;
  svg.querySelectorAll('.st-spider').forEach(node => node.classList.toggle('st-drag-animation', !!active));
}
function spIsChartPointer(event) {
  const target = event.target;
  return !!(target && target.closest && target.closest('#priceChart, #rsiChart'));
}
document.addEventListener('pointerdown', event => {
  if (spChartDragPending || !spIsChartPointer(event)) return;
  spChartDragPending = { id:event.pointerId, x:event.clientX, y:event.clientY };
}, true);
document.addEventListener('pointermove', event => {
  const p = spChartDragPending;
  if (!p || event.pointerId !== p.id || spChartDragPointerId != null) return;
  const dx = event.clientX - p.x, dy = event.clientY - p.y;
  if (dx * dx + dy * dy < 16) return;
  spChartDragPointerId = p.id;
  spEnsureDragAnimationStyle();
  spSetEntryDragAnimation(true);
}, true);
function spEndChartDragAnimation(event) {
  if (!spChartDragPending || (event && event.pointerId != null && event.pointerId !== spChartDragPending.id)) return;
  spChartDragPending = null;
  spChartDragPointerId = null;
  spSetEntryDragAnimation(false);
}
window.addEventListener('pointerup', spEndChartDragAnimation, true);
window.addEventListener('pointercancel', spEndChartDragAnimation, true);
function spIsPriceScalePointer(event) {
  const host = $('priceChart');
  if (!host || !event.target || !event.target.closest || !event.target.closest('.tv-lightweight-charts')) return false;
  const rect = host.getBoundingClientRect();
  const x = event.clientX - rect.left;
  let axisWidth = 60;
  try { axisWidth = Math.max(30, Number(priceChart.priceScale('right').width()) || axisWidth); } catch (_) {}
  return x >= rect.width - axisWidth - 8 && x <= rect.width + 2
    && event.clientY >= rect.top && event.clientY <= rect.bottom;
}
document.addEventListener('pointerdown', event => {
  if (spPriceScaleDrag || !spIsPriceScalePointer(event)) return;
  spPriceScaleDrag = { id: event.pointerId, startedAt: performance.now() };
  spCrawl.last = performance.now();
}, true);
function spEndPriceScaleDrag(event) {
  if (!spPriceScaleDrag || (event && event.pointerId != null && event.pointerId !== spPriceScaleDrag.id)) return;
  const now = performance.now();
  const pausedFor = Math.max(0, now - spPriceScaleDrag.startedAt);
  // Giữ nguyên thời gian nghỉ/đổi hướng của nhện trong suốt thao tác kéo.
  spEntry.forEach(es => {
    if (Number.isFinite(es.until)) es.until += pausedFor;
    if (Number.isFinite(es.edgeAlertUntil) && es.edgeAlertUntil > 0) es.edgeAlertUntil += pausedFor;
  });
  spPriceScaleDrag = null;
  spCrawl.last = now;
}
window.addEventListener('pointerup', spEndPriceScaleDrag, true);
window.addEventListener('pointercancel', spEndPriceScaleDrag, true);
// Bù đồng hồ trạng thái, không bù chuyển động: nhện tiếp tục đúng trạng thái trước khi trang bị ẩn.
document.addEventListener('visibilitychange', () => {
  const now = performance.now();
  if (document.hidden) {
    if (!spCrawlHiddenAt) spCrawlHiddenAt = now;
    return;
  }
  if (spCrawlHiddenAt) {
    const pausedFor = Math.max(0, now - spCrawlHiddenAt);
    spEntry.forEach(es => {
      if (Number.isFinite(es.until)) es.until += pausedFor;
      if (Number.isFinite(es.edgeAlertUntil) && es.edgeAlertUntil > 0) es.edgeAlertUntil += pausedFor;
    });
    spCrawlHiddenAt = 0;
  }
  // Bỏ khoảng thời gian tab nền khỏi bước mô phỏng kế tiếp.
  spCrawl.last = now;
});
const spBez = (g, t) => { const u = 1 - t, mx = g.vmx ?? g.mx, my = g.vmy ?? g.my; return { x: u * u * g.xE + 2 * u * t * mx + t * t * g.xr, y: u * u * g.y0 + 2 * u * t * my + t * t * g.y1 }; };
const spBezAng = (g, t) => { const mx = g.vmx ?? g.mx, my = g.vmy ?? g.my; return Math.atan2(2 * (1 - t) * (my - g.y0) + 2 * t * (g.y1 - my), 2 * (1 - t) * (mx - g.xE) + 2 * t * (g.xr - mx)); };
const spVib = { px: 0, e: 0 };   // năng lượng rung theo tốc độ giá
const spTradeSnap = new Map();
const spEntry = new Map();       // trạng thái tuần tra của nhện entry theo ticket   // ảnh chụp nhện từng lệnh để diễn hoạt khi lệnh đóng

function spCrawlStop() {
  if (spCrawl.raf) cancelAnimationFrame(spCrawl.raf);
  spCrawl.raf = 0;
  if (spCrawl.svg) { spCrawl.svg.remove(); spCrawl.svg = null; }
  document.getElementById('spiderEntryCanvas')?.remove();
  spCrawl.map.clear();
}
function spCrawlStart() {
  if (spCrawl.raf || !spGeo.length) return;
  // Vẫn hiển thị nhện SL/TP; giảm chuyển động bằng tốc độ tick thay vì ẩn hẳn.
  spCrawl.last = performance.now();
  spCrawl.raf = requestAnimationFrame(spCrawlTick);
}
function spCrawlMake(svg, ticket) {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const trail = mk('path', { class: 'cw-trail' });
  const silk = mk('path', { class: 'cw-shot' });
  const silkAnchor = mk('path', { class: 'cw-anchor' });
  const silkGrip = mk('circle', { class: 'cw-grip', r: '1.8' });
  const g = mk('g', {});
  const legs = [];
  for (let i = 0; i < 8; i++) { const l = mk('path', { class: 'cw-leg' }); g.appendChild(l); legs.push(l); }
  const glow = mk('circle', { cx: 0, cy: 0, r: 9, class: 'cw-glow' });
  g.insertBefore(glow, g.firstChild);
  const tibs = [];
  for (let i = 0; i < 8; i++) { const l = mk('path', { class: 'cw-tib' }); g.appendChild(l); tibs.push(l); }
  const abd = mk('ellipse', { cx: -2.1, cy: 0, rx: 3.5, ry: 2.7, class: 'cw-abd' });
  const mark = mk('path', { class: 'cw-mark', d: 'M-4.2 -1.1 L-2.1 0 L-4.2 1.1 L-0.2 0 Z' });
  const sheen = mk('ellipse', { cx: -3.0, cy: -1.1, rx: 1.5, ry: 0.7, class: 'cw-sheen', transform: 'rotate(-18 -3 -1.1)' });
  const head = mk('circle', { cx: 2.7, cy: 0, r: 2.1, class: 'cw-head' });
  const e1 = mk('ellipse', { cx: 3.7, cy: -1.0, rx: 0.8, ry: 0.8, fill: '#fff', class: 'cw-eye' });
  const e2 = mk('ellipse', { cx: 3.7, cy: 1.0, rx: 0.8, ry: 0.8, fill: '#fff', class: 'cw-eye' });
  const p1 = mk('circle', { cx: 3.95, cy: -1.0, r: 0.38, fill: '#06121f' });
  const p2 = mk('circle', { cx: 3.95, cy: 1.0, r: 0.38, fill: '#06121f' });
  const fang = mk('path', { class: 'cw-fang', d: 'M4.7 -.5 L5.6 -.3 M4.7 .5 L5.6 .3' });
  const hint = mk('text', { class: 'cw-hint', 'text-anchor': 'middle', y: -9 });
  spEnsureSpiderAssets();
  const sh1 = mk('ellipse', { cx: -2.1, cy: 0, rx: 3.5, ry: 2.7, class: 'sp-sh' });
  const sh2 = mk('circle', { cx: 2.7, cy: 0, r: 2.1, class: 'sp-sh' });
  [abd, sh1, mark, sheen, head, sh2, e1, e2, p1, p2, fang].forEach(n => g.appendChild(n));
  // Bỏ nhện SL/TP riêng: chỉ giữ các lớp tơ do nhện Entry phóng ra.
  // Các phần tử hình nhện/trail không được gắn vào SVG nên không còn render.
  svg.appendChild(silk); svg.appendChild(silkAnchor); svg.appendChild(silkGrip);
  return { trail, silk, silkAnchor, silkGrip, g, legs, tibs, glow, abd, head, e1, e2, p1, p2, hint, t: 0.05, key: '', ang: 0, dir: 1, phase: Math.random() * 6, seed: Math.random() * 100, blink: 0, nextBlink: 1500 + Math.random() * 3000, silkWait: 5.2 + Math.random() * 2.5, silkAge: -1, linkX: null, linkY: null, linkSX: null, linkSY: null, pathSprings: new Map() };
}
function spCrawlTick(now) {
  spCrawl.raf = 0;
  const stage = document.querySelector('.chart-stage');
  const panel = $('spiderScanner');
  if (!stage || !panel || panel.hidden || !spGeo.length) { spCrawlStop(); return; }
  spCrawl.raf = requestAnimationFrame(spCrawlTick);
  if (document.hidden) return;
  // Không dừng RAF Entry khi kéo thang giá: nhện Entry vẫn đi/vẫy chân bình thường.
  // dt vẫn tính theo từng frame nên không tích lũy thời gian để chạy bù sau khi thả tay.
  if (now - spCrawl.last < 33) return;
  const dt = Math.min(0.1, (now - spCrawl.last) / 1000);
  spCrawl.last = now;
  let svg = spCrawl.svg;
  if (!svg || !svg.isConnected) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'spiderCrawlFx'; svg.setAttribute('aria-hidden', 'true');
    stage.appendChild(svg); spCrawl.svg = svg; spCrawl.map.clear();
  }
  svg.style.display = activeRealDragItem ? 'none' : '';
  if (activeRealDragItem) return;
  const px = Number(latestMarketPrice) > 0 ? Number(latestMarketPrice) : null;
  // Tơ SL/TP đứng yên, không rung theo biến động giá.
  spGeo.forEach(g => { g.vmx = g.mx; g.vmy = g.my; });
  const byTicket = new Map();
  spGeo.forEach(g => { if (!byTicket.has(g.ticket)) byTicket.set(g.ticket, []); byTicket.get(g.ticket).push(g); });
  if (!byTicket.size) spiderTradeSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
  // ===== Nhện entry: tuần tra ngang đường Entry, nghỉ, nhìn giá, vẫy chân =====
  const entryDrawItems = [];
  for (const ticket of byTicket.keys()) {
    const es = spEntry.get(ticket);
    const node = es && document.querySelector('#spiderTradeFx .st-spider[data-ticket="' + ticket + '"]');
    if (!node || node.classList.contains('st-drag-source')) continue;
    if (!node) continue;
    // Khi người dùng kéo chart/thang giá, đổi nhện thành lõi năng lượng chuyển động;
    // khi thả tay, bỏ class để hiện lại đúng hình nhện và animation chân.
    node.classList.toggle('st-drag-animation', spChartDragPointerId != null);
    const ex = parseFloat(node.dataset.ex), ey = parseFloat(node.dataset.ey);
    const g0 = byTicket.get(ticket)[0];
    const nowT = performance.now();
    let spd = 0;
    // phản ứng theo giá: lỗ -> lo lắng đi nhanh, lời -> thong thả
    let mood = 0;
    if (px != null && g0 && g0.lvl !== g0.entry) {
      const slG = byTicket.get(ticket).find(x => x.key === 'sl'), tpG = byTicket.get(ticket).find(x => x.key === 'tp');
      const towardTp = tpG ? (px - tpG.entry) / (tpG.lvl - tpG.entry) : null;
      const towardSl = slG ? (px - slG.entry) / (slG.lvl - slG.entry) : null;
      mood = towardTp != null && towardTp > 0.05 ? Math.min(1, towardTp) : towardSl != null && towardSl > 0.05 ? -Math.min(1, towardSl) : 0;
    }
    // Đang ở ngoài vùng (vừa xoay màn): quay đầu bò về ngay
    const outside = es.dx < es.min - 1;
    if (outside) { es.state = 'walk'; es.edgeDir = 1; es.tx = es.max; }
    else if (es.state === 'walk') es.tx = Math.min(es.max, Math.max(es.min, es.tx));
    if (es.state === 'walk') {
      // Giữ hướng gần nhất khi sát đích; không để Math.sign(0) tự lật nhện sang phải một frame.
      const targetDelta = es.tx - es.dx;
      const dir = Math.abs(targetDelta) > 1.5
        ? Math.sign(targetDelta)
        : (es.fxT || es.edgeDir || 1);
      spd = (16 + 14 * Math.max(0, -mood)) * (mood > 0.3 ? 0.7 : 1);
      if (outside) spd = Math.max(spd, 70);   // bò nhanh hơn cho tới khi vào lại vùng
      const prevDx = es.dx;
      es.dx += dir * Math.min(Math.abs(es.tx - es.dx), spd * dt);
      // Hướng mặt lấy từ chuyển động thực tế, không lấy từ target/animation.
      // Khi đang bò, chỉ đổi mặt nếu vị trí thực sự đổi chiều.
      const actualDx = es.dx - prevDx;
      if (Math.abs(actualDx) > 0.05) es.fxT = Math.sign(actualDx);
      if (Math.abs(es.tx - es.dx) < 0.6) {
        es.dx = es.tx;
        const reachedEdge = Math.abs(es.dx - es.min) < 1.2 || Math.abs(es.dx - es.max) < 1.2;
        if (reachedEdge) {
          es.edgeAlertUntil = nowT + 720;
          es.edgeDir = es.dx <= es.min + 1 ? 1 : -1;
        }
        es.state = 'pause'; es.until = nowT + (reachedEdge ? 720 : 1200 + Math.random() * 1800); es.act = reachedEdge ? 'look' : (Math.random() < 0.45 ? 'wave' : 'look');
      }
    } else if (nowT >= es.until) {
      es.state = 'walk';
      es.tx = es.edgeDir < 0 ? es.min : es.max;
    }
    es.x = ex + es.dx;
    // Hướng Entry dùng cùng quy tắc heading + giữ hướng 450ms như nhện Volume–RSI.
    // Không nội suy scaleX qua 0; với skin nhìn ngang chỉ lật rời rạc ở nhóm .sp-upright.
    es.fx = (es.fxT || es.edgeDir || 1) < 0 ? -1 : 1;
    const faceWant = es.fx;
    if (faceWant !== es.face && nowT - es.faceAt > 450) { es.face = faceWant; es.faceAt = nowT; }
    es.phase += dt * (spd > 0 ? 10 + spd * 0.25 : 1.6);
    const moving = spd > 0;
    // nhìn về phía giá hiện tại (lên/xuống)
    let lookAng = 0;
    if (!moving && px != null && g0) {
      const ppp = Math.abs(g0.lvl - g0.entry) > 0 ? Math.abs(g0.y1 - g0.y0) / Math.abs(g0.lvl - g0.entry) : 0;
      const dyPix = -(px - g0.entry) * ppp;
      lookAng = Math.max(-0.5, Math.min(0.5, dyPix / 80)) * Math.sin(Math.min(1, (nowT - (es.until - 1500)) / 400) * Math.PI / 2);
    }
    const breathe = 1 + 0.04 * Math.sin(nowT / 450 + es.seed);
    const rest = !moving && es.act === 'wave' ? Math.sin(nowT / 140) * 0.35 : 0;
    const bob = !moving ? Math.sin(nowT / 700 + es.seed) * 0.5 : Math.abs(Math.sin(es.phase)) * -0.8;
    node.setAttribute('transform', 'translate(' + (ex + es.dx).toFixed(1) + ' ' + (ey + bob).toFixed(1) + ')');
    const edgePulse = node.querySelector('.st-edge-alert');
    if (edgePulse) {
      const remain = Math.max(0, (es.edgeAlertUntil || 0) - nowT);
      const active = remain > 0;
      const progress = active ? 1 - remain / 720 : 0;
      edgePulse.setAttribute('r', active ? (13 + progress * 17).toFixed(1) : '18');
      edgePulse.setAttribute('stroke-width', active ? (2.8 - progress * 1.4).toFixed(2) : '2');
      edgePulse.setAttribute('opacity', active ? (0.9 * (1 - progress)).toFixed(2) : '0');
      edgePulse.classList.toggle('st-anchor-hit', active);
    }
    // Neo đường tơ SL/TP đi theo nhện Entry trên trục Entry, không lấy nhịp nhún thân.
    // Hình học đường bò sẽ được kéo theo có độ trễ ở tick SL/TP để tránh giật.
    const anchorX = ex + es.dx, anchorY = ey;
    for (const anchorGeo of (byTicket.get(ticket) || [])) {
      anchorGeo.entryX = anchorX;
      anchorGeo.entryY = anchorY;
    }
    // Ghi vị trí và hướng thực tế; bộ vẽ dùng chung tự xử lý hướng/lật như Pivot và Volume–RSI.
    entryDrawItems.push({
      x:ex + es.dx,
      y:ey + bob,
      heading:(es.fxT || es.edgeDir || 1) < 0 ? Math.PI : 0,
      phase:es.phase,
      moving,
      dragging:node.classList.contains('st-drag-animation'),
      mood,
      node
    });
  }
  // Canvas riêng cho hình nhện Entry: dùng đúng spDrawMiniSpider như Pivot/Volume–RSI.
  let entryCanvas = document.getElementById('spiderEntryCanvas');
  if (!entryCanvas || !entryCanvas.isConnected) {
    entryCanvas = document.createElement('canvas');
    entryCanvas.id = 'spiderEntryCanvas';
    entryCanvas.setAttribute('aria-hidden', 'true');
    entryCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:17;pointer-events:none;overflow:visible';
    stage.appendChild(entryCanvas);
  }
  const entryW = Math.max(1, stage.clientWidth), entryH = Math.max(1, stage.clientHeight);
  const entryDpr = Math.min(2, window.devicePixelRatio || 1);
  if (entryCanvas.width !== Math.round(entryW * entryDpr) || entryCanvas.height !== Math.round(entryH * entryDpr)) {
    entryCanvas.width = Math.round(entryW * entryDpr);
    entryCanvas.height = Math.round(entryH * entryDpr);
  }
  const entryCtx = entryCanvas.getContext('2d');
  if (entryCtx) {
    entryCtx.setTransform(entryDpr, 0, 0, entryDpr, 0, 0);
    entryCtx.clearRect(0, 0, entryW, entryH);
    if (!activeRealDragItem) entryDrawItems.forEach(item => {
      if (item.dragging) return; // khi kéo chart, SVG lõi năng lượng thay hình nhện
      entryCtx.save();
      if (item.mood > 0.3) { entryCtx.shadowColor = 'rgba(253,230,138,.8)'; entryCtx.shadowBlur = 4; }
      else if (item.mood < -0.3) { entryCtx.shadowColor = 'rgba(251,113,133,.8)'; entryCtx.shadowBlur = 4; }
      const breathe = 1 + 0.04 * Math.sin(now / 450);
      entryCtx.translate(item.x, item.y);
      entryCtx.scale(breathe, breathe);
      spDrawMiniSpider(entryCtx, 0, 0, 7.8, '#60a5fa', item.phase, item.heading, 0, undefined, item.node);
      entryCtx.restore();
    });
  }

  for (const [ticket, list] of byTicket) {
    let c = spCrawl.map.get(ticket);
    if (!c) { c = spCrawlMake(svg, ticket); spCrawl.map.set(ticket, c); }
    // Bình thường chọn tơ theo hướng giá: lời -> TP, lỗ -> SL.
    // Nếu trailing SL đã vượt Entry khiến SL và TP cùng phía, chọn đường gần Entry (mức 0) nhất.
    let best = list[0], bestRaw = -Infinity;
    const sameSide = list.length > 1 && list.every(g =>
      Math.sign(g.lvl - g.entry) === Math.sign(list[0].lvl - list[0].entry)
    );
    if (sameSide) {
      best = list.slice().sort((a, b) =>
        Math.abs(a.lvl - a.entry) - Math.abs(b.lvl - b.entry)
        || (a.key === c.key ? -1 : b.key === c.key ? 1 : 0)
      )[0];
      bestRaw = px == null ? 0 : (px - best.entry) / (best.lvl - best.entry);
    } else {
      list.forEach(g => {
        const raw = px == null ? (g.key === 'tp' ? 0 : -1) : (px - g.entry) / (g.lvl - g.entry);
        if (raw > bestRaw) { bestRaw = raw; best = g; }
      });
    }
    // Dây tơ đàn hồi: Entry là điểm kéo, đầu neo SL/TP có khối lượng và quán tính.
    // Dùng lò xo giảm chấn thay vì lerp tọa độ; nhện đang bò trên đường cong sẽ được kéo theo tự nhiên.
    list.forEach(pathGeo => {
      if (!Number.isFinite(pathGeo.entryX) || !Number.isFinite(pathGeo.entryY)) return;
      let spring = c.pathSprings.get(pathGeo.key);
      if (!spring) {
        spring = { x: pathGeo.xE, y: pathGeo.y0, vx: 0, vy: 0 };
        c.pathSprings.set(pathGeo.key, spring);
      }
      const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
      const h = dt / steps, stiffness = 52, damping = 14.5;
      for (let step = 0; step < steps; step++) {
        const ax = (pathGeo.entryX - spring.x) * stiffness - spring.vx * damping;
        const ay = (pathGeo.entryY - spring.y) * stiffness - spring.vy * damping;
        spring.vx += ax * h; spring.vy += ay * h;
        spring.x += spring.vx * h; spring.y += spring.vy * h;
      }
      // Đầu đường tơ luôn gắn chính xác vào nhện Entry; không để lò xo làm trôi điểm neo.
      pathGeo.xE = pathGeo.entryX;
      pathGeo.y0 = pathGeo.entryY;
      // Quán tính chỉ làm thân tơ võng/cong nhẹ khi Entry kéo đi, không làm tuột đầu neo.
      const lagX = spring.x - pathGeo.entryX;
      const lagY = spring.y - pathGeo.entryY;
      const flexX = spClamp(lagX * 0.55 + spring.vx * 0.012, -10, 10);
      const flexY = spClamp(lagY * 0.55 + spring.vy * 0.012, -8, 8);
      pathGeo.mx = (pathGeo.xE + pathGeo.xr) / 2 + flexX;
      pathGeo.my = (pathGeo.y0 + pathGeo.y1) / 2 + spSag(pathGeo.xE, pathGeo.xr) + flexY;
      // Dùng đúng đường cong vừa cập nhật cho cả nét tơ và nhện SL/TP.
      // Không giữ vmx/vmy cũ (tọa độ đường giá trước đó), nếu không nhện sẽ lệch khỏi sợi tơ.
      pathGeo.vmx = pathGeo.mx;
      pathGeo.vmy = pathGeo.my;
      const pathD = 'M' + pathGeo.xE.toFixed(1) + ' ' + pathGeo.y0.toFixed(1)
        + ' Q' + pathGeo.mx.toFixed(1) + ' ' + pathGeo.my.toFixed(1)
        + ' ' + pathGeo.xr.toFixed(1) + ' ' + pathGeo.y1.toFixed(1);
      // Đường SL/TP nằm trong spiderTradeFx, không nằm trong lớp animation spiderCrawlFx.
      // Cập nhật đúng SVG chứa hai đường nét đứt để điểm đầu luôn bám nhện Entry.
      const tradeSvg = document.getElementById('spiderTradeFx');
      if (tradeSvg) {
        const pathSelector = '.st-line[data-ticket="' + ticket + '"][data-key="' + pathGeo.key + '"],'
          + '.st-hit[data-ticket="' + ticket + '"][data-key="' + pathGeo.key + '"]';
        tradeSvg.querySelectorAll(pathSelector).forEach(path => path.setAttribute('d', pathD));
      }
    });
    const prog = spClamp(bestRaw, 0, 1);
    // Nhện không bò dọc dây. Nó neo tại một tỷ lệ cố định trên sợi tơ,
    // còn tọa độ điểm neo được tính lại từ đường cong mỗi frame nên đi theo dây Entry kéo.
    const g = best;
    c.key = best.key;
    c.t = 0.5;
    const moving = false;
    // Đồng bộ trạng thái với Radar; nhện không còn trạng thái bò qua lại trên dây.
    if (ticket === String(byTicket.keys().next().value || '')) {
      spiderTradeSharedLink = {
        active:true,
        symbol:String($('symbol').value || '').toUpperCase(),
        phase:best.key === 'sl' && prog > 0.7 ? 'danger' : 'idle',
        progress:prog,
        prey:best.key === 'sl' ? '-SL' : '+TP'
      };
    }
    c.phase += dt * (2.2 + 1.5 * Math.sin(now / 1300 + c.seed));
    const pt = spBez(g, c.t);
    // Xoay nhẹ theo hướng sợi tơ và dao động rất nhỏ; không thay đổi vị trí neo.
    const tan = spBezAng(g, c.t) + Math.sin(now / 1450 + c.seed) * 0.10;
    let da = tan - c.ang; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    c.ang += da * Math.min(1, dt * 5);
    const isSl = g.key === 'sl', danger = isSl && prog > 0.7, joy = !isSl && prog > 0.7;
    const col = danger ? '#fb7185' : joy ? '#fde68a' : isSl && prog > 0.05 ? '#fda4af' : '#5eead4';
    // Tâm nhện chỉ thay đổi khi chính sợi tơ đổi hình theo nhện Entry kéo.
    const jx = 0, jy = 0;
    c.g.setAttribute('transform', 'translate(' + (pt.x + jx).toFixed(1) + ' ' + (pt.y + jy).toFixed(1) + ') rotate(' + (c.ang * 180 / Math.PI).toFixed(1) + ') scale(1.15)');
    const amp = 0.2;
    c.legs.forEach((l, i) => {
      const side = i < 4 ? 1 : -1, k = i % 4;
      const sw = Math.sin(c.phase + k * Math.PI / 2 + (side > 0 ? Math.PI : 0)) * amp;
      const a = Math.PI / 2 + SP_LEG_B[k] + sw;
      const hx = SP_LEG_X[k], hy = side * 1.6;
      const lift = Math.max(0, Math.cos(c.phase + k * Math.PI / 2 + (side > 0 ? Math.PI : 0))) * 0.18;
      const mx = hx + 1.6 * Math.cos(a - 0.5), my = hy + side * (1.6 * Math.sin(a - 0.5) + 0.6);
      const kx = mx + 3.4 * Math.cos(a), ky = my + side * 3.4 * Math.sin(a);
      const a2 = a + 0.85 + lift * 0.4;
      const fx = kx + 3.6 * Math.cos(a2), fy = ky + side * 3.6 * Math.sin(a2);
      l.setAttribute('d', 'M' + hx + ' ' + hy + ' L' + mx.toFixed(2) + ' ' + my.toFixed(2) + ' L' + kx.toFixed(2) + ' ' + ky.toFixed(2));
      l.setAttribute('stroke', col);
      c.tibs[i].setAttribute('d', 'M' + kx.toFixed(2) + ' ' + ky.toFixed(2) + ' L' + fx.toFixed(2) + ' ' + fy.toFixed(2));
    });
    c.abd.style.color = col; c.head.style.color = col; c.glow.style.color = col;
    c.glow.setAttribute('opacity', danger ? '0.65' : joy ? '0.6' : '0.35');
    // đồng tử nhìn theo hướng giá / mục tiêu
    const lk = Math.sin(now / 1900 + c.seed) * 0.25 + (c.dir > 0 ? 0.1 : -0.1);
    c.p1.setAttribute('cy', (-1.0 + lk).toFixed(2)); c.p2.setAttribute('cy', (1.0 + lk).toFixed(2));
    c.nextBlink -= dt * 1000;
    if (c.nextBlink <= 0) { c.blink = 0.14; c.nextBlink = 2500 + Math.random() * 3500; }
    if (c.blink > 0) c.blink -= dt;
    const ry = c.blink > 0 ? 0.12 : (danger ? 1.1 : 0.8);
    c.e1.setAttribute('ry', ry); c.e2.setAttribute('ry', ry); c.p1.style.opacity = c.p2.style.opacity = c.blink > 0 ? 0 : 1;
    // Tơ Sentry -> nhện SL/TP có hệ tọa độ riêng: đầu tơ bám vào vị trí đầu nhện
    // theo đường bò, nhưng bỏ qua jx/jy rung thân nhện và được làm mượt độc lập.
    const linkK = 1 - Math.exp(-dt * 9);
    const headX = pt.x + Math.cos(c.ang) * 3.1;
    const headY = pt.y + Math.sin(c.ang) * 3.1;
    const entryAnchorX = Number.isFinite(g.entryX) ? g.entryX : g.xE;
    const entryAnchorY = Number.isFinite(g.entryY) ? g.entryY : g.y0;
    if (c.linkX == null) { c.linkX = headX; c.linkY = headY; c.linkSX = entryAnchorX; c.linkSY = entryAnchorY; }
    c.linkX += (headX - c.linkX) * linkK;
    c.linkY += (headY - c.linkY) * linkK;
    c.linkSX += (entryAnchorX - c.linkSX) * linkK;
    c.linkSY += (entryAnchorY - c.linkSY) * linkK;
    const linkMX = (c.linkSX + c.linkX) / 2;
    const linkMY = (c.linkSY + c.linkY) / 2 + 5;
    const dstr = 'M' + c.linkSX.toFixed(1) + ' ' + c.linkSY.toFixed(1)
      + ' Q' + linkMX.toFixed(1) + ' ' + linkMY.toFixed(1)
      + ' ' + c.linkX.toFixed(1) + ' ' + c.linkY.toFixed(1);
    // Không render trail/nhện SLTP; giữ điểm neo interno cho animation tương thích.
    c.trail.setAttribute('d', '');
    // Nhện thỉnh thoảng phóng một nhánh tơ ngắn về phía trước rồi thu lại.
    c.silkWait -= dt;
    if (c.silkAge < 0 && c.silkWait <= 0) { c.silkAge = 0; c.silkWait = 5.2 + Math.random() * 2.5; }
    if (c.silkAge >= 0) {
      c.silkAge += dt;
      const age = c.silkAge;
      const reach = age < 0.82 ? age / 0.82 : age < 1.30 ? 1 : Math.max(0, 1 - (age - 1.30) / 0.74);
      // Nhện Entry là con duy nhất phóng tơ: đầu tơ xuất phát ngay cạnh thân Entry,
      // không lấy vị trí nhện SL/TP (đã bỏ) hay điểm giữa đường giá.
      const entryNode = document.querySelector('#spiderTradeFx .st-spider[data-ticket="' + ticket + '"]');
      const entryDir = (spEntry.get(ticket) && spEntry.get(ticket).fx) || 1;
      const sx = entryAnchorX + entryDir * 4;
      const sy = entryAnchorY;
      const endX = g.xr, endY = g.y1;
      const ex = sx + (endX - sx) * reach, ey = sy + (endY - sy) * reach;
      c.silk.setAttribute('d', 'M' + sx.toFixed(1) + ' ' + sy.toFixed(1) + ' L' + ex.toFixed(1) + ' ' + ey.toFixed(1));
      c.silk.style.stroke = col;
      c.silk.style.opacity = (reach > 0 ? 0.38 + reach * 0.22 : 0).toFixed(2);
      c.silk.style.strokeWidth = danger ? '0.85px' : '0.7px';
      // Kiểu bắn khác tơ nhện: ẩn sợi tơ/móc neo SVG, canvas (spWebShots) tự vẽ đường bắn
      if (spShotType() !== 'silk') { c.silk.style.opacity = '0'; }
      // Tơ chạm đích thì xoè các móc neo nhỏ, ôm lấy mép vùng SL/TP như tơ bám.
      const anchorOn = Math.max(0, Math.min(1, (reach - 0.82) / 0.18));
      const ux = (endX - sx) / Math.max(1, Math.hypot(endX - sx, endY - sy));
      const uy = (endY - sy) / Math.max(1, Math.hypot(endX - sx, endY - sy));
      const px = -uy, py = ux, spread = 4.2 * anchorOn, back = 2.4 * anchorOn;
      const ax = endX, ay = endY;
      const anchorD = 'M' + (ax - ux * back).toFixed(1) + ' ' + (ay - uy * back).toFixed(1)
        + ' L' + (ax + px * spread).toFixed(1) + ' ' + (ay + py * spread).toFixed(1)
        + ' M' + ax.toFixed(1) + ' ' + ay.toFixed(1)
        + ' L' + (ax - px * spread).toFixed(1) + ' ' + (ay - py * spread).toFixed(1)
        + ' M' + (ax - ux * back * .7).toFixed(1) + ' ' + (ay - uy * back * .7).toFixed(1)
        + ' L' + (ax + px * spread * .55 - ux * 2).toFixed(1) + ' ' + (ay + py * spread * .55 - uy * 2).toFixed(1);
      c.silkAnchor.setAttribute('d', anchorD);
      c.silkAnchor.style.stroke = col;
      c.silkAnchor.style.opacity = spShotType() !== 'silk' ? '0' : (anchorOn * .9).toFixed(2);
      c.silkGrip.setAttribute('cx', ax.toFixed(1)); c.silkGrip.setAttribute('cy', ay.toFixed(1));
      c.silkGrip.style.stroke = col;
      c.silkGrip.style.opacity = spShotType() !== 'silk' ? '0' : (anchorOn * .85).toFixed(2);
      c.silkGrip.setAttribute('r', (1.2 + anchorOn * 1.1).toFixed(1));
      if (age > 2.04) { c.silkAge = -1; c.silk.setAttribute('d', ''); c.silk.style.opacity = '0'; c.silkAnchor.setAttribute('d', ''); c.silkAnchor.style.opacity = '0'; c.silkGrip.style.opacity = '0'; }
    } else { c.silk.style.opacity = '0'; c.silkAnchor.style.opacity = '0'; c.silkGrip.style.opacity = '0'; }
    {
      const pv = parseFloat(String(g.profitText || '').replace('−', '-').replace('+', ''));
      spTradeSnap.set(ticket, { sym: String($('symbol').value || '').toUpperCase(), x: pt.x, y: pt.y, ang: c.ang, tx: g.xr, ty: g.y1, xE: g.xE, y0: g.y0, profit: Number.isFinite(pv) ? pv : 0, profitText: g.profitText || '', key: g.key, prog, miss: 0 });
    }
    c.hint.setAttribute('x', (pt.x + jx).toFixed(1)); c.hint.setAttribute('y', (pt.y + jy - 10).toFixed(1));
    c.hint.style.fill = col;
    c.hint.textContent = g.profitText || '';
  }
  // dọn nhện của lệnh đã đóng
  for (const k of spEntry.keys()) if (!byTicket.has(k)) spEntry.delete(k);
  for (const [ticket, c] of spCrawl.map) {
    if (!byTicket.has(ticket)) { c.trail.remove(); c.silk.remove(); c.silkAnchor.remove(); c.silkGrip.remove(); c.g.remove(); c.hint.remove(); spCrawl.map.delete(ticket); }
  }
}

function spiderPlusClick(event, panel) {
  const btn = event.target.closest('.sp-act');
  if (!btn || !panel.contains(btn)) return false;
  event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
  if (btn.classList.contains('sp-min-toggle')) {
    spCollapsed = !spCollapsed;
    if (spCollapsed) { spTab = 'radar'; spStore.set(SP_LS.tab, spTab); }
    spStore.set(SP_LS.collapsed, spCollapsed ? '1' : '0');
    spSyncPivotFx();
  } else if (btn.classList.contains('sp-tab')) {
    spTab = btn.dataset.tab; spStore.set(SP_LS.tab, spTab);
    if (spTab === 'news' && !spNewsLoaded) void spPollNews();
  } else if (btn.classList.contains('sp-row') || btn.classList.contains('sp-link') || btn.classList.contains('sp-badge')) {
    const s = spPool.get(btn.dataset.k);
    if (s && typeof openSignalChart === 'function') void openSignalChart(s);
    return true;
  }
  spiderPlusRender(panel, spLatest, spList);
  return true;
}

let spInited = false;
function spiderPlusInit() {
  if (spInited) return;
  spInited = true;
  void spPollNews();
  // Chưa tải được tin (chưa có quyền API / mạng chậm lúc mở trang) thì thử lại mỗi 2 giây, không đợi 60 giây
  const spNewsFast = setInterval(() => {
    if (spNewsLoaded) { clearInterval(spNewsFast); return; }
    void spPollNews();
  }, 2000);
  spVolumeRsiPatrolStart();
  setInterval(spPollNews, 60000);
  setInterval(() => { const p = $('spiderScanner'); if (p && !p.hidden && !document.hidden && spTab === 'radar' && !spCollapsed) spRenderInfo(p, spLatest); }, 1000);
  setInterval(() => { const p = $('spiderScanner'); if (p && !p.hidden && !document.hidden) spDrawTradeSilk(); }, 500);
  // Ẩn/hiện panel (nút D1/SP, đổi khung giờ...): ẩn thì dọn tơ + nhện entry và vẽ line ngang thường; hiện lại thì ngược lại.
  let spLastPanelOn = null;
  setInterval(() => {
    const p = $('spiderScanner'), on = !!p && !p.hidden;
    if (on === spLastPanelOn) return;
    spLastPanelOn = on;
    if (!on) { const fx = $('spiderTradeFx'); if (fx) fx.remove(); spGeo = []; spCrawlStop(); }
    try { if (typeof renderRealLines === 'function') renderRealLines(); } catch (_) {}
  }, 300);
  setInterval(() => { const p = $('spiderScanner'); if (p && !p.hidden && !document.hidden) spiderPlusRefresh(); }, 15000);
  window.addEventListener('resize', () => {
    // Thay đổi kích thước/zoom không được tạo một bước dt lớn cho nhện.
    spCrawl.last = performance.now();
    spiderPlusRefresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) spStopRadarAnimation();
    else spiderPlusRefresh();
  });
}

function ensureSpiderScanner() {
  // Gắn panel vào chart-stage (bao gồm cả nến và RSI), không giới hạn trong priceChart.
  const host = document.querySelector('.chart-stage');
  if (!host || $('spiderScanner')) return $('spiderScanner');
  const panel = document.createElement('section');
  panel.id = 'spiderScanner';
  panel.setAttribute('aria-label', 'Spider scanner - dữ liệu phân kỳ');
  panel.innerHTML = spiderSkeleton();
  host.appendChild(panel);
  spBindPanelDrag(panel);   // đăng ký trước các trình xử lý click khác
  spPanelOptionsInit(panel);
  const chartSymbolSelect = $('symbol');
  const spiderSymbolSelect = panel.querySelector('.sp-symbol-picker');
  const syncSpiderSymbolOptions = () => {
    if (!chartSymbolSelect || !spiderSymbolSelect) return;
    const current = chartSymbolSelect.value;
    spiderSymbolSelect.innerHTML = Array.from(chartSymbolSelect.options).map(option =>
      '<option value="' + String(option.value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '">' +
      String(option.textContent || option.value).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</option>'
    ).join('');
    spiderSymbolSelect.value = current;
  };
  syncSpiderSymbolOptions();
  if (chartSymbolSelect) {
    chartSymbolSelect.addEventListener('change', syncSpiderSymbolOptions);
    chartSymbolSelect.addEventListener('symbols-updated', syncSpiderSymbolOptions);
    spiderSymbolSelect.addEventListener('change', () => {
      if (chartSymbolSelect.value === spiderSymbolSelect.value) return;
      chartSymbolSelect.value = spiderSymbolSelect.value;
      chartSymbolSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  spiderSymbolSelect.addEventListener('pointerdown', event => event.stopPropagation());
  spiderSymbolSelect.addEventListener('click', event => event.stopPropagation());
  // Điều hướng symbol ngay trong panel nhện; dùng delegation vì phần thân panel được render lại.
  panel.addEventListener('click', event => {
    const stepButton = event.target.closest('.sp-symbol-step');
    if (!stepButton) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const options = Array.from(spiderSymbolSelect.options).filter(option => !option.disabled && option.value !== '');
    if (!options.length) return;
    const current = options.findIndex(option => option.value === spiderSymbolSelect.value);
    const direction = Number(stepButton.dataset.symbolStep) < 0 ? -1 : 1;
    const next = (Math.max(0, current) + direction + options.length) % options.length;
    spiderSymbolSelect.value = options[next].value;
    spiderSymbolSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
  // Bắt click ở cấp panel để nút D1 vẫn hoạt động dù nội dung Spider
  // được thay bằng innerHTML mỗi lần nhận tín hiệu mới.
  panel.addEventListener('click', async event => {
    const toggle = event.target.closest('.sp-view-toggle');
    if (!toggle) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    chartOverlayMode = 'D1';
    panel.hidden = true;
    clearSpiderWebFx();
    d1Panel.hidden = false;
    drawD1Panel();
    await syncD1Option();
    drawD1Panel();
  }, true);
  // Nút/tab/chấm của Spider+ cũng phải bắt click ở pha capture vì panel chặn click phía dưới.
  panel.addEventListener('click', event => { spiderPlusClick(event, panel); }, true);
  positionSpiderScanner();
  spiderPlusInit();
  return panel;
}
// ===== Vị trí panel: kéo thả bằng thanh tiêu đề (khi thu gọn: kéo cả panel), nhớ vị trí =====
const SP_POS_KEY = 'spiderPanelPos';
let spPanelDrag = null;
// Mỗi lần tải trang, đặt panel về góc mặc định đã căn pixel; vị trí kéo chỉ áp dụng trong phiên hiện tại.
let spPanelPos = null;
function spPlacePanel(panel, x, y) {
  const stage = document.querySelector('.chart-stage');
  if (!stage) return { x, y };
  const maxX = Math.max(0, stage.clientWidth - panel.offsetWidth);
  const maxY = Math.max(0, stage.clientHeight - panel.offsetHeight);
  const pos = { x: Math.min(maxX, Math.max(0, x)), y: Math.min(maxY, Math.max(0, y)) };
  panel.style.left = pos.x + 'px'; panel.style.top = pos.y + 'px';
  panel.style.right = 'auto'; panel.style.bottom = 'auto';
  panel.style.translate = 'none';
  return pos;
}
// Tự dò vị trí có sai số raster nhỏ nhất trên lưới pixel vật lý.
// Đo cả panel và các dòng chữ chính vì vị trí ổn định của khung chưa chắc
// đã là vị trí ổn định của chữ khi chart-stage có tọa độ lẻ.
const spPanelCalibration = new WeakMap();
function spPanelPixelScore(panel, dpr) {
  const nodes = [panel, ...panel.querySelectorAll('.sp-title, .sp-state, .sp-mood')];
  let score = 0;
  for (const node of nodes) {
    const r = node.getBoundingClientRect();
    for (const v of [r.left, r.top, r.right, r.bottom]) {
      const px = v * dpr;
      const error = Math.abs(px - Math.round(px));
      score += error * error;
    }
  }
  return score;
}
function spCalibratePanelPosition(panel, x, y) {
  if (!panel || panel.hidden || !panel.isConnected) return;
  if (spPanelCalibration.has(panel)) return;
  spPanelCalibration.set(panel, true);
  // Đợi chart hoàn tất layout sau khi mở/đổi kích thước rồi mới đo.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (panel.hidden || !panel.isConnected) { spPanelCalibration.delete(panel); return; }
    const stage = document.querySelector('.chart-stage');
    if (!stage) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const step = 1 / dpr;
    const baseX = x, baseY = y;
    let best = null, bestScore = Infinity;
    // Dò vùng 5x5 quanh vị trí dự kiến, mỗi bước đúng một pixel vật lý.
    for (let iy = -2; iy <= 2; iy++) {
      for (let ix = -2; ix <= 2; ix++) {
        const pos = spPlacePanel(panel, baseX + ix * step, baseY + iy * step);
        const score = spPanelPixelScore(panel, dpr);
        if (score < bestScore) { bestScore = score; best = pos; }
      }
    }
    if (best) spPlacePanel(panel, best.x, best.y);
    spPanelPos = best || { x: baseX, y: baseY };
  }));
}
function positionSpiderScanner() {
  const panel = $('spiderScanner');
  const stage = document.querySelector('.chart-stage');
  if (!panel || !stage || panel.hidden || spPanelDrag) return;
  const x = spPanelPos ? spPanelPos.x : 8;
  const y = spPanelPos ? spPanelPos.y : 8;
  spCalibratePanelPosition(panel, x, y);
}
function spResetPanelPosition() {
  spPanelPos = null;
  try { localStorage.removeItem(SP_POS_KEY); } catch (_) {}
  positionSpiderScanner();
}
function spBindPanelDrag(panel) {
  const style = document.createElement('style');
  style.textContent = '#spiderScanner .sp-head{cursor:grab;touch-action:none}#spiderScanner.sp-collapsed{touch-action:none;cursor:grab}';
  document.head.appendChild(style);
  let swallowClickUntil = 0;
  const move = event => {
    const d = spPanelDrag;
    if (!d || event.pointerId !== d.id) return;
    const dx = event.clientX - d.x, dy = event.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;   // chạm nhẹ vẫn là bấm
    d.moved = true;
    panel.classList.add('sp-dragging');
    d.pos = spPlacePanel(panel, d.left + dx, d.top + dy);
    event.preventDefault();
  };
  const end = event => {
    const d = spPanelDrag;
    if (!d || event.pointerId !== d.id) return;
    spPanelDrag = null;
    panel.classList.remove('sp-dragging');
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    if (!d.moved) return;
    swallowClickUntil = performance.now() + 350;
    spPanelPos = d.pos;
    spCalibratePanelPosition(panel, d.pos.x, d.pos.y);
  };
  panel.addEventListener('pointerdown', event => {
    if (spPanelDrag || event.button > 0) return;
    if (event.target.closest('button, select, input, label, .sp-opt')) return;
    if (!panel.classList.contains('sp-collapsed') && !event.target.closest('.sp-head')) return;
    event.stopPropagation();
    spPanelDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: panel.offsetLeft, top: panel.offsetTop, moved: false, pos: null };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
  });
  // Vừa kéo xong thì không tính là bấm
  panel.addEventListener('click', event => {
    if (performance.now() >= swallowClickUntil) return;
    event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
  }, true);
  // Căn lại panel sau khi viewport/kích thước thay đổi; spPlacePanel tự snap theo DPR.
  window.addEventListener('resize', () => setTimeout(() => {
    spPanelCalibration.delete(panel);
    positionSpiderScanner();
  }, 120));
  if (window.ResizeObserver) new ResizeObserver(() => {
    spPanelCalibration.delete(panel);
    positionSpiderScanner();
  }).observe(panel);
}
function updateSpiderScanner(signals) {
  const panel = ensureSpiderScanner();
  if (!panel) return;
  panel.hidden = chartOverlayMode === 'D1' && $('tf').value !== 'D1';
  positionSpiderScanner();
  spiderPlusUpdate(panel, signals);
}

let spiderFxSeen = new Set();
let spiderFxPrimed = false;
let spiderFxFrame = 0;
// id rAF của vòng tuần tra Pivot. Dùng để biết tuần tra còn "sống" hay đã bị animation khác (tơ phân kỳ) chiếm spiderFxFrame,
// thay vì dựa vào spiderFxMode (index.html đặt 'signal' ở mỗi lần load → trước đây khiến tuần tra bị phá & dựng lại liên tục).
let spiderPatrolFrameId = 0;
// Đồng hồ animation chỉ chạy khi trang đang hiển thị; thời gian ở nền không làm nhện tua nhanh.
let spiderFxHiddenAt = document.hidden ? performance.now() : 0;
let spiderFxHiddenTotal = 0;
// Chỉ đóng băng đồng hồ tuần tra Pivot trong lúc người dùng thao tác kéo chart/thang giá.
// Vẫn rebuild tọa độ theo time/price mỗi frame để nhện và zigzag bám nến, không chạy bù khi thả tay.
let spiderFxDragAt = 0;
let spiderFxDragTotal = 0;
document.addEventListener('pointerdown', event => {
  if (event.button > 0 || spiderFxDragAt) return;
  if (!event.target?.closest?.('#priceChart, #rsiChart')) return;
  spiderFxDragAt = performance.now();
}, true);
function spiderFxEndDrag(event) {
  if (!spiderFxDragAt || (event?.pointerId != null && spiderFxDragPointerId != null && event.pointerId !== spiderFxDragPointerId)) return;
  spiderFxDragTotal += Math.max(0, performance.now() - spiderFxDragAt);
  spiderFxDragAt = 0;
  spiderFxDragPointerId = null;
}
let spiderFxDragPointerId = null;
document.addEventListener('pointerdown', event => {
  if (spiderFxDragAt && spiderFxDragPointerId == null) spiderFxDragPointerId = event.pointerId;
}, true);
window.addEventListener('pointerup', spiderFxEndDrag, true);
window.addEventListener('pointercancel', spiderFxEndDrag, true);
document.addEventListener('visibilitychange', () => {
  const now = performance.now();
  if (document.hidden) {
    if (!spiderFxHiddenAt) spiderFxHiddenAt = now;
  } else if (spiderFxHiddenAt) {
    spiderFxHiddenTotal += Math.max(0, now - spiderFxHiddenAt);
    spiderFxHiddenAt = 0;
  }
});
function spiderFxActiveTime(now = performance.now()) {
  return now - spiderFxHiddenTotal
    - (spiderFxHiddenAt ? Math.max(0, now - spiderFxHiddenAt) : 0)
    - spiderFxDragTotal
    - (spiderFxDragAt ? Math.max(0, now - spiderFxDragAt) : 0);
}
let spiderFxLastSignal = null;
let spiderFxLastBars = null;
let spiderFxLastRsi = null;
// Lưu dấu tối đa 4 cặp pivot đã được phát; chỉ là lớp hiển thị, không tạo tín hiệu mới.
let spiderFxMemories = [];
// Nhện Pivot (tuần tra zigzag + nhện bắn tơ theo phân kỳ) chỉ hoạt động trên M15; H1/D1... không vẽ.
function spiderPivotAllowed() {
  // Chỉ ẩn khi panel bị ẩn (chuyển sang D1); thu nhỏ vẫn chạy đủ animation.
  const panel = $('spiderScanner');
  if (panel && panel.hidden) return false;
  return String(($('tf') && $('tf').value) || '').toUpperCase() === 'M15';
}
// Lưu lại để mở rộng panel là nhện chạy tiếp ngay, không đợi nhịp nạp dữ liệu kế tiếp.
let spiderPatrolBarsCache = null;   // { key, bars }
let spiderFxResume = null;          // { key, signal, bars, rsi }
const spiderFxKey = () => String(($('symbol') && $('symbol').value) || '').toUpperCase() + '|' + String(($('tf') && $('tf').value) || '').toUpperCase();
function spSyncPivotFx() {
  if (!spiderPivotAllowed()) {
    if (spiderFxLastSignal && spiderFxLastBars) spiderFxResume = { key: spiderFxKey(), signal: spiderFxLastSignal, bars: spiderFxLastBars, rsi: spiderFxLastRsi || [] };
    stopSpiderSignalAnimation();
    return;
  }
  if (spiderFxFrame) return;
  const key = spiderFxKey();
  if (spiderFxResume && spiderFxResume.key === key) {
    const r = spiderFxResume; spiderFxResume = null;
    spiderFxMode = 'signal';
    animateSpiderSignalCarry(r.signal, r.bars, r.rsi);
  }
  if (spiderPatrolBarsCache && spiderPatrolBarsCache.key === key) startSpiderZigZagPatrol(spiderPatrolBarsCache.bars);
}
let spLastFxGate = null;
setInterval(() => {   // bắt mọi đường ẩn/hiện panel (thu nhỏ, nút D1/SP, đổi khung giờ...)
  const g = spiderPivotAllowed();
  if (g === spLastFxGate) return;
  spLastFxGate = g;
  spSyncPivotFx();
}, 300);
function stopSpiderSignalAnimation() {
  // Dừng animation cũ ngay khi RSI không còn cặp phân kỳ được renderer xác nhận.
  if (spiderFxFrame) cancelAnimationFrame(spiderFxFrame);
  spiderFxFrame = 0;
  spiderPatrolFrameId = 0;
  spiderFxQueue = [];
  spiderFxQueueRunning = false;
  spiderFxLastSignal = null;
  spiderFxLastBars = null;
  spiderFxLastRsi = null;
  spiderSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
  spiderTradeSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
  $('spiderWebFx')?.remove();
  $('spiderPivotSpiderCanvas')?.remove();
  spiderFxMode = 'idle';
  spiderPatrolBars = null;
}
function resetSpiderForSymbolChange() {
  // Mỗi lần đổi symbol, xoá toàn bộ trạng thái hiển thị của mã trước
  // để panel bắt đầu đọc dữ liệu mới từ đầu, không giữ tín hiệu cũ.
  stopSpiderSignalAnimation();
  spiderFxMemories = [];
  spiderPatrolMemo = null;
  spiderFxSeen = new Set();
  spiderFxPrimed = false;
  spLatest = null;
  spList = [];
  const panel = $('spiderScanner');
  if (panel) {
    spStopRadarAnimation();
    spiderPlusRender(panel, null, []);
  }
}
function clearSpiderWebFx() {
  // Hiệu ứng tơ là lớp phủ bền: đổi panel/D1 không được xoá hay huỷ animation.
  // Chỉ cập nhật cặp pivot mới khi có tín hiệu hợp lệ.
}
function restartSpiderSignalAnimation() {
  if (!spiderPivotAllowed()) { stopSpiderSignalAnimation(); return; }
  if (spiderFxFrame || !spiderFxLastSignal || !spiderFxLastBars) return;
  requestAnimationFrame(() => animateSpiderSignalCarry(spiderFxLastSignal, spiderFxLastBars, spiderFxLastRsi || []));
}

let spiderFxMode = 'idle';
let spiderPatrolBars = null;
let spiderPatrolSymbol = '';
// Trí nhớ hành trình: index.html gọi lại startSpiderZigZagPatrol mỗi lần nạp nến/RSI (kể cả lúc kéo chart làm nạp thêm lịch sử).
// Mỗi lần gọi lại là dựng lại nhện từ đầu, nên lưu tuyến + tiến độ để dựng xong thì đi tiếp đúng chỗ cũ, không về điểm xuất phát.
let spiderPatrolMemo = null;
function startSpiderZigZagPatrol(bars) {
  if (Array.isArray(bars) && bars.length >= 12) spiderPatrolBarsCache = { key: spiderFxKey(), bars };
  if (!spiderPivotAllowed() || !Array.isArray(bars) || bars.length < 12) {
    stopSpiderSignalAnimation();
    return;
  }
  const symbol = String($('symbol')?.value || '').toUpperCase();
  // Tuần tra đang chạy (còn giữ spiderFxFrame, DOM còn nguyên, cùng mã) → chỉ cập nhật dữ liệu nến, TUYỆT ĐỐI không dựng lại.
  // Trước đây điều kiện dùng spiderFxMode === 'patrol', nhưng renderRsiDivergences đặt mode = 'signal' trước mỗi lần gọi hàm này
  // (mỗi lần load 30s khi hôm nay có phân kỳ) → luôn rơi xuống nhánh dựng lại: xoá canvas/SVG (trendline + con vật biến mất),
  // và nếu trí nhớ hết hạn thì nhện xuất phát lại từ đầu.
  if (spiderFxFrame && spiderFxFrame === spiderPatrolFrameId && spiderPatrolSymbol === symbol && $('spiderWebFx')?.isConnected) {
    spiderPatrolBars = bars;
    spiderFxMode = 'patrol';   // vòng tick tự thoát nếu mode khác 'patrol' → phải trả mode về 'patrol'
    return;
  }
  console.debug('[spider-patrol] dựng lại tuần tra', { symbol, hadMemo: !!spiderPatrolMemo, memoAgeMs: spiderPatrolMemo ? Math.round(performance.now() - spiderPatrolMemo.at) : null, mode: spiderFxMode });
  stopSpiderSignalAnimation();
  spiderPatrolBars = bars;
  spiderFxMode = 'patrol';
  spiderPatrolSymbol = symbol;
  const stage = document.querySelector('.chart-stage');
  if (!stage) return;
  let svg = $('spiderWebFx');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'spiderWebFx';
    svg.setAttribute('aria-hidden', 'true');
    stage.appendChild(svg);
  }

  // Dấu mồi chỉ xuất hiện khi nhện chạm pivot; không vẽ tơ trong chế độ tuần tra.
  const preyGlow = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  preyGlow.setAttribute('class', 'sp-pivot-anchor');
  preyGlow.setAttribute('r', '8');
  const preyCore = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  preyCore.setAttribute('r', '3.2');
  preyCore.setAttribute('fill', '#fff1a8');
  preyCore.setAttribute('stroke', '#d99a32');
  preyCore.setAttribute('stroke-width', '1.2');
  const preyTag = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  preyTag.setAttribute('class', 'sp-prey-tag');
  const tagBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  tagBg.setAttribute('x', '0'); tagBg.setAttribute('y', '-9');
  tagBg.setAttribute('width', '23'); tagBg.setAttribute('height', '15');
  tagBg.setAttribute('rx', '5');
  tagBg.setAttribute('fill', '#17212b');
  tagBg.setAttribute('stroke', '#ffd166');
  tagBg.setAttribute('stroke-width', '1');
  const tagText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  tagText.setAttribute('x', '11.5'); tagText.setAttribute('y', '2');
  tagText.setAttribute('text-anchor', 'middle');
  tagText.setAttribute('font-size', '9');
  tagText.setAttribute('font-weight', '800');
  tagText.setAttribute('fill', '#ffe39a');
  preyTag.append(tagBg, tagText);

  // Sơ đồ ZigZag mảnh, tối màu; sẽ được vẽ dần khi đi và xoá dần khi quay về.
  const patrolTrail = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  patrolTrail.setAttribute('fill','none');
  patrolTrail.setAttribute('stroke','#e6a044');
  patrolTrail.setAttribute('stroke-width','1');
  patrolTrail.setAttribute('stroke-linecap','round');
  patrolTrail.setAttribute('stroke-linejoin','round');
  patrolTrail.setAttribute('opacity','0.2');   // zigzag chỉ còn là vệt mờ làm lối đi; đặt '0' để ẩn hẳn

  // Trendline: kháng cự nối 2 đỉnh gần nhất, hỗ trợ nối 2 đáy gần nhất; nhện dệt dần tới nến hiện tại.
  const mkTrend = color => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('fill','none'); el.setAttribute('stroke',color);
    el.setAttribute('stroke-width','1.6'); el.setAttribute('stroke-linecap','round');
    el.setAttribute('stroke-dasharray','7 4'); el.style.opacity = '0';
    return el;
  };
  const TREND_OPACITY = 0.35;   // độ đậm trendline: chỉnh số này (0.2 = rất mờ, 0.9 = nổi như cũ)
  const trendSupport = mkTrend('#27c995'), trendResist = mkTrend('#f06b7e');
  const trendTag = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  trendTag.setAttribute('text-anchor','end'); trendTag.setAttribute('font-size','10'); trendTag.setAttribute('font-weight','800');
  trendTag.setAttribute('fill','#cfe3f5'); trendTag.setAttribute('stroke','#0b1220'); trendTag.setAttribute('stroke-width','3');
  trendTag.setAttribute('stroke-linejoin','round'); trendTag.setAttribute('paint-order','stroke'); trendTag.style.opacity = '0';
  // Nhãn cấu trúc thị trường HH / HL / LH / LL tại các pivot nhện đã đi qua.
  const structLabels = Array.from({length:8}, () => {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('text-anchor','middle'); t.setAttribute('font-size','10');
    t.setAttribute('font-weight','800'); t.setAttribute('stroke','#0b1220');
    t.setAttribute('stroke-width','3'); t.setAttribute('stroke-linejoin','round');
    t.setAttribute('paint-order','stroke'); t.style.opacity = '0';
    return t;
  });
  // Internal swings dùng nhãn nhỏ hơn; external giữ nguyên cỡ 10px như trước.
  const internalLabels = Array.from({length:24}, () => {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('text-anchor','middle'); t.setAttribute('font-size','7');
    t.setAttribute('font-weight','700'); t.setAttribute('stroke','#0b1220');
    t.setAttribute('stroke-width','2'); t.setAttribute('stroke-linejoin','round');
    t.setAttribute('paint-order','stroke'); t.style.opacity = '0';
    return t;
  });

  // Hiệu ứng "nạp lực" tại nến hiện tại: báo hiệu nhện sắp vẽ trendline.
  const mkCircle = (fill, stroke, width) => {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('fill', fill); c.setAttribute('stroke', stroke); c.setAttribute('stroke-width', width);
    c.setAttribute('r', '0'); c.style.opacity = '0';
    return c;
  };
  const effGlow = mkCircle('rgba(255,209,102,.18)', '#ffd166', '1.5');
  const effRing1 = mkCircle('none', '#ffd166', '2'), effRing2 = mkCircle('none', '#ffd166', '2');
  const effBurst = mkCircle('none', '#fff7d6', '2.5');
  const anchorRings = [0,1,2,3].map(() => mkCircle('none', '#ffd166', '2'));   // 4 điểm neo sắp được nối

  const spider = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  spider.setAttribute('class', 'sp-shot-spider');
  const _sp_legs = spSpiderParts(spider);
  const legs = _sp_legs.legs, tibs = _sp_legs.tibs;
  // SVG cũ làm chân mảnh (--sp-line:.55). Ẩn nó, dùng đúng bộ vẽ Canvas của Volume–RSI
  // (cùng spDrawMiniSpider, cỡ 5.2, độ dày chân của skin) để chân Pivot to bằng.
  spider.style.opacity = '0';
  svg.classList.remove('sp-sell', 'sp-realtime', 'sp-fx-fade');
  svg.replaceChildren(patrolTrail, trendSupport, trendResist, trendTag, ...structLabels, ...internalLabels, ...anchorRings, effGlow, effRing1, effRing2, effBurst, preyGlow, preyCore, preyTag, spider);
  let patrolCanvas = $('spiderPivotSpiderCanvas');
  if (!patrolCanvas) {
    patrolCanvas = document.createElement('canvas');
    patrolCanvas.id = 'spiderPivotSpiderCanvas';
    patrolCanvas.setAttribute('aria-hidden', 'true');
    patrolCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;';
  }
  stage.insertBefore(patrolCanvas, svg);
  const patrolCtx = patrolCanvas.getContext('2d');

  let lastPaintAt = 0;
  let route = [];
  let internalStructurePivots = [];
  let routeKey = '';
  let routeLength = 0;
  let segmentStarts = [];
  let routeStarted = spiderFxActiveTime();
  let trendPairCache = { key: '', v: { H: null, L: null } };
  const patrolBuiltAt = performance.now();
  let phaseIdx = 0, phaseP = 0, phaseClock = null;   // trạng thái chu trình (cộng dồn từng frame)
  let atCycleStart = false;   // vừa quay về điểm xuất phát → lúc duy nhất được đổi sang tuyến pivot mới
  let lastCoords = [];        // toạ độ hợp lệ gần nhất, dùng khi chart tạm không trả được toạ độ (đang kéo nhanh)
  // Dựng lại sau một lần stop/start (cùng mã, chưa quá 15 giây): nhận lại tuyến và tiến độ cũ.
  // 90s (trước là 15s): lần load lỗi/trống làm tuần tra dừng tới lần load kế (30s) không còn khiến nhện về lại điểm xuất phát.
  if (spiderPatrolMemo && spiderPatrolMemo.symbol === symbol && performance.now() - spiderPatrolMemo.at < 90000) {
    route = spiderPatrolMemo.route; routeKey = spiderPatrolMemo.routeKey;
    phaseIdx = spiderPatrolMemo.phaseIdx; phaseP = spiderPatrolMemo.phaseP;
  }
  const rebuildRoute = () => {
    const data = spiderPatrolBars;
    if (!Array.isArray(data) || data.length < 12) return;
    // Chỉ dùng các pivot ZigZag đã xác nhận, không lấy high/low nến đang chạy làm mồi.
    const allPivots = buildSpiderZigZagPivots(data); // External: giữ nguyên ngưỡng hiện tại.
    // Internal: nhận các nhịp nhỏ hơn bằng depth/ngưỡng ATR thấp hơn, chỉ để hiển thị.
    const internalPivots = buildSpiderZigZagPivots(data, {depth:2, backstep:1, deviationFactor:0.28});
    // Nhãn cấu trúc: so với pivot cùng loại liền trước (đỉnh: HH/LH, đáy: HL/LL).
    const lastOf = {H:null, L:null};
    allPivots.forEach(p => {
      const prev = lastOf[p.type];
      p.label = prev ? (p.type === 'H' ? (p.price > prev.price ? 'HH' : 'LH') : (p.price > prev.price ? 'HL' : 'LL')) : null;
      lastOf[p.type] = p;
    });
    const nextRoute = allPivots.slice(-8)
      .map(p => ({index:p.index, time:p.time, price:p.price, type:p.type, label:p.label}));
    const routeStart = nextRoute[0]?.index ?? 0, routeEnd = nextRoute[nextRoute.length-1]?.index ?? data.length-1;
    const externalIndexes = new Set(allPivots.map(p => p.index));
    const internalLastOf = {H:null, L:null};
    internalStructurePivots = internalPivots
      .filter(p => p.index >= routeStart && p.index <= routeEnd &&
        ![...externalIndexes].some(i => Math.abs(i-p.index) <= 2))
      .map(p => {
        const prev = internalLastOf[p.type];
        p.label = prev ? (p.type === 'H' ? (p.price > prev.price ? 'HH' : 'LH') : (p.price > prev.price ? 'HL' : 'LL')) : null;
        internalLastOf[p.type] = p;
        return p;
      })
      .filter(p => p.label)
      .slice(-internalLabels.length);
    if (nextRoute.length < 2) return;
    const key = nextRoute.map(p => [p.time,p.price,p.type].join(':')).join('|');
    // Tuyến pivot chỉ được thay ở đầu chu trình mới. Giữa chừng (nhất là lúc kéo nhanh chart làm nạp thêm
    // lịch sử, ATR đổi, pivot tính lại) thì giữ nguyên tuyến cũ để nhện không bị nhảy về điểm xuất phát.
    // Nhận tuyến mới NGAY khi: (1) có pivot mới hơn pivot cuối của tuyến hiện tại, hoặc (2) 20 giây đầu sau khi mở trang
    // (dữ liệu nến còn đang nạp thêm). Kéo chart nạp lịch sử cũ chỉ đổi pivot đầu nên vẫn phải chờ hết vòng.
    const lastNew = nextRoute[nextRoute.length - 1], lastOld = route[route.length - 1];
    const hasNewerPivot = !!lastOld && (Number(lastNew.time) > Number(lastOld.time) || (lastNew.time === lastOld.time && lastNew.type !== lastOld.type));
    const settling = performance.now() - patrolBuiltAt < 20000;
    if (key !== routeKey && (route.length === 0 || atCycleStart || hasNewerPivot || settling)) {
      routeKey = key;
      route = nextRoute;
      routeStarted = spiderFxActiveTime();
      phaseIdx = 0; phaseP = 0; phaseClock = null;
      lastCoords = [];
    }
    atCycleStart = false;
    segmentStarts = [];
    routeLength = 0;
    const stageRect = stage.getBoundingClientRect();
    const priceRect = $('priceChart').getBoundingClientRect();
    const ox = priceRect.left-stageRect.left, oy = priceRect.top-stageRect.top;
    // Chiếu time/price sang pixel; chart tạm không trả toạ độ (null/NaN) thì dùng toạ độ hợp lệ trước đó,
    // tránh nhện bị hút về mép chart hoặc dính NaN rồi đứng hình.
    const proj = (time, price, i) => {
      const rx = priceChart.timeScale().timeToCoordinate(time), ry = candleSeries.priceToCoordinate(price);
      const last = lastCoords[i];
      return {
        x: Number.isFinite(rx) ? ox + rx : (last ? last.x : ox),
        y: Number.isFinite(ry) ? oy + ry : (last ? last.y : oy)
      };
    };
    const coords = route.map((p, i) => proj(p.time, p.price, i));
    // Nối pivot cuối cùng tới giá đóng cửa của cây nến hiện tại.
    const currentBar = data[data.length - 1];
    if (currentBar && Number.isFinite(Number(currentBar.close))) {
      coords.push(proj(Number(currentBar.time), Number(currentBar.close), route.length));
    }
    lastCoords = coords.map(c => ({x:c.x, y:c.y}));
    for (let i=1;i<coords.length;i++) {
      const a=coords[i-1], b=coords[i];
      const d=Math.hypot(b.x-a.x,b.y-a.y);
      segmentStarts.push(routeLength);
      routeLength += Number.isFinite(d) ? d : 0;
    }
    route._coords = coords;
  };
  const pointAtDistance = (coords, distance) => {
    for (let i=1;i<coords.length;i++) {
      const a=coords[i-1], b=coords[i];
      const start=segmentStarts[i-1]||0;
      const len=Math.hypot(b.x-a.x,b.y-a.y);
      if (distance<=start+len || i===coords.length-1) {
        const t=len>0?Math.max(0,Math.min(1,(distance-start)/len)):1;
        return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,
          angle:Math.atan2(b.y-a.y,b.x-a.x)};
      }
    }
    return {x:coords[0].x,y:coords[0].y,angle:0};
  };
  rebuildRoute();
  const tick = now => {
    if (!svg.isConnected || spiderFxMode !== 'patrol') {
      spiderFxFrame=0;
      if (patrolCanvas.isConnected) patrolCanvas.remove();
      return;
    }
    const motionNow = spiderFxActiveTime(now);

    // Khi pan chart hoặc kéo thang giá, vẫn chiếu lại pivot từ time/price
    // sang pixel ở mỗi frame để nhện và zigzag luôn bám đúng cây nến.
    // routeStarted không đổi nên tiến độ tuần tra tiếp tục liên tục, không chạy bù.
    if (now-lastPaintAt < 33) {
      spiderPatrolFrameId=spiderFxFrame=requestAnimationFrame(tick);
      return;
    }
    lastPaintAt=now;
    rebuildRoute();
    const coords = route._coords || [];
    if (coords.length >= 2 && routeLength > 0) {
      const width=Math.max(1,stage.clientWidth), height=Math.max(1,stage.clientHeight);
      svg.setAttribute('viewBox','0 0 '+width+' '+height);
      svg.setAttribute('width',width); svg.setAttribute('height',height);

      // Chu trình: bò tới nến hiện tại (vẽ dần zigzag) → quay đầu → bò ngược (xoá dần từng đoạn)
      // → về điểm đầu → quay đầu → lặp lại. Tiến độ được cộng dồn theo từng frame (không lấy modulo
      // theo thời gian tuyệt đối) nên khi zoom/pan hay giá nến cuối đổi làm độ dài pixel thay đổi,
      // nhện không bị nhảy vị trí và không bị ngắt chu trình giữa chừng.
      const waypointCount = Math.min(route.length, coords.length - 1);
      if (waypointCount >= 1) {
        const contactMs = 360, turnMs = 420, pauseMs = 520;
        const chargeMs = 900, drawMs = 1000, holdMs = 1500;   // nạp lực → vẽ trendline → giữ trendline trước khi quay đầu
        const endIndex = coords.length - 1;
        const ang = (a, b) => Math.atan2(coords[b].y-coords[a].y, coords[b].x-coords[a].x);
        const moveMs = (a, b) => Math.max(700, Math.hypot(coords[b].x-coords[a].x, coords[b].y-coords[a].y)/24*1000) || 700;
        const ease = t => t*t*(3-2*t);

        const phases = [];
        // 1) Đi tới: vẽ dần từng đoạn zigzag
        for (let i = 1; i <= endIndex; i++) {
          phases.push({kind:'move',dir:1,fromIndex:i-1,toIndex:i,duration:moveMs(i-1,i)});
          if (i < waypointCount) phases.push({kind:'touch',dir:1,pivotIndex:i,duration:contactMs});
        }
        // 2) Tới nến hiện tại: hiệu ứng mạnh báo sắp vẽ trendline → vẽ trendline → giữ lại → quay đầu 180°
        const endA0 = ang(endIndex-1,endIndex);
        phases.push({kind:'charge',pivotIndex:endIndex,a0:endA0,duration:chargeMs});
        phases.push({kind:'draw',pivotIndex:endIndex,a0:endA0,duration:drawMs});
        phases.push({kind:'hold',pivotIndex:endIndex,a0:endA0,duration:holdMs});
        phases.push({kind:'turn',pivotIndex:endIndex,a0:endA0,duration:turnMs});
        // 3) Bò ngược: xoá dần từng đoạn zigzag
        for (let i = endIndex-1; i >= 0; i--) {
          phases.push({kind:'move',dir:-1,fromIndex:i+1,toIndex:i,duration:moveMs(i+1,i)});
          phases.push({kind:'touch',dir:-1,pivotIndex:i,duration:contactMs});
        }
        // 4) Về điểm đầu: dừng ngắn, quay đầu rồi lặp lại (không ẩn hay tạo lại nhện)
        phases.push({kind:'pause',pivotIndex:0,duration:pauseMs});
        phases.push({kind:'turn',pivotIndex:0,a0:ang(1,0),duration:turnMs});

        // Cộng dồn thời gian vào pha hiện tại, tràn sang pha kế tiếp khi hết pha.
        phaseIdx = phaseIdx % phases.length;
        if (!Number.isFinite(phaseP) || phaseP < 0) phaseP = 0;
        let remain = phaseClock == null ? 0 : Math.min(250, Math.max(0, motionNow - phaseClock));
        phaseClock = motionNow;
        for (let guard = 0; guard < phases.length * 2 + 4; guard++) {
          const need = (1 - phaseP) * phases[phaseIdx].duration;
          if (remain >= need) {
            remain -= need; phaseIdx = (phaseIdx + 1) % phases.length; phaseP = 0;
            if (phaseIdx === 0) atCycleStart = true;   // hết một vòng: lần dựng tuyến kế tiếp được nhận pivot mới
          }
          else { phaseP += remain / phases[phaseIdx].duration; break; }
        }
        const currentPhase = phases[phaseIdx], pp = phaseP;
        spiderPatrolMemo = { symbol, route, routeKey, phaseIdx, phaseP, at: performance.now() };

        let pos, angle = 0;
        const moving = currentPhase.kind === 'move' || currentPhase.kind === 'turn' || currentPhase.kind === 'charge';
        const touching = currentPhase.kind === 'touch';
        if (currentPhase.kind === 'move') {
          const from = coords[currentPhase.fromIndex], to = coords[currentPhase.toIndex];
          pos = {x:from.x+(to.x-from.x)*pp, y:from.y+(to.y-from.y)*pp};
          angle = ang(currentPhase.fromIndex, currentPhase.toIndex);
        } else {
          const at = coords[currentPhase.pivotIndex];
          pos = {x:at.x, y:at.y};
          if (currentPhase.kind === 'turn') angle = currentPhase.a0 + Math.PI * ease(pp);
          else if (currentPhase.kind === 'touch') angle = currentPhase.dir > 0
            ? ang(currentPhase.pivotIndex-1, currentPhase.pivotIndex)
            : ang(currentPhase.pivotIndex+1, currentPhase.pivotIndex);
          else if (currentPhase.pivotIndex > 0) angle = currentPhase.a0;   // charge / draw / hold ở nến hiện tại
          else angle = ang(1, 0);
        }
        // Pivot gần nhất đã chạm (dùng cho nhãn +H/+L và liên kết với nhện bắn tơ)
        const carriedPivotIndex = Math.max(0, Math.min(
          currentPhase.kind === 'move' ? currentPhase.fromIndex : currentPhase.pivotIndex, endIndex - 1));

        // Đường zigzag chỉ hiện phía sau nhện: dài ra khi bò tới, ngắn dần (bị xoá) khi bò ngược.
        let trailPoints = [];
        if (currentPhase.kind === 'move') {
          const keep = Math.min(currentPhase.fromIndex, currentPhase.toIndex);
          for (let i = 0; i <= keep; i++) trailPoints.push(coords[i]);
          trailPoints.push(pos);
        } else if (currentPhase.kind === 'touch') {
          for (let i = 0; i <= currentPhase.pivotIndex; i++) trailPoints.push(coords[i]);
        } else if (['turn','charge','draw','hold'].includes(currentPhase.kind) && currentPhase.pivotIndex > 0) {
          for (let i = 0; i <= endIndex; i++) trailPoints.push(coords[i]);   // quay đầu ở nến hiện tại: zigzag còn đủ
        }                                                                    // pause/turn ở điểm đầu: đã xoá hết
        patrolTrail.setAttribute('d',trailPoints.length>1
          ? trailPoints.map((p,i)=>(i?'L':'M')+p.x.toFixed(2)+' '+p.y.toFixed(2)).join(' ')
          : '');

        // Nhãn + trendline hiện theo vị trí x của nhện: bò tới = hiện/vẽ dài ra, quay về = bị xoá dần.
        {
          const sx = pos.x, endX = coords[endIndex].x;
          structLabels.forEach((t, i) => {
            const p = route[i], c = coords[i];
            if (!p || !p.label || !c) { t.style.opacity = '0'; return; }
            const reveal = Math.max(0, Math.min(1, (sx - c.x) / 14));
            t.textContent = p.label;
            t.setAttribute('x', c.x.toFixed(1));
            t.setAttribute('y', (c.y + (p.type === 'H' ? -9 : 17)).toFixed(1));
            t.setAttribute('fill', p.label === 'HH' || p.label === 'HL' ? '#27c995' : '#f06b7e');
            t.style.opacity = reveal.toFixed(2);
          });
          // Vẽ internal HH/HL/LH/LL nhỏ hơn, định vị trực tiếp theo time/price của pivot.
          const stageRect = stage.getBoundingClientRect();
          const priceRect = $('priceChart')?.getBoundingClientRect();
          internalLabels.forEach((t, i) => {
            const p = internalStructurePivots[i];
            if (!p || !priceRect || typeof priceChart === 'undefined' || typeof candleSeries === 'undefined') {
              t.style.opacity = '0'; return;
            }
            const x = priceChart.timeScale().timeToCoordinate(p.time);
            const y = candleSeries.priceToCoordinate(p.price);
            if (!Number.isFinite(x) || !Number.isFinite(y)) { t.style.opacity = '0'; return; }
            const localX = x + priceRect.left - stageRect.left;
            const localY = y + priceRect.top - stageRect.top;
            const reveal = Math.max(0, Math.min(1, (sx - localX) / 14));
            t.textContent = p.label;
            t.setAttribute('x', localX.toFixed(1));
            t.setAttribute('y', (localY + (p.type === 'H' ? -6 : 12)).toFixed(1));
            t.setAttribute('fill', p.label === 'HH' || p.label === 'HL' ? '#62cfa7' : '#e98a98');
            t.style.opacity = (reveal * 0.82).toFixed(2);
          });
          // Chọn 2 mỏ neo trendline HỢP LỆ (thay cho "2 pivot gần nhất" vô điều kiện):
          //  - nến giữa 2 neo không được xuyên qua đường (dung sai 0.15 ATR);
          //  - sau neo thứ 2, giá ĐÓNG CỬA không được vượt đường (đã phá thì bỏ, không vẽ đường chết);
          //  - ưu tiên cặp mới nhất; không có cặp hợp lệ thì ẩn đường.
          const computeTrendPairs = () => {
            const bars = spiderPatrolBars, out = {H:null, L:null, label:''}, meta = {};
            if (!Array.isArray(bars) || bars.length < 12) return out;
            const n = bars.length;
            let tr = 0, cnt = 0;
            for (let i = Math.max(1, n - 20); i < n; i++) {
              const h = +bars[i].high, l = +bars[i].low, pc = +bars[i-1].close;
              if ([h, l, pc].every(Number.isFinite)) { tr += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)); cnt++; }
            }
            const tol = (cnt ? tr / cnt : 0) * 0.15;
            const idxOf = t => {
              let lo = 0, hi = n - 1;
              while (lo <= hi) { const m = (lo + hi) >> 1, bt = +bars[m].time; if (bt === t) return m; if (bt < t) lo = m + 1; else hi = m - 1; }
              return -1;
            };
            ['H', 'L'].forEach(type => {
              const isH = type === 'H', pv = [];
              route.forEach((p, i) => {
                if (p.type !== type || !coords[i]) return;
                const bi = idxOf(+p.time);
                if (bi >= 0) pv.push({ ri: i, bi, price: +p.price });
              });
              for (let b = pv.length - 1; b >= 1 && !out[type]; b--) {
                for (let a = b - 1; a >= 0; a--) {
                  const A = pv[a], B = pv[b];
                  if (B.bi - A.bi < 3) continue;
                  const m = (B.price - A.price) / (B.bi - A.bi);
                  let ok = true;
                  for (let k = A.bi + 1; k < n && ok; k++) {
                    const line = A.price + m * (k - A.bi);
                    if (k < B.bi) { if (isH ? +bars[k].high > line + tol : +bars[k].low < line - tol) ok = false; }
                    else if (k > B.bi) { if (isH ? +bars[k].close > line + tol : +bars[k].close < line - tol) ok = false; }
                  }
                  if (ok) { out[type] = [A.ri, B.ri]; meta[type] = { m, now: A.price + m * (n - 1 - A.bi) }; break; }
                }
              }
            });
            // Hai đường phải tạo thành MỘT mô hình xu hướng, không vẽ cặp mâu thuẫn (kháng cự đi lên + hỗ trợ đi xuống = mở rộng, không phải xu hướng).
            const atrV = cnt ? tr / cnt : 0, close = +bars[n-1].close, flat = 0.03 * atrV;
            ['H', 'L'].forEach(t => { if (out[t] && atrV > 0 && Math.abs(meta[t].now - close) > 4 * atrV) out[t] = null; });   // quá xa giá hiện tại
            const mR = out.H ? meta.H.m : 0, mS = out.L ? meta.L.m : 0;
            if (out.H && out.L) {
              const dm = mR - mS;   // >0: khoảng cách 2 đường nở ra
              if (dm > flat) { out.H = null; out.L = null; }
              else {
                const up = v => v > flat, down = v => v < -flat;
                if (Math.abs(dm) <= flat) out.label = up(mR) ? 'Kênh tăng' : down(mR) ? 'Kênh giảm' : 'Đi ngang';
                else if (down(mR) && up(mS)) out.label = 'Tam giác cân';
                else if (up(mR) && up(mS)) out.label = 'Nêm tăng';
                else if (down(mR) && down(mS)) out.label = 'Nêm giảm';
                else if (down(mR)) out.label = 'Tam giác giảm';
                else if (up(mS)) out.label = 'Tam giác tăng';
                else out.label = 'Đi ngang';
              }
            } else if (out.L) {
              if (mS < -flat) out.L = null; else out.label = 'Xu hướng tăng';       // hỗ trợ chỉ có nghĩa khi đi lên/ngang
            } else if (out.H) {
              if (mR > flat) out.H = null; else out.label = 'Xu hướng giảm';        // kháng cự chỉ có nghĩa khi đi xuống/ngang
            }
            return out;
          };
          const tpBars = spiderPatrolBars, tpN = Array.isArray(tpBars) ? tpBars.length : 0;
          const tpKey = routeKey + '|' + tpN + '|' + (tpN ? tpBars[tpN-1].time + ':' + tpBars[tpN-1].close : '') + '|' + coords.length;
          if (trendPairCache.key !== tpKey) trendPairCache = { key: tpKey, v: computeTrendPairs() };
          const lastTwo = type => trendPairCache.v[type];
          const kind = currentPhase.kind;
          // Chế độ trendline: none (chưa vẽ) → draw (vẽ dài ra) → show (giữ nguyên) → erase (bị xoá dần theo nhện khi bò ngược)
          let mode = 'none';
          if (kind === 'draw') mode = 'draw';
          else if (kind === 'hold' || (kind === 'turn' && currentPhase.pivotIndex > 0)) mode = 'show';
          else if ((kind === 'move' || kind === 'touch') && currentPhase.dir < 0) mode = 'erase';
          const lag = 70;   // nhện đã lùi 70px thì tơ mới bị xoá → trendline lưu lại lâu hơn một chút
          const drawTrend = (el, pair) => {
            const a = pair && coords[pair[0]], b = pair && coords[pair[1]];
            if (!a || !b || !(b.x - a.x > 1) || mode === 'none') { el.style.opacity = '0'; return; }
            const m = (b.y - a.y) / (b.x - a.x);
            let xt = endX;
            if (mode === 'draw') xt = a.x + (endX - a.x) * ease(pp);
            else if (mode === 'erase') xt = Math.min(endX, sx + lag);
            if (!(xt > a.x + 1)) { el.style.opacity = '0'; return; }
            el.setAttribute('d', 'M' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + ' L' + xt.toFixed(1) + ' ' + (a.y + m * (xt - a.x)).toFixed(1));
            el.style.opacity = mode === 'draw' ? Math.min(TREND_OPACITY, pp * 5).toFixed(2) : String(TREND_OPACITY);
          };
          drawTrend(trendResist, lastTwo('H'));
          drawTrend(trendSupport, lastTwo('L'));
          // Tên mô hình ở đầu phải đường trên cùng
          const tpl = trendPairCache.v.label, hp = lastTwo('H'), lp = lastTwo('L');
          const ref = hp || lp, refA = ref && coords[ref[0]], refB = ref && coords[ref[1]];
          if (tpl && refA && refB && mode !== 'none' && refB.x > refA.x) {
            const yEnd = refA.y + (refB.y - refA.y) / (refB.x - refA.x) * (endX - refA.x);
            trendTag.textContent = tpl;
            trendTag.setAttribute('x', Math.max(40, endX - 4).toFixed(1));
            trendTag.setAttribute('y', (yEnd - 7).toFixed(1));
            trendTag.style.opacity = mode === 'draw' ? Math.min(0.9, pp).toFixed(2) : '0.9';
          } else trendTag.style.opacity = '0';

          // Hiệu ứng mạnh tại nến hiện tại: nạp lực (vòng sóng, quầng sáng, 4 điểm neo nhấp nháy) rồi nổ tia lúc bắt đầu vẽ.
          const charging = kind === 'charge', drawing = kind === 'draw';
          const setCircle = (el, cx, cy, r, op) => {
            el.setAttribute('cx', cx.toFixed(1)); el.setAttribute('cy', cy.toFixed(1));
            el.setAttribute('r', Math.max(0, r).toFixed(1));
            el.style.opacity = Math.max(0, Math.min(1, op)).toFixed(2);
          };
          if (charging) {
            const e = ease(pp);
            setCircle(effGlow, pos.x, pos.y, 10 + 24 * e + Math.sin(now / 45) * 2.5, 0.35 + 0.5 * e);
            [effRing1, effRing2].forEach((rg, k) => { const t = (pp * 2.2 + k * 0.5) % 1; setCircle(rg, pos.x, pos.y, 6 + 44 * t, (1 - t) * 0.95); });
            effBurst.style.opacity = '0';
          } else if (drawing) {
            setCircle(effGlow, pos.x, pos.y, 8 + 34 * (1 - pp), 0.7 * (1 - pp));
            setCircle(effBurst, pos.x, pos.y, 10 + 70 * pp, 1 - pp);
            effRing1.style.opacity = '0'; effRing2.style.opacity = '0';
          } else {
            effGlow.style.opacity = '0'; effRing1.style.opacity = '0'; effRing2.style.opacity = '0'; effBurst.style.opacity = '0';
          }
          const anchors = [...(lastTwo('H') || []), ...(lastTwo('L') || [])];
          anchorRings.forEach((rg, i) => {
            const idx = anchors[i], c = idx != null ? coords[idx] : null;
            if (!c || !(charging || drawing)) { rg.style.opacity = '0'; return; }
            rg.setAttribute('stroke', route[idx]?.type === 'H' ? '#f06b7e' : '#27c995');
            setCircle(rg, c.x, c.y, 7 + 3 * Math.sin(now / 55), charging ? 0.35 + 0.65 * ease(pp) : 1 - pp);
          });
        }

        const pivot=route[Math.min(carriedPivotIndex,route.length-1)];
        const prey=pivot?.type==='H'?'+H':'+L';
        const targetPoint=coords[Math.min(carriedPivotIndex,coords.length-1)];
        // Vẽ bằng Canvas giống nhện Volume–RSI: cùng cỡ 5.2, nhịp chân now/95, cùng bob.
        {
          const dpr=Math.max(1,Math.min(2,window.devicePixelRatio||1));
          const cw=Math.round(width*dpr), ch=Math.round(height*dpr);
          if (patrolCanvas.width!==cw || patrolCanvas.height!==ch) { patrolCanvas.width=cw; patrolCanvas.height=ch; }
          patrolCtx.setTransform(dpr,0,0,dpr,0,0);
          patrolCtx.clearRect(0,0,width,height);
          const bob=moving?Math.sin(now/75)*.85:Math.sin(now/180)*.3;
          const charge=currentPhase.kind==='charge';
          const jx=charge?Math.sin(now/22)*1.3*ease(pp):0;   // rung nhẹ khi nạp lực
          spDrawMiniSpider(patrolCtx,pos.x+jx,pos.y+bob,5.2,'#2dd4bf',now/(charge?40:95),angle);
        }

        preyGlow.setAttribute('cx',targetPoint.x);
        preyGlow.setAttribute('cy',targetPoint.y);
        preyCore.setAttribute('cx',targetPoint.x);
        preyCore.setAttribute('cy',targetPoint.y);
        preyGlow.style.opacity=touching?'1':'0';
        preyCore.style.opacity=touching?'1':'0';
        preyGlow.classList.toggle('sp-anchor-hit',touching);
        tagText.textContent=prey;
        preyTag.setAttribute('transform','translate('+(pos.x+7)+' '+(pos.y-10)+')');
        preyTag.style.opacity='1';
        spiderSharedLink={
          active:true,symbol,phase:touching?'target':'carry',
          progress:carriedPivotIndex/(Math.max(1,waypointCount-1)),
          prey
        };
      }
    }
    spiderPatrolFrameId=spiderFxFrame=requestAnimationFrame(tick);
  };
  spiderPatrolFrameId=spiderFxFrame=requestAnimationFrame(tick);
}

function buildSpiderZigZagPivots(bars, options = {}) {
  if (!Array.isArray(bars) || bars.length < 12) return [];
  const depth = Number.isInteger(options.depth) ? Math.max(2, options.depth) : 4;
  const backstep = Number.isInteger(options.backstep) ? Math.max(1, options.backstep) : 3;
  const deviationFactor = Number.isFinite(Number(options.deviationFactor)) ? Number(options.deviationFactor) : 0.85;
  let atrSum = 0, atrCount = 0;
  for (let i = 1; i < bars.length; i++) {
    const h = Number(bars[i]?.high), l = Number(bars[i]?.low), pc = Number(bars[i-1]?.close);
    if (![h,l,pc].every(Number.isFinite)) continue;
    atrSum += Math.max(h-l, Math.abs(h-pc), Math.abs(l-pc));
    atrCount++;
  }
  const atr = atrCount ? atrSum / atrCount : 0;
  const lastClose = Math.abs(Number(bars[bars.length-1]?.close) || 0);
  const deviation = Math.max(atr * deviationFactor, lastClose * 0.00008);
  const candidates = [];
  for (let i = depth; i < bars.length - depth; i++) {
    const high = Number(bars[i]?.high), low = Number(bars[i]?.low);
    if (!(high > 0) || !(low > 0)) continue;
    let isHigh = true, isLow = true;
    for (let k = i-depth; k <= i+depth; k++) {
      if (k === i) continue;
      if (Number(bars[k]?.high) > high) isHigh = false;
      if (Number(bars[k]?.low) < low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh && isLow) {
      const close = Number(bars[i]?.close);
      if (Number.isFinite(close) && Math.abs(high-close) >= Math.abs(close-low)) isLow = false;
      else isHigh = false;
    }
    if (isHigh) candidates.push({ index:i, time:Number(bars[i].time), price:high, type:'H' });
    else if (isLow) candidates.push({ index:i, time:Number(bars[i].time), price:low, type:'L' });
  }
  const pivots = [];
  for (const point of candidates) {
    const last = pivots[pivots.length-1];
    if (!last) { pivots.push(point); continue; }
    if (point.type === last.type) {
      if ((point.type === 'H' && point.price > last.price) || (point.type === 'L' && point.price < last.price)) pivots[pivots.length-1] = point;
      continue;
    }
    if (point.index - last.index < backstep || Math.abs(point.price-last.price) < deviation) continue;
    pivots.push(point);
  }
  return pivots;
}

function animateSpiderSignalCarry(signal, bars, rsiData, onComplete = null, repeat = true) {
  if (!spiderPivotAllowed()) { stopSpiderSignalAnimation(); return; }
  spiderFxLastSignal = signal;
  spiderFxLastBars = bars;
  spiderFxLastRsi = rsiData;
  const panel = $('spiderScanner');
  const stage = document.querySelector('.chart-stage');
  const t1 = Number(signal?.time1), t2 = Number(signal?.time2);
  const p1Value = Number(signal?.price1), p2Value = Number(signal?.price2);
  const isBull = String(signal?.direction || '').toUpperCase() === 'BUY';
  if (!stage || !(t1 > 0) || !(t2 > t1) ||
      ![p1Value, p2Value].every(v => Number.isFinite(v) && v > 0)) {
    if (typeof onComplete === 'function') onComplete();
    return;
  }

  // Dùng đúng hai pivot giá mà đường phân kỳ trên chart nến đang sử dụng.
  const snapped1 = snapPriceTime(t1, p1Value, isBull, bars);
  const snapped2 = snapPriceTime(t2, p2Value, isBull, bars);
  const pivot1Time = snapped2 > snapped1 ? snapped1 : nearestTime(t1, bars);
  const pivot2Time = snapped2 > snapped1 ? snapped2 : nearestTime(t2, bars);
  if (!(pivot2Time > pivot1Time)) { if (typeof onComplete === 'function') onComplete(); return; }

  const getPivotPoints = () => {
    // Tính lại tọa độ mỗi frame để nhện neo theo nến khi pan/zoom/kéo thang giá.
    const x1 = priceChart.timeScale().timeToCoordinate(pivot1Time);
    const y1 = candleSeries.priceToCoordinate(p1Value);
    const x2 = priceChart.timeScale().timeToCoordinate(pivot2Time);
    const y2 = candleSeries.priceToCoordinate(p2Value);
    if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
    const stageRect = stage.getBoundingClientRect();
    const priceRect = $('priceChart').getBoundingClientRect();
    return {
      p1: { x: priceRect.left - stageRect.left + x1, y: priceRect.top - stageRect.top + y1 },
      p2: { x: priceRect.left - stageRect.left + x2, y: priceRect.top - stageRect.top + y2 },
      width: Math.max(1, stage.clientWidth),
      height: Math.max(1, stage.clientHeight)
    };
  };
  const initial = getPivotPoints();
  if (!initial) { if (typeof onComplete === 'function') onComplete(); return; }

  let svg = $('spiderWebFx');
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'spiderWebFx';
    svg.setAttribute('aria-hidden', 'true');
    stage.appendChild(svg);
  }
  if (spiderFxFrame) cancelAnimationFrame(spiderFxFrame);
  // Nhện Pivot dùng chung renderer Canvas với nhện Volume–RSI để chân có cùng
  // độ dài, khớp chân và nhịp bò; SVG chỉ giữ tơ, điểm neo và hiệu ứng chạm pivot.
  let pivotSpiderCanvas = $('spiderPivotSpiderCanvas');
  if (!pivotSpiderCanvas) {
    pivotSpiderCanvas = document.createElement('canvas');
    pivotSpiderCanvas.id = 'spiderPivotSpiderCanvas';
    pivotSpiderCanvas.setAttribute('aria-hidden', 'true');
    pivotSpiderCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;';
    stage.insertBefore(pivotSpiderCanvas, svg);
  } else if (pivotSpiderCanvas.parentElement !== stage) {
    stage.insertBefore(pivotSpiderCanvas, svg);
  }
  const pivotSpiderCtx = pivotSpiderCanvas.getContext('2d');
  svg.classList.remove('sp-fx-fade');
  svg.classList.toggle('sp-sell', !isBull);
  const isRealtime = String(signal.signal_type || '').toUpperCase() === 'RT';
  svg.classList.toggle('sp-realtime', isRealtime);

  const silk = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  silk.setAttribute('class', 'sp-silk-shot');
  const anchor = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  anchor.setAttribute('class', 'sp-pivot-anchor');
  anchor.setAttribute('r', '4');
  const spider = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  spider.setAttribute('class', 'sp-shot-spider');
  // Chỉ ẩn hình SVG cũ của Pivot; Canvas phía dưới là nhện đang hiển thị.
  spider.style.opacity = '0';
  const _sp_shotLegs = spSpiderParts(spider);
  const shotLegs = _sp_shotLegs.legs, shotTibs = _sp_shotLegs.tibs;
  const zigzagPivots = buildSpiderZigZagPivots(bars);
  const memoryGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  memoryGroup.setAttribute('class', 'sp-memory-group');
  // Tạo sẵn tối đa 4 đường ký ức, tái sử dụng mỗi frame thay vì tạo/xóa DOM liên tục.
  const memoryPaths = Array.from({length:4}, () => {
    const path = document.createElementNS('http://www.w3.org/2000/svg','path');
    path.setAttribute('class','sp-memory-silk');
    memoryGroup.appendChild(path);
    return path;
  });
  const spinner = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  spinner.setAttribute('class', 'sp-silk-flash');
  spinner.setAttribute('r', '2');
  const pulse = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  pulse.setAttribute('class', 'sp-confirm-pulse');
  pulse.setAttribute('r', '5');

  // Đánh dấu pivot ZigZag mà nhện vừa chạm và nhãn con mồi +H / +L.
  const preyGlow = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  preyGlow.setAttribute('r', '9');
  preyGlow.setAttribute('fill', 'none');
  preyGlow.setAttribute('stroke', '#ffd166');
  preyGlow.setAttribute('stroke-width', '2');
  preyGlow.setAttribute('class', 'sp-prey-glow');
  const preyCore = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  preyCore.setAttribute('r', '3.2');
  preyCore.setAttribute('fill', '#fff1a8');
  preyCore.setAttribute('stroke', '#d99a32');
  preyCore.setAttribute('stroke-width', '1.2');
  const preyTag = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  preyTag.setAttribute('class', 'sp-prey-tag');
  const preyTagBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  preyTagBg.setAttribute('x', '0'); preyTagBg.setAttribute('y', '-9');
  preyTagBg.setAttribute('width', '23'); preyTagBg.setAttribute('height', '15');
  preyTagBg.setAttribute('rx', '5');
  preyTagBg.setAttribute('fill', '#17212b');
  preyTagBg.setAttribute('stroke', '#ffd166');
  preyTagBg.setAttribute('stroke-width', '1');
  const preyTagText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  preyTagText.setAttribute('x', '11.5'); preyTagText.setAttribute('y', '2');
  preyTagText.setAttribute('text-anchor', 'middle');
  preyTagText.setAttribute('font-size', '9');
  preyTagText.setAttribute('font-weight', '800');
  preyTagText.setAttribute('fill', '#ffe39a');
  preyTag.append(preyTagBg, preyTagText);
  svg.replaceChildren(memoryGroup, silk, preyGlow, preyCore, anchor, spider, preyTag, spinner, pulse);

  const initialLength = Math.hypot(initial.p2.x - initial.p1.x, initial.p2.y - initial.p1.y);
  if (initialLength < 4) { if (typeof onComplete === 'function') onComplete(); return; }
  const strength = 0.5;
  const duration = Math.min(1650, Math.max(720, initialLength * (3.45 - strength * 0.9)));
  const observe = 850;
  // Chọn điểm xuất phát theo kích thước nến tại P1 để nhện không che thân nến.
  const pivotBarIndex = bars.reduce((best, b, i) => Math.abs(Number(b.time) - pivot1Time) < Math.abs(Number(bars[best]?.time) - pivot1Time) ? i : best, 0);
  const pivotBar = bars[pivotBarIndex];
  const p1x = priceChart.timeScale().timeToCoordinate(pivot1Time);
  const p2x = priceChart.timeScale().timeToCoordinate(pivot2Time);
  const candleStep = Math.max(7, Number.isFinite(p1x) && Number.isFinite(p2x) ? Math.abs(p2x-p1x) / Math.max(1, Math.abs(bars.findIndex(b => Number(b.time) === pivot2Time)-pivotBarIndex)) : 8);
  const highY = pivotBar ? candleSeries.priceToCoordinate(Number(pivotBar.high)) : null;
  const lowY = pivotBar ? candleSeries.priceToCoordinate(Number(pivotBar.low)) : null;
  const candleHeight = Number.isFinite(highY) && Number.isFinite(lowY) ? Math.max(7, Math.abs(lowY-highY)) : candleStep;
  // Nhện chỉ tuần tra tới pivot ZigZag đã xác nhận, không chọn high/low nến ngẫu nhiên.
  const makeRoamPath = () => {
    const stageRect = stage.getBoundingClientRect();
    const priceRect = $('priceChart').getBoundingClientRect();
    const ox = priceRect.left - stageRect.left;
    const oy = priceRect.top - stageRect.top;
    const minGap = 5;
    const maxGap = Math.min(60, Math.max(12, Math.floor(bars.length * 0.3)));
    const candidates = zigzagPivots.filter(p => {
      const gap = Math.abs(p.index - pivotBarIndex);
      if (gap < minGap || gap > maxGap) return false;
      const x = priceChart.timeScale().timeToCoordinate(p.time);
      const y = candleSeries.priceToCoordinate(p.price);
      return Number.isFinite(x) && Number.isFinite(y)
        && ox + x >= 5 && ox + x <= stage.clientWidth - 5
        && oy + y >= 5 && oy + y <= stage.clientHeight - 5;
    });
    if (!candidates.length) {
      const nearest = zigzagPivots.filter(p => Math.abs(p.index-pivotBarIndex) >= 3)
        .sort((a,b) => Math.abs(a.index-pivotBarIndex)-Math.abs(b.index-pivotBarIndex))[0];
      if (!nearest) return { offset:{x:0,y:0}, bend:0, target:null };
      const x = priceChart.timeScale().timeToCoordinate(nearest.time);
      const y = candleSeries.priceToCoordinate(nearest.price);
      return { offset:{x:ox+x-initial.p1.x,y:oy+y-initial.p1.y}, bend:0, target:nearest };
    }
    const target = candidates[Math.floor(Math.random() * candidates.length)];
    const x = priceChart.timeScale().timeToCoordinate(target.time);
    const y = candleSeries.priceToCoordinate(target.price);
    const offset = { x:ox+x-initial.p1.x, y:oy+y-initial.p1.y };
    const bend = (Math.random() < 0.5 ? -1 : 1) * Math.min(candleStep * 2.2, Math.hypot(offset.x,offset.y) * 0.18);
    return { offset, bend, target };
  };
  let roamPath = makeRoamPath();
  let roamCycle = 0;
  // Nhện bò chậm, có cảm giác tuần tra thay vì lướt nhanh giữa hai điểm.
  const crawl = Math.max(1800, Math.min(3200, 1750 + candleStep * 24));
  const retreat = 2100;
  const returnToPivot = 2300;
  const repeatCycle = retreat + returnToPivot + duration;
  const firstCycle = observe + crawl + duration;
  const started = spiderFxActiveTime();
  let lastPaintAt = 0;
  const tick = now => {
    if (!svg.isConnected) {
      spiderFxFrame = 0;
      if (pivotSpiderCanvas?.isConnected) pivotSpiderCanvas.remove();
      return;
    }
    // Giới hạn animation 30 FPS: giảm tải CPU trên điện thoại, không tạo thêm timer.
    if (now - lastPaintAt < 33) {
      spiderFxFrame = requestAnimationFrame(tick);
      return;
    }
    lastPaintAt = now;
    const points = getPivotPoints();
    if (points) {
      const { p1, p2, width, height } = points;
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const length = Math.hypot(dx, dy);
      if (length >= 4) {
        svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
        svg.setAttribute('width', width);
        svg.setAttribute('height', height);
        const ux = dx / length, uy = dy / length;
        const elapsed = spiderFxActiveTime(now) - started;
        const repeating = elapsed >= firstCycle;
        const cycleIndex = repeating ? Math.floor((elapsed - firstCycle) / repeatCycle) + 1 : 0;
        if (cycleIndex !== roamCycle) {
          roamCycle = cycleIndex;
          roamPath = makeRoamPath();
        }
        // Lấy lại tọa độ pivot đích ở MỖI frame để nhện kết thúc đúng trên đỉnh/đáy,
        // kể cả khi chart pan/zoom hoặc thang giá thay đổi trong lúc animation chạy.
        const stageRectTarget = stage.getBoundingClientRect();
        const priceRectTarget = $('priceChart').getBoundingClientRect();
        const targetX = roamPath.target ? priceChart.timeScale().timeToCoordinate(roamPath.target.time) : null;
        const targetY = roamPath.target ? candleSeries.priceToCoordinate(roamPath.target.price) : null;
        const roamOffset = Number.isFinite(targetX) && Number.isFinite(targetY)
          ? { x:priceRectTarget.left-stageRectTarget.left+targetX-p1.x,
              y:priceRectTarget.top-stageRectTarget.top+targetY-p1.y }
          : { x:0, y:0 };
        const loopPhase = repeating ? (elapsed - firstCycle) % repeatCycle : 0;
        const phase = repeating ? firstCycle + loopPhase : elapsed;
        const observing = !repeating && phase < observe;
        const crawling = !repeating && phase >= observe && phase < observe + crawl;
        const fireStart = observe + crawl;
        const initialFiring = !repeating && phase >= fireStart && phase < firstCycle;
        const retreating = repeating && loopPhase < retreat;
        const returning = repeating && loopPhase >= retreat && loopPhase < retreat + returnToPivot;
        const firing = initialFiring || (repeating && loopPhase >= retreat + returnToPivot);
        const progress = repeating
          ? (loopPhase < retreat + returnToPivot ? 1 : Math.min(1, (loopPhase - retreat - returnToPivot) / duration))
          : (phase < fireStart ? 0 : Math.min(1, (phase - fireStart) / duration));
        const crawlProgress = crawling ? Math.max(0, Math.min(1, (phase - observe) / crawl)) : (observing ? 0 : 1);
        let offsetFactor = observing ? 1 : (crawling ? 1 - crawlProgress : 0);
        if (retreating) offsetFactor = Math.max(0, Math.min(1, loopPhase / retreat));
        if (returning) offsetFactor = 1 - Math.max(0, Math.min(1, (loopPhase - retreat) / returnToPivot));
        // Quỹ đạo cong ngẫu nhiên: mỗi vòng có hướng, khoảng cách và độ uốn khác nhau.
        const pathProgress = crawling ? crawlProgress : (retreating ? loopPhase / retreat : (returning ? 1 - (loopPhase - retreat) / returnToPivot : 0));
        const bendAmount = (crawling || retreating || returning) ? Math.sin(Math.max(0, Math.min(1, pathProgress)) * Math.PI) * roamPath.bend : 0;
        const roamLength = Math.hypot(roamOffset.x, roamOffset.y) || 1;
        const perpX = -roamOffset.y / roamLength, perpY = roamOffset.x / roamLength;
        const spiderX = p1.x + roamOffset.x * offsetFactor + perpX * bendAmount;
        const spiderY = p1.y + roamOffset.y * offsetFactor + perpY * bendAmount;
        // Các sợi tơ mờ ghi nhớ tối đa 4 cặp pivot đã phát trước đó.
        const stageRectNow = stage.getBoundingClientRect();
        const priceRectNow = $('priceChart').getBoundingClientRect();
        const priceOx = priceRectNow.left - stageRectNow.left;
        const priceOy = priceRectNow.top - stageRectNow.top;
        const memories = spiderFxMemories.slice(-4);
        for (let index = 0; index < memoryPaths.length; index++) {
          const path = memoryPaths[index];
          const mem = memories[index];
          if (!mem) {
            path.setAttribute('d', '');
            path.style.opacity = '0';
            continue;
          }
          const mx1 = priceChart.timeScale().timeToCoordinate(mem.time1);
          const my1 = candleSeries.priceToCoordinate(mem.price1);
          const mx2 = priceChart.timeScale().timeToCoordinate(mem.time2);
          const my2 = candleSeries.priceToCoordinate(mem.price2);
          if (![mx1,my1,mx2,my2].every(Number.isFinite)) {
            path.setAttribute('d', '');
            path.style.opacity = '0';
            continue;
          }
          path.setAttribute('d','M '+(priceOx+mx1)+' '+(priceOy+my1)+' L '+(priceOx+mx2)+' '+(priceOy+my2));
          path.style.opacity = String(0.07 + (index + 1) * 0.025);
        }
        const startX = p1.x + ux * 5, startY = p1.y + uy * 5;
        const tipX = p1.x + ux * (5 + (length - 5) * progress);
        const tipY = p1.y + uy * (5 + (length - 5) * progress);
        // Chỉ bắn tơ sau khi nhện đã bò từ điểm ngẫu nhiên quay về P1.
        silk.setAttribute('d', firing || phase >= fireStart + duration ? 'M ' + startX + ' ' + startY + ' L ' + tipX + ' ' + tipY : '');
        silk.style.strokeWidth = isRealtime ? '3.1' : '2.5';
        silk.style.strokeDasharray = firing ? (isRealtime ? '9 3' : '5 2') : 'none';
        silk.style.opacity = observing || crawling ? '0' : '1';
        // Kiểu bắn do người dùng chọn (hoặc theo con vật): tơ nhện / nước / laser / lửa / bong bóng
        const shotType = spShotType();
        const customShot = spApplySilkStyle(silk, shotType, firing, isRealtime, phase >= fireStart + duration);
        anchor.setAttribute('cx', p2.x);
        anchor.setAttribute('cy', p2.y);
        spinner.setAttribute('cx', tipX);
        spinner.setAttribute('cy', tipY);
        spinner.style.opacity = firing && !customShot ? String(1 - progress * .25) : '0';
        anchor.style.opacity = phase >= fireStart + duration ? '1' : '.28';
        const pulseAge = phase - fireStart - duration;
        pulse.setAttribute('cx', p2.x); pulse.setAttribute('cy', p2.y);
        pulse.setAttribute('r', String(6 + Math.max(0, pulseAge) / 17));
        pulse.style.strokeWidth = isRealtime ? '2.4' : '1.8';
        pulse.style.opacity = pulseAge >= 0 && pulseAge < 520 ? String(0.95 * (1 - pulseAge / 520)) : '0';
        // Nhện quan sát pivot trước, sau đó bắn tơ; chân và đầu luôn chuyển động.
        const moving = observing || crawling || retreating || returning;
        const legPhase = now / (moving ? 75 : 105);
        const baseAngle = Math.atan2(dy, dx);
        // Quan sát: xoay rõ về phía pivot 2 và nhích quanh P1; bắn tơ: thân hướng theo sợi tơ.
        const faceTargetX = retreating ? p1.x + roamOffset.x : p1.x;
        const faceTargetY = retreating ? p1.y + roamOffset.y : p1.y;
        const turn = moving ? Math.atan2(faceTargetY - spiderY, faceTargetX - spiderX) - baseAngle : Math.sin(now / 310) * 0.22;
        const scoutX = observing ? Math.cos(now / 330) * 1.2 : 0;
        const scoutY = observing ? Math.sin(now / 330) * 1.2 : 0;
        const moveProgress = crawling ? crawlProgress : (retreating ? loopPhase / retreat : (returning ? (loopPhase-retreat) / returnToPivot : 0));
        const bob = moving ? Math.sin(moveProgress * Math.PI * 10) * 1.1 : 0;
        const displayX = spiderX + (observing ? roamOffset.x * 0 + scoutX : 0);
        const displayY = spiderY + (observing ? scoutY : bob);
        // Đồng bộ nhện Radar theo đúng tiến trình của nhện trên biểu đồ.
        const linkProgress = crawling ? (1 - crawlProgress) / 1
          : retreating ? Math.max(0, Math.min(1, loopPhase / retreat))
          : returning ? 1 - Math.max(0, Math.min(1, (loopPhase - retreat) / returnToPivot))
          : observing ? 1 : 0;
        spiderSharedLink = {
          active: !!roamPath.target && Number.isFinite(targetX) && Number.isFinite(targetY),
          symbol: String(signal.symbol || '').toUpperCase(),
          phase: observing ? 'target' : crawling || returning ? 'carry' : retreating ? 'approach' : firing ? 'web' : 'idle',
          progress: linkProgress,
          prey: roamPath.target ? (roamPath.target.type === 'H' ? '+H' : '+L') : ''
        };
        const targetStageX = priceOx + (Number.isFinite(targetX) ? targetX : 0);
        const targetStageY = priceOy + (Number.isFinite(targetY) ? targetY : 0);
        const hasTarget = !!roamPath.target && Number.isFinite(targetX) && Number.isFinite(targetY);
        const targetIsHigh = roamPath.target?.type === 'H';
        const targetLabel = targetIsHigh ? '+H' : '+L';
        // Vòng sáng xuất hiện khi nhện chạm pivot; nhãn đi theo nhện suốt hành trình mang mồi về P1.
        preyGlow.setAttribute('cx', targetStageX);
        preyGlow.setAttribute('cy', targetStageY);
        preyCore.setAttribute('cx', targetStageX);
        preyCore.setAttribute('cy', targetStageY);
        // Chỉ bật highlight ở đoạn cuối khi nhện thực sự bò tới pivot ZHigh/ZLow.
        const touchingTarget = retreating && loopPhase >= retreat - 220;
        preyGlow.style.opacity = hasTarget && touchingTarget ? '1' : '0';
        preyCore.style.opacity = hasTarget && touchingTarget ? '1' : '0';
        preyTagText.textContent = targetLabel;
        preyTag.setAttribute('transform', 'translate(' + (displayX + 7) + ' ' + (displayY - 10) + ')');
        preyTag.style.opacity = hasTarget && (crawling || returning) ? '1' : '0';
        const spiderDrawX = displayX + Math.sin(now / 95) * .35;
        const spiderDrawY = displayY + Math.cos(now / 110) * .3;
        const spiderHeading = baseAngle + turn;
        spider.setAttribute('transform', 'translate(' + spiderDrawX + ' ' + spiderDrawY + ') rotate(' + (spiderHeading * 180 / Math.PI) + ') scale(' + (observing ? '1.12' : (crawling ? '1.02' : '.94')) + ')');
        if (pivotSpiderCtx && pivotSpiderCanvas) {
          const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
          const cw = Math.max(1, Math.round(width * dpr)), ch = Math.max(1, Math.round(height * dpr));
          if (pivotSpiderCanvas.width !== cw || pivotSpiderCanvas.height !== ch) {
            pivotSpiderCanvas.width = cw;
            pivotSpiderCanvas.height = ch;
          }
          pivotSpiderCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          pivotSpiderCtx.clearRect(0, 0, width, height);
          pivotSpiderCtx.save();
          pivotSpiderCtx.globalAlpha = observing ? 1 : (crawling ? 1 : 0.94);
          // Dùng nguyên cách vẽ của Volume–RSI: cùng tỷ lệ, nhịp chân và skin.
          spDrawMiniSpider(
            pivotSpiderCtx, spiderDrawX, spiderDrawY, 5.2,
            isBull ? '#60a5fa' : '#fb7185',
            now / 95, spiderHeading
          );
          if (customShot) {
            const burst = !repeating && phase >= fireStart + duration ? phase - fireStart - duration : -1;
            spDrawShotFx(pivotSpiderCtx, shotType, startX, startY, tipX, tipY, now, firing, burst, p2.x, p2.y);
          }
          pivotSpiderCtx.restore();
        }
      }
    }
    if (!repeat && spiderFxActiveTime(now) - started >= firstCycle) {
      spiderFxFrame = 0;
      spiderSharedLink = { active:false, symbol:String(signal.symbol || '').toUpperCase(), phase:'idle', progress:0, prey:'' };
      const memKey = [signal.symbol || '', signal.timeframe || '', pivot1Time, pivot2Time].join('|');
      if (!spiderFxMemories.some(m => m.key === memKey)) {
        spiderFxMemories.push({ key: memKey, time1: pivot1Time, time2: pivot2Time, price1: p1Value, price2: p2Value });
        if (spiderFxMemories.length > 4) spiderFxMemories.shift();
      }
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    spiderFxFrame = requestAnimationFrame(tick);
  };
  spiderFxFrame = requestAnimationFrame(tick);
}
let spiderFxQueue = [];
let spiderFxQueueRunning = false;
function runSpiderSignalQueue() {
  if (spiderFxQueueRunning || !spiderFxQueue.length) return;
  spiderFxQueueRunning = true;
  const next = () => {
    const item = spiderFxQueue.shift();
    if (!item) {
      spiderFxQueueRunning = false;
      return;
    }
    const isLast = spiderFxQueue.length === 0;
    animateSpiderSignalCarry(item.signal, item.bars, item.rsiData, () => {
      if (isLast) {
        spiderFxQueueRunning = false;
        // Giữ cặp mới nhất bắn lặp liên tục sau khi toàn bộ cặp đã chạy qua.
        animateSpiderSignalCarry(item.signal, item.bars, item.rsiData, null, true);
      } else {
        next();
      }
    }, false);
  };
  next();
}
function queueSpiderSignalAnimation(signals, bars, rsiData) {
  const activeSymbol = String($('symbol').value || '').toUpperCase();
  const candidates = (Array.isArray(signals) ? signals : []).filter(signal =>
    signal && String(signal.symbol || activeSymbol).toUpperCase() === activeSymbol &&
    Number(signal.time1) > 0 && Number(signal.time2) > Number(signal.time1) &&
    Number.isFinite(Number(signal.rsi1)) && Number.isFinite(Number(signal.rsi2)) &&
    Number(signal.rsi1) >= 0 && Number(signal.rsi1) <= 100 &&
    Number(signal.rsi2) >= 0 && Number(signal.rsi2) <= 100 &&
    Number(signal.price1) > 0 && Number(signal.price2) > 0
  );
  // Một cặp pivot là một sự kiện duy nhất; thay đổi RT/HIST hay direction
  // không được phép làm animation bắn lại từ cùng P1.
  const keyOf = signal => [
    signal.symbol || $('symbol').value, signal.timeframe || $('tf').value,
    Number(signal.time1), Number(signal.time2)
  ].join('|');
  let fresh;
  if (!spiderFxPrimed) {
    spiderFxPrimed = true;
    fresh = candidates.filter(signal => !spiderFxSeen.has(keyOf(signal)));
  } else {
    fresh = candidates.filter(signal => !spiderFxSeen.has(keyOf(signal)));
  }
  candidates.forEach(signal => spiderFxSeen.add(keyOf(signal)));
  if (!fresh.length) return;
  fresh.sort((a, b) => {
    const time = signal => Number(signal.signal_time || signal.time2 || 0);
    const rt = signal => String(signal.signal_type || '').toUpperCase() === 'RT' ? 1 : 0;
    return (time(a) - time(b)) || (rt(a) - rt(b));
  });
  // Mỗi cặp pivot đều được phát một lượt; RT nằm cuối để được ưu tiên,
  // sau đó cặp mới nhất tiếp tục bắn lặp liên tục.
  fresh.forEach(signal => spiderFxQueue.push({signal, bars, rsiData}));
  runSpiderSignalQueue();
  if (spiderFxSeen.size > 500) spiderFxSeen = new Set([...spiderFxSeen].slice(-250));
}

// ===== Nhện Entry -> năng lượng lan toả khi kéo chart / thang giá =====
const SP_ENERGY_IDLE_MS = 180;   // đứng tay quá thời gian này thì nhện hiện lại
const spEnergy = {
  down: false, active: false, x: 0, y: 0,
  lastMove: 0, level: 0, speed: 0, raf: 0, last: 0, lastRedraw: 0, cv: null
};

(function spEnergyStyle() {
  // Tắt kiểu "lõi năng lượng" cũ (nó giữ nhện bị ẩn khi đứng tay mà chưa thả).
  spDragAnimationStyleReady = true;
  const style = document.createElement('style');
  style.id = 'sp-entry-energy-style';
  style.textContent = `
    #spiderTradeFx .st-drag-orb { display:none; }
    .chart-stage.sp-energy-on #spiderTradeFx .st-spider .st-sp-body,
    .chart-stage.sp-energy-on #spiderTradeFx .st-spider .st-halo { opacity:calc(1 - var(--sp-energy, 0)) !important; }
  `;
  document.head.appendChild(style);
})();

function spEnergyBegin(x, y, target) {
  if (!target?.closest?.('#priceChart, #rsiChart')) return;
  spEnergy.down = true;
  spEnergy.x = x; spEnergy.y = y;
}
function spEnergyMove(x, y) {
  if (!spEnergy.down) return;
  const d = Math.hypot(x - spEnergy.x, y - spEnergy.y);
  if (d < 3) return;                       // bỏ qua chạm nhẹ / rung tay
  spEnergy.x = x; spEnergy.y = y;
  spEnergy.speed = Math.min(1, spEnergy.speed * 0.6 + d / 30);
  spEnergy.lastMove = performance.now();
  spEnergy.active = true;
  if (!spEnergy.raf) {
    spEnergy.last = performance.now();
    spEnergy.raf = requestAnimationFrame(spEnergyTick);
  }
}
function spEnergyEnd() {
  spEnergy.down = false;
  spEnergy.lastMove = 0;
}

// Chuột dùng pointer events; cảm ứng dùng touch events vì trên điện thoại
// pointercancel thường bắn ngay khi bắt đầu pan, làm hiệu ứng tắt sớm.
document.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button === 0) spEnergyBegin(e.clientX, e.clientY, e.target);
}, true);
document.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') spEnergyMove(e.clientX, e.clientY);
}, true);
window.addEventListener('pointerup', e => { if (e.pointerType === 'mouse') spEnergyEnd(); }, true);
document.addEventListener('touchstart', e => {
  const t = e.touches[0];
  if (t) spEnergyBegin(t.clientX, t.clientY, e.target);
}, { capture: true, passive: true });
document.addEventListener('touchmove', e => {
  const t = e.touches[0];
  if (t) spEnergyMove(t.clientX, t.clientY);
}, { capture: true, passive: true });
['touchend', 'touchcancel'].forEach(type =>
  window.addEventListener(type, e => { if (!e.touches.length) spEnergyEnd(); }, { capture: true, passive: true }));
window.addEventListener('blur', spEnergyEnd);

function spEnergyStop(stage) {
  spEnergy.active = false;
  spEnergy.level = 0;
  spEnergy.speed = 0;
  spEnergy.cv?.remove();
  spEnergy.cv = null;
  stage?.classList.remove('sp-energy-on');
  stage?.style.removeProperty('--sp-energy');
}

function spEnergyTick(now) {
  spEnergy.raf = 0;
  const stage = document.querySelector('.chart-stage');
  const panel = $('spiderScanner');
  if (!stage || !panel || panel.hidden || document.hidden) {
    spEnergy.down = false;
    spEnergyStop(stage);
    return;
  }
  const dt = Math.max(0, Math.min(0.05, (now - spEnergy.last) / 1000));
  spEnergy.last = now;
  const moving = spEnergy.down && now - spEnergy.lastMove < SP_ENERGY_IDLE_MS;
  spEnergy.level += ((moving ? 1 : 0) - spEnergy.level) * Math.min(1, dt * (moving ? 14 : 8));
  spEnergy.speed *= Math.pow(0.15, dt);

  // Vẽ lại tơ trong lúc kéo để đường SL/TP bám kịp thang giá.
  if (moving && now - spEnergy.lastRedraw > 50) {
    spEnergy.lastRedraw = now;
    spDrawTradeSilk();
  }
  if (!moving && spEnergy.level < 0.02) {
    spEnergyStop(stage);
    spDrawTradeSilk();
    return;
  }

  stage.classList.add('sp-energy-on');
  stage.style.setProperty('--sp-energy', spEnergy.level.toFixed(3));

  let cv = spEnergy.cv;
  if (!cv || !cv.isConnected) {
    cv = document.createElement('canvas');
    cv.id = 'spiderEnergyFx';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:44;pointer-events:none';
    stage.appendChild(cv);
    spEnergy.cv = cv;
  }
  const w = stage.clientWidth, h = stage.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const stageRect = stage.getBoundingClientRect();
  const priceRect = $('priceChart').getBoundingClientRect();
  const oy = priceRect.top - stageRect.top;
  const positions = Array.isArray(chartOpenPositions) ? chartOpenPositions : [];

  document.querySelectorAll('#spiderTradeFx .st-spider').forEach(node => {
    const ticket = node.dataset.ticket || '';
    const p = positions.find(i => String(i.ticket ?? i.id ?? '') === ticket);
    const es = spEntry.get(ticket);
    if (!p || !es) return;
    // Tính tọa độ theo giá Entry ở từng frame để năng lượng bám sát đường Entry.
    const yEntry = candleSeries.priceToCoordinate(Number(p.entry));
    if (!Number.isFinite(yEntry) || yEntry < 0 || yEntry > priceRect.height) return;
    spDrawEnergy(ctx, parseFloat(node.dataset.ex) + es.dx, oy + yEntry, now, spEnergy.level, spEnergy.speed);
  });

  spEnergy.raf = requestAnimationFrame(spEnergyTick);
}

function spDrawEnergy(ctx, x, y, now, level, speed) {
  const boost = 1 + speed * 0.6;           // kéo càng nhanh, toả càng rộng
  ctx.save();
  ctx.translate(x, y);
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';

  // Quầng sáng
  const R = 22 * boost;
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  glow.addColorStop(0, 'rgba(239,246,255,' + (0.95 * level) + ')');
  glow.addColorStop(0.25, 'rgba(96,165,250,' + (0.6 * level) + ')');
  glow.addColorStop(1, 'rgba(96,165,250,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();

  // 3 vòng sóng lan toả
  for (let i = 0; i < 3; i++) {
    const q = (now / 750 + i / 3) % 1;
    ctx.strokeStyle = 'rgba(147,197,253,' + ((1 - q) * 0.85 * level).toFixed(3) + ')';
    ctx.lineWidth = 2.2 * (1 - q) + 0.4;
    ctx.beginPath(); ctx.arc(0, 0, 5 + q * 40 * boost, 0, Math.PI * 2); ctx.stroke();
  }

  // 8 tia điện toả ra từ vị trí chân nhện
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 + now / 900;
    const len = (16 + 7 * Math.sin(now / 90 + i * 2.1)) * boost;
    const jag = Math.sin(now / 45 + i * 5) * 3.5;
    ctx.strokeStyle = 'rgba(191,219,254,' + (0.75 * level) + ')';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 5, Math.sin(a) * 5);
    ctx.lineTo(Math.cos(a) * len * 0.55 - Math.sin(a) * jag, Math.sin(a) * len * 0.55 + Math.cos(a) * jag);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.stroke();
  }

  // Xung năng lượng chạy dọc đường Entry sang hai phía
  for (let i = 0; i < 2; i++) {
    const q = (now / 600 + i / 2) % 1;
    const reach = q * 70 * boost;
    ctx.strokeStyle = 'rgba(125,211,252,' + ((1 - q) * level).toFixed(3) + ')';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(reach, 0); ctx.lineTo(reach + 12, 0);
    ctx.moveTo(-reach, 0); ctx.lineTo(-reach - 12, 0);
    ctx.stroke();
  }

  // Lõi
  ctx.fillStyle = 'rgba(255,255,255,' + level + ')';
  ctx.shadowColor = '#60a5fa';
  ctx.shadowBlur = 10;
  ctx.beginPath(); ctx.arc(0, 0, 3.5 + Math.sin(now / 80), 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ===== Tơ năng lượng SL/TP: khi chạm chọn đường và khi kéo SL/TP =====
const spSltp = { cv: null, bursts: [], px: null, level: 0, last: 0, drag: null };
const SP_SLTP_RGB = { sl: '255,113,134', tp: '53,214,160' };

(function spSltpInit() {
  const style = document.createElement('style');
  style.id = 'sp-sltp-energy-style';
  // Ẩn giao diện chọn/kéo cũ, canvas năng lượng vẽ thay
  style.textContent = '#spiderTradeFx .st-hit.st-selected{stroke:transparent}'
    + '#spiderTradeFx .st-preview-line{opacity:0}'
    + '#spiderTradeFx .st-hline{opacity:.25}'
    + '#spiderTradeFx .st-line{opacity:0;animation:none!important}'
    + '#spiderCrawlFx .cw-shot,#spiderCrawlFx .cw-anchor,#spiderCrawlFx .cw-grip{display:none}';
  document.head.appendChild(style);

  // Bắt ở document (capture) nên chạy trước trình xử lý chạm của lớp tơ
  document.addEventListener('pointerdown', e => {
    spSltp.px = e.clientX;
    const hit = e.target?.closest?.('#spiderTradeFx .st-hit');
    const stage = document.querySelector('.chart-stage');
    if (!hit || !stage) return;
    const r = stage.getBoundingClientRect();
    spSltp.bursts.push({ x: e.clientX - r.left, y: e.clientY - r.top, key: hit.dataset.key, t: performance.now() });
  }, true);
  document.addEventListener('pointermove', e => { spSltp.px = e.clientX; }, true);
  requestAnimationFrame(spSltpTick);
})();

function spSltpTick(now) {
  requestAnimationFrame(spSltpTick);
  if (document.hidden || now - spSltp.last < 30) return;
  const dt = Math.min(0.05, Math.max(0, (now - spSltp.last) / 1000));
  spSltp.last = now;
  const stage = document.querySelector('.chart-stage');
  const panel = $('spiderScanner');
  const svg = $('spiderTradeFx');
  const visible = stage && panel && !panel.hidden && !document.hidden && svg;
  const item = visible && activeRealDragItem && activeRealDragItem.captureEl
    && SP_SLTP_RGB[activeRealDragItem.key] ? activeRealDragItem : null;
  const ticket = item ? String(item.ticketId) : svg?.dataset.selectedTicket;
  const key = item ? item.key : svg?.dataset.selectedKey;
  spSltp.bursts = spSltp.bursts.filter(b => now - b.t < 650);

  let line = null;
  if (visible && SP_SLTP_RGB[key]) {
    line = (item && item.moved && svg.querySelector('.st-drag-preview .st-preview-line'))
      || svg.querySelector('.st-line[data-ticket="' + ticket + '"][data-key="' + key + '"]');
  }
  // Ô SL/TP cũ: trong lúc chọn kéo vẫn giữ tại mức giá cũ, chỉ mờ đi (ô mới giữ rõ)
  svg?.querySelectorAll('.st-axis-label').forEach(box => {
    const isOld = item && !box.closest('.st-drag-preview')
      && box.dataset.ticket === ticket && box.dataset.key === key;
    const op = isOld ? '0.4' : '';
    if (box.style.opacity !== op) box.style.opacity = op;
  });
  const lines = visible ? [...svg.querySelectorAll('.st-line')] : [];
  // Mọi đường tơ đều do canvas vẽ; đường SVG gốc chỉ giữ để lấy tọa độ
  lines.forEach(node => { if (node.style.opacity !== '0') node.style.opacity = '0'; if (node.style.animation !== 'none') node.style.animation = 'none'; });
  if (!visible || (!lines.length && !line && !spSltp.bursts.length)) {
    spSltp.cv?.remove(); spSltp.cv = null; spSltp.level = 0;
    return;
  }

  let cv = spSltp.cv;
  if (!cv || !cv.isConnected) {
    cv = document.createElement('canvas');
    cv.id = 'spiderSltpFx';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:15;pointer-events:none';
    stage.appendChild(cv);
    spSltp.cv = cv;
  }
  const w = stage.clientWidth, h = stage.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const confirmed = svg.classList.contains('st-confirm');
  const lite = spLiteFx();
  lines.forEach(node => {
    const k = node.dataset.key;
    if (line && node.dataset.ticket === ticket && k === key) return;
    spWebThread(ctx, node.getAttribute('d'), now, SP_SLTP_RGB[k], node.classList.contains('st-near'), confirmed, lite);
  });
  if (!activeRealDragItem) spWebShots(ctx, now);

  // Chạm vào đường: một đợt sóng loé ra tại điểm chạm
  spSltp.bursts.forEach(b => {
    const q = Math.max(0, (now - b.t) / 650);
    spSltpWaves(ctx, b.x, b.y, now, 1 - q, SP_SLTP_RGB[b.key] || SP_SLTP_RGB.tp, 6 + q * 44);
  });

  const total = line ? line.getTotalLength() : 0;
  if (total > 1) {
    const rgb = SP_SLTP_RGB[key];
    spSltpSilk(ctx, line, total, now, rgb, item ? 1 : 0);
    // Đang kéo: năng lượng lan toả tại mức giá, ngay dưới ngón tay
    const dragging = item && item.moved;
    spSltp.level += ((dragging ? 1 : 0) - spSltp.level) * Math.min(1, dt * 14);
    if (dragging) {
      const end = line.getPointAtLength(total);
      const r = stage.getBoundingClientRect();
      const fx = Math.max(10, Math.min(end.x, (spSltp.px ?? r.left) - r.left));
      spSltpWaves(ctx, end.x, end.y, now, spSltp.level * 0.7, rgb, null, 0.6);
      spSltpWaves(ctx, fx, end.y, now, spSltp.level, rgb, null, 1);
    }
  }
}

// Sóng năng lượng: quầng sáng + vòng lan + tia điện. radius != null: một vòng đơn
function spSltpWaves(ctx, x, y, now, level, rgb, radius = null, size = 1) {
  if (level <= 0.01) return;
  const c = a => 'rgba(' + rgb + ',' + Math.max(0, Math.min(1, a)).toFixed(3) + ')';
  ctx.save();
  ctx.translate(x, y);
  ctx.globalCompositeOperation = 'lighter';
  const R = (radius ?? 26) * size;
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  glow.addColorStop(0, c(0.75 * level));
  glow.addColorStop(1, c(0));
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
  const rings = radius != null ? [[radius, level]]
    : [0, 1, 2].map(i => { const q = (now / 750 + i / 3) % 1; return [(5 + q * 40) * size, (1 - q) * level]; });
  ctx.lineWidth = 1.6;
  rings.forEach(([rr, a]) => {
    ctx.strokeStyle = c(a);
    ctx.beginPath(); ctx.arc(0, 0, rr, 0, Math.PI * 2); ctx.stroke();
  });
  ctx.strokeStyle = 'rgba(255,255,255,' + (0.7 * level).toFixed(3) + ')';
  ctx.lineWidth = 1;
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 + now / 900;
    const len = (15 + 7 * Math.sin(now / 90 + i * 2.1)) * size;
    const jag = Math.sin(now / 45 + i * 5) * 3;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 4, Math.sin(a) * 4);
    ctx.lineTo(Math.cos(a) * len * .55 - Math.sin(a) * jag, Math.sin(a) * len * .55 + Math.cos(a) * jag);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.restore();
}

// Đường tơ năng lượng: lõi sáng, hai sợi xoắn quanh và hạt sáng chạy từ Entry ra SL/TP
function spSltpSilk(ctx, line, total, now, rgb, boost) {
  const c = a => 'rgba(' + rgb + ',' + a + ')';
  const n = Math.max(24, Math.min(90, Math.round(total / 5)));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(line.getPointAtLength(total * i / n));
  const normal = i => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)];
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: -(b.y - a.y) / d, y: (b.x - a.x) / d };
  };
  const stroke = (offset, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const o = offset(i / n), nv = normal(i);
      ctx[i ? 'lineTo' : 'moveTo'](p.x + nv.x * o, p.y + nv.y * o);
    });
    ctx.stroke();
  };
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  const flat = () => 0;
  stroke(flat, c(0.12), 10 + boost * 3);
  stroke(flat, c(0.35), 4);
  stroke(flat, 'rgba(255,255,255,.85)', 1.1);
  const amp = 3.5 + boost * 2;
  [0, Math.PI].forEach(shift => stroke(
    t => Math.sin(t * total / 11 - now / (boost ? 90 : 170) + shift) * amp * Math.sin(Math.PI * t),
    c(0.75), 0.8));
  for (let i = 0; i < 4; i++) {
    const q = (now / (boost ? 800 : 1500) + i / 4) % 1;
    const p = line.getPointAtLength(total * q);
    ctx.fillStyle = c(0.3);
    ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2); ctx.fill();
  }
  [pts[0], pts[n]].forEach(p => {
    ctx.fillStyle = c(0.9);
    ctx.beginPath(); ctx.arc(p.x, p.y, 3 + Math.sin(now / 160) * 0.7, 0, Math.PI * 2); ctx.fill();
  });
  ctx.restore();
}

// ===== Tơ nhện Entry → SL/TP: võng đung đưa, sương khúc xạ, tia sáng chạy, giọt rơi =====
const spDewSprites = new Map();
function spDewSprite(rgb) {
  let cv = spDewSprites.get(rgb);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = cv.height = 48;
  const c = cv.getContext('2d');
  const body = c.createRadialGradient(24, 24, 2, 24, 24, 22);   // thân giọt trong, viền đậm dần
  body.addColorStop(0, 'rgba(255,255,255,.10)');
  body.addColorStop(.6, 'rgba(' + rgb + ',.26)');
  body.addColorStop(.88, 'rgba(' + rgb + ',.62)');
  body.addColorStop(1, 'rgba(226,236,250,.9)');
  c.fillStyle = body; c.beginPath(); c.arc(24, 24, 22, 0, Math.PI * 2); c.fill();
  const caustic = c.createRadialGradient(24, 35, 0, 24, 35, 11);  // ánh sáng hội tụ ở đáy giọt
  caustic.addColorStop(0, 'rgba(255,255,255,.6)'); caustic.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = caustic; c.beginPath(); c.arc(24, 35, 11, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(255,255,255,.95)';                          // điểm phản chiếu
  c.beginPath(); c.ellipse(16, 15, 5.5, 3.3, -0.6, 0, Math.PI * 2); c.fill();
  spDewSprites.set(rgb, cv);
  return cv;
}
function spWebThread(ctx, d, now, rgb, near, confirmed, lite = false) {
  const v = (d || '').match(/-?\d+(\.\d+)?/g)?.map(Number);
  if (!v || v.length !== 6) return;
  const [x0, y0, mx, my0, x1, y1] = v;
  const len = Math.hypot(x1 - x0, y1 - y0);
  const seed = rgb === SP_SLTP_RGB.sl ? 0 : 1;          // SL và TP lệch pha nhau
  const hs = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const accent = confirmed ? '94,234,212' : rgb;
  // Chu kỳ giọt rơi: 0-2400ms phồng + kéo dài, 2400ms đứt cổ, 2400-3800ms rơi, sau đó giọt mới mọc lại
  const DETACH = 2400, FALL = 1400, cycle = 16000 + seed * 4000, cNow = now + seed * 5200;
  const ph = cNow % cycle;
  // Tơ bị giọt nặng kéo võng xuống, đứt cổ thì bật lại và rung tắt dần
  const pull = ph < DETACH ? 1.6 * (ph / DETACH) ** 2 : 1.6 * Math.cos((ph - DETACH) / 55) * Math.exp(-(ph - DETACH) / 350);
  const sway = Math.sin(now / 1100 + seed * 2.3) * Math.min(4, len * 0.015) + pull;   // gió nhẹ làm võng đung đưa
  const my = my0 + sway;
  const at = (t, extra = 0) => {
    const u = 1 - t;
    return [u * u * x0 + 2 * u * t * mx + t * t * x1, u * u * y0 + 2 * u * t * (my + extra) + t * t * y1];
  };
  const pulse = near ? 0.5 + 0.5 * Math.sin(now / 220) : 0;
  const silk = a => 'rgba(226,236,250,' + a + ')';
  const A = a => Math.max(0, Math.min(1, a)).toFixed(3);
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const curve = (extra, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my + extra, x1, y1); ctx.stroke();
  };
  // Sợi chính: quầng sáng + lõi chuyển màu từ trắng bạc (Entry) sang màu SL/TP
  curve(0, 'rgba(' + accent + ',' + A(0.12 + pulse * 0.3) + ')', 4);
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, silk(A(0.5 + pulse * 0.3)));
  grad.addColorStop(1, 'rgba(' + accent + ',' + A(0.6 + pulse * 0.3) + ')');
  curve(0, grad, confirmed ? 1.8 : 0.9);
  curve(11, silk(0.2), 0.5);
  curve(-5, silk(0.1), 0.4);
  // Tơ ngang nối các sợi
  const rungs = Math.max(3, Math.floor(len / 28));
  ctx.strokeStyle = silk(0.17); ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (let i = 1; i < rungs; i++) {
    const a = at(i / rungs), b = at(Math.min(1, (i + 0.6) / rungs), 11);
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
  }
  ctx.stroke();
  if (lite) { ctx.restore(); return; }   // đang kéo: chỉ giữ sợi tơ, bỏ sương/tia sáng
  // Hạt li ti trên sợi phụ
  ctx.fillStyle = silk(0.38);
  for (let i = 0; i < rungs; i++) {
    const [bx, by] = at(Math.min(1, (i + 0.6) / rungs), 11);
    ctx.beginPath(); ctx.arc(bx, by, 0.7, 0, Math.PI * 2); ctx.fill();
  }

  // Tia sáng chạy từ Entry ra đích; chạm hạt nào hạt đó bừng lên
  const period = near ? 2600 : 6500;
  const q = ((now + seed * 1700) / period) % 1;
  // Giọt sương: khúc xạ, thở nhẹ, lấp lánh; thỉnh thoảng một giọt phồng lên rồi rơi
  const drops = Math.max(4, Math.floor(len / 30));
  const fallIdx = 1 + Math.floor(hs(Math.floor(cNow / cycle) * 3.7 + seed) * (drops - 1));
  const sprite = spDewSprite(accent);
  let fall = null;
  ctx.save();
  for (let i = 1; i < drops; i++) {
    const t = (i + 0.25 * Math.sin(i * 7.3)) / drops;
    const baseR = 1.2 + 1.1 * Math.abs(Math.sin(i * 4.1));
    const lit = Math.max(0, 1 - Math.abs(t - q) / 0.07);
    let scale = 1 + 0.07 * Math.sin(now / 900 + i * 1.9) + lit * 0.25;
    let stretch = 1, tremble = 0;
    if (i === fallIdx) {
      if (ph < DETACH) {   // phồng to dần, bị trọng lực kéo dài thành hình giọt lê
        const e = ph / DETACH;
        scale *= 1 + 0.9 * e;
        stretch = 1 + 0.9 * e * e;
        tremble = Math.sin(ph / 38) * 0.4 * e * e;
      } else {              // giọt mới mọc lại từ rất nhỏ
        const g = Math.min(1, (ph - DETACH) / 5000);
        scale *= 0.2 + 0.8 * g * g * (3 - 2 * g);
      }
    }
    const r = baseR * scale;
    const [x0d, yt] = at(t), x = x0d + tremble, y = yt + r * 0.9 * stretch;
    if (i === fallIdx && ph >= DETACH && ph < DETACH + FALL) fall = { x: x0d, y: yt + baseR * 1.9 * 0.9 * 1.9, r: baseR * 1.9, tau: (ph - DETACH) / FALL };
    const shine = 0.65 + 0.35 * Math.sin(now / 700 + i * 2.4);
    if (stretch > 1.02) {   // cổ giọt: sợi nước mảnh dần rồi đứt
      const neck = Math.min(1, (stretch - 1) / 0.9);
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = 'rgba(' + accent + ',' + A(0.55) + ')';
      ctx.lineWidth = Math.max(0.3, r * 0.7 * (1 - neck * neck * 0.85));
      ctx.beginPath(); ctx.moveTo(x0d, yt); ctx.lineTo(x, y - r * stretch * 0.6); ctx.stroke();
    }
    ctx.globalAlpha = Math.min(1, 0.7 + 0.2 * shine + lit * 0.3);
    ctx.save();
    ctx.translate(x, y); ctx.scale(1 / Math.sqrt(stretch), stretch);
    ctx.drawImage(sprite, -r * 1.15, -r * 1.15, r * 2.3, r * 2.3);
    ctx.restore();
    // Lấp lánh hình sao khi đỉnh sóng sáng hoặc tia chạy qua
    const tw = Math.sin(now / 520 + i * 2.9);
    const star = Math.max(lit * 0.8, tw > 0.975 ? (tw - 0.975) * 40 : 0);
    if (star > 0.05) {
      const s = r * (1.5 + star * 1.5);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(255,255,255,' + A(0.85 * star) + ')'; ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x - s, y - r * 0.2); ctx.lineTo(x + s, y - r * 0.2);
      ctx.moveTo(x, y - r * 0.2 - s); ctx.lineTo(x, y - r * 0.2 + s);
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  if (fall) {   // giọt rơi: nhanh dần, thon dài theo hướng rơi, kèm một giọt vệ tinh nhỏ, mờ dần ở cuối
    const { x, y, r, tau } = fall;
    const G = 150, fade = 1 - Math.max(0, (tau - 0.65) / 0.35);
    const fy = y + G * tau * tau;
    const st = 1.9 - 0.3 * tau;
    const py = y + G * Math.max(0, tau - 0.16) ** 2;
    ctx.globalAlpha = fade;
    ctx.strokeStyle = 'rgba(' + accent + ',' + A(0.4 * fade) + ')'; ctx.lineWidth = r * 0.5;
    ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x, fy - r * st * 0.5); ctx.stroke();
    ctx.save(); ctx.translate(x, fy); ctx.scale(1 / Math.sqrt(st), st);
    ctx.drawImage(sprite, -r * 1.15, -r * 1.15, r * 2.3, r * 2.3);
    ctx.restore();
    const sy2 = y - r * 0.6 + G * Math.max(0, tau - 0.1) ** 2, rs = r * 0.38;   // giọt vệ tinh bắn ra sau
    ctx.save(); ctx.translate(x + r * 0.2, sy2); ctx.scale(1 / Math.sqrt(1.4), 1.4);
    ctx.drawImage(sprite, -rs * 1.15, -rs * 1.15, rs * 2.3, rs * 2.3);
    ctx.restore();
  }
  ctx.restore();

  ctx.globalCompositeOperation = 'lighter';
  for (let s = 0; s < 10; s++) {   // đuôi sao chổi mờ dần
    const t0 = Math.max(0, q - 0.16 * (s + 1) / 10), t1 = Math.max(0, q - 0.16 * s / 10);
    const a0 = at(t0), a1 = at(t1);
    ctx.strokeStyle = 'rgba(' + accent + ',' + A((1 - s / 10) * (0.55 + pulse * 0.3)) + ')';
    ctx.lineWidth = 2.2 * (1 - s / 14);
    ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke();
  }
  const [hx, hy] = at(q);
  const head = ctx.createRadialGradient(hx, hy, 0, hx, hy, 9);
  head.addColorStop(0, 'rgba(255,255,255,.9)');
  head.addColorStop(.35, 'rgba(' + accent + ',.5)');
  head.addColorStop(1, 'rgba(' + accent + ',0)');
  ctx.fillStyle = head; ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fill();
  // Đầu tơ ở SL/TP: quầng thở nhẹ, loé sáng + vòng sóng khi tia sáng chạm tới
  const flash = q > 0.93 ? (q - 0.93) / 0.07 : 0;
  const R = 12 + flash * 10 + pulse * 4;
  const end = ctx.createRadialGradient(x1, y1, 0, x1, y1, R);
  end.addColorStop(0, 'rgba(' + accent + ',' + A(0.3 + flash * 0.5 + pulse * 0.3) + ')');
  end.addColorStop(1, 'rgba(' + accent + ',0)');
  ctx.fillStyle = end; ctx.beginPath(); ctx.arc(x1, y1, R, 0, Math.PI * 2); ctx.fill();
  if (flash > 0) {
    ctx.strokeStyle = 'rgba(' + accent + ',' + A((1 - flash) * 0.7) + ')'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x1, y1, 4 + flash * 16, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

// ===== Nhện Entry bắn tơ: sợi bay uốn lượn, trúng đích thì nở mạng nhện nhỏ =====
function spWebShots(ctx, now) {
  if (!$('spiderCrawlFx')) return;
  spCrawl.map.forEach((c, ticket) => {
    const age = c.silkAge;
    if (!(age >= 0)) return;
    const g = spGeo.find(i => i.ticket === ticket && i.key === c.key);
    const start = (c.silk.getAttribute('d') || '').match(/-?\d+(\.\d+)?/g)?.map(Number);
    if (!g || !start || start.length < 4) return;
    const reach = age < 0.82 ? 1 - Math.pow(1 - age / 0.82, 2) : age < 1.3 ? 1 : Math.max(0, 1 - (age - 1.3) / 0.74);
    const fade = age < 1.3 ? 1 : reach;
    const [sx, sy] = start;
    const dx = g.xr - sx, dy = g.y1 - sy, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const wave = age < 0.82 ? 7 * (1 - age / 0.82) : 0;
    const rgb = SP_SLTP_RGB[g.key];
    const at = (t, side) => {
      const q = t * reach;
      const o = Math.sin(t * Math.PI * 5 - age * 22) * wave * Math.sin(Math.PI * t) + side * Math.sin(Math.PI * t) * 2.5;
      return [sx + dx * q + nx * o, sy + dy * q + ny * o + Math.sin(Math.PI * t) * 6 * reach];
    };
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const shotType = spShotType();
    if (shotType !== 'silk') { spDrawShotCurve(ctx, shotType, at, reach, age, fade, now); ctx.restore(); return; }
    const strand = (side, color, width) => {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) { const p = at(i / 36, side); ctx[i ? 'lineTo' : 'moveTo'](p[0], p[1]); }
      ctx.stroke();
    };
    strand(0, 'rgba(' + rgb + ',' + 0.28 * fade + ')', 4);
    strand(0, 'rgba(255,255,255,' + 0.9 * fade + ')', 1);
    strand(1, 'rgba(226,236,250,' + 0.45 * fade + ')', 0.6);
    strand(-1, 'rgba(226,236,250,' + 0.45 * fade + ')', 0.6);
    const [hx, hy] = at(1, 0);
    const halo = ctx.createRadialGradient(hx, hy, 0, hx, hy, 9);
    halo.addColorStop(0, 'rgba(255,255,255,' + fade + ')');
    halo.addColorStop(0.35, 'rgba(' + rgb + ',' + 0.7 * fade + ')');
    halo.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fill();
    // Mạng nhện nở ra tại SL/TP
    const open = Math.max(0, Math.min(1, (age - 0.74) / 0.28));
    if (open > 0) {
      const R = 17 * open * (0.4 + 0.6 * fade), n = 8;
      const pt = (i, r) => [hx + Math.cos(i * Math.PI * 2 / n + 0.2) * r, hy + Math.sin(i * Math.PI * 2 / n + 0.2) * r];
      ctx.strokeStyle = 'rgba(255,255,255,' + 0.75 * fade + ')'; ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let i = 0; i < n; i++) { ctx.moveTo(hx, hy); ctx.lineTo(...pt(i, R)); }
      [0.45, 0.8].forEach(f => {
        ctx.moveTo(...pt(0, R * f));
        for (let i = 1; i <= n; i++) ctx.quadraticCurveTo(...pt(i - 0.5, R * f * 0.7), ...pt(i, R * f));
      });
      ctx.stroke();
      ctx.fillStyle = 'rgba(' + rgb + ',' + fade + ')';
      for (let i = 0; i < n; i += 2) { ctx.beginPath(); ctx.arc(...pt(i, R), 1.4, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.restore();
  });
}

// Xoay màn / đổi kích thước: tính lại vùng tuần tra ngay, không đợi nhịp 500ms
window.addEventListener('resize', () => [80, 350].forEach(ms => setTimeout(() => {
  const p = $('spiderScanner');
  if (p && !p.hidden && !document.hidden) spDrawTradeSilk();
}, ms)));

// ===== Ẩn trình duyệt: đóng băng thời gian animation, mở lại thì chạy tiếp, không chạy bù =====
let spAwayAt = 0;
function spAway() {
  if (!spAwayAt) spAwayAt = performance.now();
}
function spBack() {
  if (!spAwayAt) return;
  const gap = performance.now() - spAwayAt;
  spAwayAt = 0;
  // Nhện Volume/RSI và hiệu ứng đóng lệnh tính theo đồng hồ: dời mốc đúng bằng thời gian vắng
  spVolRsiPatrol.start += gap;
  spVolRsiPatrol.lastBuild = 0;
  spVolRsiPatrol.paused = false;
  spFinale.list.forEach(f => { f.t0 += gap; });
  // Bỏ trạng thái kéo bị kẹt do trình duyệt không gửi sự kiện thả tay
  spChartDragPending = null;
  spChartDragPointerId = null;
  spPriceScaleDrag = null;
  spiderFxDragAt = 0;
  spiderFxDragPointerId = null;
  spEnergyEnd();
  // Tơ dựng lại từ vị trí hiện tại, không bật nảy từ vị trí cũ
  spSltp.bursts = [];
  spCrawl.map.forEach(c => c.pathSprings.clear());
  spCrawl.last = performance.now();
  setTimeout(() => {
    const p = $('spiderScanner');
    if (p && !p.hidden && !document.hidden) spDrawTradeSilk();
  }, 120);
}
document.addEventListener('visibilitychange', () => (document.hidden ? spAway() : spBack()));
window.addEventListener('pagehide', spAway);
window.addEventListener('pageshow', spBack);

// ===== Hiệu ứng sống động: nhện thả tơ khi vào lệnh, neo tơ khi đổi SL/TP, báo gần SL/TP, trang trí panel =====
const SP_LIVE_ON = true;   // đặt false để tắt toàn bộ khối này
const spLive = { cv: null, raf: 0, last: 0, sym: '', seen: new Map(), fx: [], near: [] };

function spLiveStyle() {
  const web = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 70 70' fill='none' stroke='%238ee9d1' stroke-opacity='.22' stroke-width='.8'%3E%3Cpath d='M70 0L0 0M70 0L8 30M70 0L28 56M70 0L52 68M70 0V70'/%3E%3Cpath d='M50 0Q54 6 52 9Q58 11 58 17Q64 16 65 21Q68 19 70 20M30 0Q38 10 34 17Q46 20 46 33Q57 32 60 42Q65 38 70 40M10 0Q22 14 16 26Q34 29 34 50Q50 48 55 63Q63 57 70 60'/%3E%3C/svg%3E\")";
  const st = document.createElement('style');
  st.id = 'sp-live-style';
  st.textContent = '#spiderScanner:not(.sp-collapsed){background-image:' + web + ';background-repeat:no-repeat;background-position:top right;background-size:70px 70px}'
    + '#spiderScanner{transition:box-shadow .5s,border-color .5s}'
    + '#spiderScanner.sp-m-happy{animation:spAuraHappy 2.4s ease-in-out infinite}'
    + '#spiderScanner.sp-m-sad{animation:spAuraSad 3.2s ease-in-out infinite}'
    + '#spiderScanner.sp-m-prey{animation:spAuraPrey 1.1s ease-in-out infinite}'
    + '#spiderScanner.sp-m-alert{animation:spAuraAlert .8s ease-in-out infinite}'
    + '@keyframes spAuraHappy{50%{box-shadow:0 0 16px rgba(53,214,160,.45)}}'
    + '@keyframes spAuraSad{50%{box-shadow:0 0 14px rgba(255,113,134,.38)}}'
    + '@keyframes spAuraPrey{50%{box-shadow:0 0 18px rgba(255,226,120,.55)}}'
    + '@keyframes spAuraAlert{50%{box-shadow:0 0 18px rgba(240,185,90,.65)}}'
    + '#spiderScanner.sp-m-sleep .sp-state::after{content:" z z";display:inline-block;animation:spZzz 2.2s ease-in-out infinite}'
    + '@keyframes spZzz{0%,100%{transform:translateY(1px);opacity:.3}50%{transform:translateY(-3px);opacity:1}}'
    + '#spiderScanner .sp-pane.on{animation:spPaneIn .28s ease-out}'
    + '@keyframes spPaneIn{from{opacity:0;transform:translateY(5px)}}'
    + '#spiderScanner .sp-act:active{transform:scale(.94)}'
    + '@media(prefers-reduced-motion:reduce){#spiderScanner,#spiderScanner .sp-pane.on,#spiderScanner .sp-state::after{animation:none!important}}';
  if (spIsStandalone()) st.textContent += '#spiderScanner[class*="sp-m-"]{animation:none!important}';   // bỏ viền sáng lặp vô hạn
  document.head.appendChild(st);
}

// Theo dõi lệnh: lệnh mới, SL/TP đổi, giá áp sát SL/TP
function spLiveScan() {
  const panel = $('spiderScanner');
  const sym = String($('symbol')?.value || '').toUpperCase();
  if (!spOptions.fx || !panel || panel.hidden || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    spLive.fx = []; spLive.near = [];
    return;
  }
  if (sym !== spLive.sym) { spLive.sym = sym; spLive.seen.clear(); spLive.fx = []; }
  const now = performance.now(), px = Number(latestMarketPrice);
  spLive.near = [];
  (Array.isArray(chartOpenPositions) ? chartOpenPositions : [])
    .filter(p => String(p.symbol || '').toUpperCase() === sym)
    .forEach(p => {
      const ticket = String(p.ticket ?? p.id ?? '');
      const cur = { entry: Number(p.entry), sl: Number(p.sl), tp: Number(p.tp) };
      const old = spLive.seen.get(ticket);
      if (!old) {
        // Chỉ diễn khi lệnh vừa mở (dưới 2 phút), mở lại trang không diễn lại lệnh cũ
        const age = Date.now() / 1000 - (Number(p.opened_at) - brokerOffsetSec);
        if (age > -60 && age < 120) spLive.fx.push({ type: 'drop', ticket, price: cur.entry, t0: now, dur: 2200 });
      } else {
        ['sl', 'tp'].forEach(key => {
          if (cur[key] > 0 && cur[key] !== old[key]) spLive.fx.push({ type: 'anchor', key, price: cur[key], t0: now, dur: 1300 });
        });
      }
      spLive.seen.set(ticket, cur);
      ['sl', 'tp'].forEach(key => {
        const dist = Math.abs(cur.entry - cur[key]);
        if (px > 0 && cur[key] > 0 && dist > 0 && Math.abs(px - cur[key]) / dist < 0.2) spLive.near.push({ key, price: cur[key] });
      });
    });
  if ((spLive.fx.length || spLive.near.length) && !spLive.raf) spLive.raf = requestAnimationFrame(spLiveTick);
}

function spLiveTick(now) {
  spLive.raf = 0;
  spLive.fx = spLive.fx.filter(f => now - f.t0 < f.dur);
  const stage = document.querySelector('.chart-stage'), chart = $('priceChart');
  if (!stage || !chart || document.hidden || (!spLive.fx.length && !spLive.near.length)) {
    spLive.cv?.remove(); spLive.cv = null;
    return;
  }
  spLive.raf = requestAnimationFrame(spLiveTick);
  if (now - spLive.last < 30) return;   // khoảng 30 khung/giây cho nhẹ máy
  spLive.last = now;
  let cv = spLive.cv;
  if (!cv || !cv.isConnected) {
    cv = document.createElement('canvas');
    cv.id = 'spiderLiveFx';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:20;pointer-events:none';
    stage.appendChild(cv); spLive.cv = cv;
  }
  const w = stage.clientWidth, h = stage.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const s = stage.getBoundingClientRect(), host = chart.getBoundingClientRect();
  const ox = host.left - s.left, oy = host.top - s.top;
  const psw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ps-w')) || 60;
  const anchorX = ox + host.width - psw - 10;
  const yOf = price => {
    const y = candleSeries.priceToCoordinate(price);
    return Number.isFinite(y) && y >= 0 && y <= host.height ? oy + y : null;
  };
  const ring = (x, y, r, rgb, a, width = 1.4) => {
    ctx.strokeStyle = 'rgba(' + rgb + ',' + Math.max(0, a).toFixed(3) + ')'; ctx.lineWidth = width;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  };

  // Giá áp sát SL/TP: vòng nhịp tim và đốm sáng quay quanh đầu tơ
  if (!activeRealDragItem) spLive.near.forEach(n => {
    const y = yOf(n.price);
    if (y == null) return;
    const rgb = SP_SLTP_RGB[n.key], beat = (now / (n.key === 'sl' ? 700 : 1000)) % 1;
    ring(anchorX, y, 4 + beat * 18, rgb, 1 - beat);
    for (let i = 0; i < 3; i++) {
      const a = now / 380 + i * Math.PI * 2 / 3;
      ctx.fillStyle = 'rgba(' + rgb + ',.95)';
      ctx.beginPath(); ctx.arc(anchorX + Math.cos(a) * 10, y + Math.sin(a) * 10, 1.6, 0, Math.PI * 2); ctx.fill();
    }
  });

  spLive.fx.forEach(f => {
    const y = yOf(f.price);
    if (y == null) return;
    const q = Math.min(1, (now - f.t0) / f.dur);
    if (f.type === 'drop') {
      // Nhện đu tơ từ đỉnh chart xuống điểm vào lệnh
      const node = document.querySelector('#spiderTradeFx .st-spider[data-ticket="' + f.ticket + '"]');
      const es = spEntry.get(f.ticket);
      if (!node || !es) return;
      const x = parseFloat(node.dataset.ex) + es.dx;
      const k = Math.min(1, q / 0.6);
      const ease = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);   // nảy nhẹ khi chạm đích
      const sway = Math.sin(q * 16) * 10 * (1 - k);
      const sy = oy + (y - oy) * ease;
      const fade = q < 0.8 ? 1 : (1 - q) / 0.2;
      ctx.save(); ctx.globalAlpha = Math.max(0, fade);
      ctx.strokeStyle = 'rgba(226,240,255,.75)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(x, oy); ctx.quadraticCurveTo(x - sway, (oy + sy) / 2, x + sway, sy); ctx.stroke();
      spDrawMiniSpider(ctx, x + sway, sy, 8, '#93c5fd', now / 45, Math.PI / 2);
      ctx.restore();
      if (q > 0.6) { const t = (q - 0.6) / 0.4; ring(x, y, 6 + t * 30, '147,197,253', 1 - t); ring(x, y, 4 + t * 18, '239,246,255', 1 - t, 1); }
    } else {
      // SL/TP vừa đổi: mạng nhện nhỏ bung ra tại mức mới
      const rgb = SP_SLTP_RGB[f.key], open = 1 - Math.pow(1 - Math.min(1, q / 0.4), 3), fade = q < 0.55 ? 1 : (1 - q) / 0.45;
      const R = 20 * open;
      ctx.strokeStyle = 'rgba(' + rgb + ',' + Math.max(0, fade).toFixed(3) + ')'; ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        ctx.moveTo(anchorX, y); ctx.lineTo(anchorX + Math.cos(a) * R, y + Math.sin(a) * R);
        [0.5, 0.85].forEach(r => {
          ctx.moveTo(anchorX + Math.cos(a) * R * r, y + Math.sin(a) * R * r);
          ctx.lineTo(anchorX + Math.cos(a + Math.PI / 4) * R * r, y + Math.sin(a + Math.PI / 4) * R * r);
        });
      }
      ctx.stroke();
      ring(anchorX, y, 6 + q * 34, rgb, 1 - q);
    }
  });
}

if (SP_LIVE_ON) { spLiveStyle(); setInterval(spLiveScan, 300); }
