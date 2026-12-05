/* Spider Chart module
 * Phụ trách panel/radar, chat, spider trên chart, tơ SL/TP và animation.
 * Dùng global bindings của index.html để giữ tương thích với chart hiện tại.
 */
// ===== Spider+ : radar điểm, checklist, timeline, tâm trạng nhện, tơ entry/SL/TP =====
const SP_LS = { collapsed: 'spiderCollapsed', tab: 'spiderTab' };
const spStore = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
};
let spCollapsed = spStore.get(SP_LS.collapsed, '0') === '1';
let spTab = ['radar', 'check', 'today', 'scan'].includes(spStore.get(SP_LS.tab, 'radar')) ? spStore.get(SP_LS.tab, 'radar') : 'radar';
let spNews = null;               // trạng thái chặn tin từ /api/news/status
let spNewsEvents = null;
let spNewsFeedMeta = null;
let spLatest = null, spList = [];
const spPool = new Map();        // tín hiệu hôm nay đã thấy (mọi mã), khóa theo signalKey
const SP_TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };

function spiderSkeleton() {
  return '<div class="sp-head"><div class="spider" aria-hidden="true"><div class="sp-legs"><i></i><i></i><i></i><i></i><i></i><i></i></div></div>'
    + '<b class="sp-title">SPIDER SCANNER</b><span class="sp-badge"></span><span class="sp-state">ĐANG QUÉT</span>'
    + '<button type="button" class="sp-min-toggle sp-act" aria-label="Thu gọn / mở rộng">−</button>'
    + '<button type="button" class="sp-view-toggle" aria-label="Chuyển sang nến D1">D1</button></div>'
    + '<div class="sp-scan"></div>'
    + '<div class="sp-body">'
    + '<div class="sp-mood"></div>'
    + '<div class="sp-main"><b class="sp-dir">—</b><span class="sp-sym">—</span><span class="sp-type">—</span></div>'
    + '<div class="sp-tabs"><button type="button" class="sp-tab sp-act" data-tab="radar">Radar</button><button type="button" class="sp-tab sp-act" data-tab="check">Kiểm tra</button><button type="button" class="sp-tab sp-act" data-tab="today">Hôm nay</button><button type="button" class="sp-tab sp-act" data-tab="scan">Quét mã</button></div>'
    + '<div class="sp-pane" data-pane="radar"><canvas class="sp-radar"></canvas>'
    + '<div class="sp-gauge"><div class="sp-gauge-bar"><div class="sp-gauge-fill"></div><div class="sp-gauge-mark"></div></div><div class="sp-gauge-txt"><span class="sp-g-left">—</span><span class="sp-g-right">—</span></div></div>'
    + '<div class="sp-symbol-wrap"><span class="sp-symbol-label">SYMBOL</span><button type="button" class="sp-symbol-step sp-act" data-symbol-step="-1" aria-label="Cặp tiền trước">‹</button><select class="sp-symbol-picker" aria-label="Chọn cặp tiền"></select><button type="button" class="sp-symbol-step sp-act" data-symbol-step="1" aria-label="Cặp tiền tiếp theo">›</button></div></div>'
    + '<div class="sp-pane" data-pane="check"><div class="sp-checks"></div><div class="sp-verdict">—</div></div>'
    + '<div class="sp-pane" data-pane="today"><div class="sp-line"></div><div class="sp-sum sp-sum-sig">—</div><div class="sp-res"></div><div class="sp-sum sp-sum-res">—</div></div>'
    + '<div class="sp-pane" data-pane="scan"><div class="sp-scanlist"></div><div class="sp-sum sp-sum-scan">—</div></div>'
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
  return Array.isArray(events) ? events.map(e => ({
    ...e,
    timeMs: Date.parse(e && e.time ? e.time : '')
  })).filter(e => Number.isFinite(e.timeMs)) : [];
}
function spRelevantNewsEvents() {
  const sym = String($('symbol')?.value || '').toUpperCase().replace(/[^A-Z]/g, '');
  const currencies = sym.length >= 6 ? [sym.slice(0,3), sym.slice(3,6)] : null;
  return spSettingsNewsEvents().filter(e => {
    const cur = String(e.currency || '').toUpperCase();
    return e.timeMs >= Date.now() - 10 * 60000 && (!currencies || cur === 'ALL' || currencies.includes(cur));
  }).sort((a,b) => a.timeMs - b.timeMs);
}
function spNewsLine() {
  const settings = (typeof eaState !== 'undefined' && eaState.settings) ? eaState.settings : null;
  if (!settings || !Object.prototype.hasOwnProperty.call(settings, 'news_events_json'))
    return { text:'Chưa đọc được lịch tin trong Settings', state:'warn' };
  const all = spSettingsNewsEvents(), relevant = spRelevantNewsEvents();
  if (!all.length) return { text:'Settings chưa cài mốc lịch tin nào', state:'ok' };
  if (!settings.news_filter_enabled)
    return { text:'Đã cài ' + all.length + ' mốc lịch tin · bộ lọc tin đang tắt', state:'warn' };
  const before = Math.max(0, Number(settings.news_block_before_min) || 0);
  const after = Math.max(0, Number(settings.news_block_after_min) || 0);
  const now = Date.now();
  const active = relevant.find(e => now >= e.timeMs - before * 60000 && now <= e.timeMs + after * 60000);
  if (active) return { text:'ĐANG TRONG KHUNG CHẶN · ' + String(active.currency || '') + ' · ' + String(active.title || 'Tin kinh tế'), state:'bad' };
  const next = relevant.find(e => e.timeMs > now);
  if (!next) return { text:'Đã cài ' + all.length + ' mốc · hiện không có tin sắp tới cho mã này', state:'ok' };
  const when = new Date(next.timeMs).toLocaleTimeString('vi-VN', { timeZone:'Asia/Ho_Chi_Minh', hour:'2-digit', minute:'2-digit' });
  const mins = Math.max(0, Math.round((next.timeMs - now) / 60000));
  const days = Math.floor(mins / 1440), hours = Math.floor((mins % 1440) / 60), remain = mins % 60;
  const duration = [days ? days + ' ngày' : '', hours ? hours + ' giờ' : '', remain && !days ? remain + ' phút' : ''].filter(Boolean).join(' ');
  return { text:(mins <= 30 ? 'SẮP CÓ TIN ' : 'Tin tiếp theo ') + when + ' · còn ' + (duration || 'dưới 1 phút') + ' · ' + String(next.currency || '') + ' · ' + String(next.title || 'Tin kinh tế'), state:mins <= 30 ? 'warn' : '' };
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
function spTradeChatLines() {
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
    lines.push('Nhện đang chăm ' + positions.length + ' vị thế trên ' + symbols.slice(0, 4).join(', ') + (symbols.length > 4 ? ' và các mã khác' : '') + '.');
    lines.push('Sổ lệnh hiện ' + (net > 0 ? 'đang xanh +' : net < 0 ? 'đang đỏ ' : 'đang cân bằng ') + net.toFixed(2) + ' USD · BUY ' + buys + ' / SELL ' + sells + '.');
    const best = [...positions].sort((a,b) => (Number(b.profit)||0) - (Number(a.profit)||0))[0];
    if (best) lines.push('Con nhện đang để mắt tới ' + String(best.symbol || 'vị thế') + ' · P/L ' + ((Number(best.profit)||0) > 0 ? '+' : '') + (Number(best.profit)||0).toFixed(2) + ' USD.');
    const protectedCount = positions.filter(p => {
      const d = String(p.type || p.direction || p.side || '').toUpperCase();
      const buy = d === 'BUY' || d === 'POSITION_TYPE_BUY' || d === '0' || Number(p.type) === 0;
      const sell = d === 'SELL' || d === 'POSITION_TYPE_SELL' || d === '1' || Number(p.type) === 1;
      const entry = Number(p.entry), sl = Number(p.sl);
      return entry > 0 && sl > 0 && ((buy && sl >= entry) || (sell && sl <= entry));
    }).length;
    if (protectedCount) lines.push(protectedCount + ' vị thế đã có SL ở vùng bảo vệ entry · nhện vẫn tiếp tục theo dõi.');
    if (pending.length) lines.push('Ngoài vị thế đang chạy, còn ' + pending.length + ' lệnh chờ đang nằm trên lưới.');
    return lines;
  }
  if (pending.length) {
    const symbols = [...new Set(pending.map(p => String(p.symbol || '').toUpperCase()).filter(Boolean))];
    return [
      'Chưa có vị thế khớp, nhưng ' + pending.length + ' lệnh chờ vẫn đang đợi trên ' + symbols.slice(0,4).join(', ') + '.',
      'Nhện đang canh các mức giá chờ · chưa có lệnh nào khớp thì chưa có P/L thả nổi.'
    ];
  }
  return [];
}
function spQuietMarketChatLines() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Ho_Chi_Minh', weekday:'long', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(now);
  const get = k => parts.find(p => p.type === k)?.value || '';
  const weekday = get('weekday'), hour = Number(get('hour')), minute = get('minute');
  const symbol = String($('symbol')?.value || 'mã đang xem').toUpperCase();
  const d1 = spD1Trend();
  const count = spPool.size;
  const lines = [];
  if (hour >= 0 && hour < 4) lines.push('Đêm đã sâu rồi · nhện vẫn kiên nhẫn quan sát, không phải chuyển động nào cũng đáng giăng tơ.');
  else if (hour >= 10 && hour < 12) lines.push('Buổi sáng đang trôi qua · nhện rà lại nhịp giá trước khi thị trường sôi động hơn.');
  else if (hour >= 12 && hour < 14) lines.push('Đến giờ nghỉ trưa · nhện tranh thủ đọc lại dấu chân giá trên biểu đồ.');
  else if (hour >= 17 && hour < 20) lines.push('Buổi tối bắt đầu · dòng tiền Âu-Mỹ có thể làm nhịp thị trường đổi khác.');
  else if (hour >= 20 || hour < 1) lines.push('Phiên Mỹ đang là tâm điểm · nhện chú ý biến động, nhưng không vội kết luận.');
  else lines.push('Nhện đang tuần tra ' + symbol + ' · chờ giá để lại dấu chân rõ ràng hơn.');
  lines.push(d1 === 'UP' ? 'Khung ngày đang nghiêng lên · nhện ghi nhận xu hướng, vẫn cần giá xác nhận ở khung nhỏ.'
    : d1 === 'DOWN' ? 'Khung ngày đang nghiêng xuống · nhện ghi nhận áp lực giảm, chưa tự suy diễn điểm vào.'
    : d1 === 'FLAT' ? 'D1 đang khá phẳng · thị trường có vẻ đang kể câu chuyện giằng co.'
    : 'Nhện đang chờ thêm dữ liệu D1 để đọc bức tranh lớn.');
  lines.push(count ? 'Hôm nay nhện đã lưu ' + count + ' dấu hiệu phân kỳ · đang phân loại tín hiệu mới và tín hiệu cũ.'
    : 'Tấm lưới hôm nay còn yên ắng · nhện đang dò pivot, vùng giá và nhịp RSI.');
  lines.push('Mỗi cây nến là một manh mối · nhện không cần đoán trước, chỉ cần đọc đúng điều giá đang thể hiện.');
  lines.push('Không có lệnh cũng là một trạng thái bình thường · nhện vẫn có việc: quan sát, ghi nhớ và chờ xác nhận.');
  if (weekday === 'Friday' && hour >= 20) lines.push('Thứ Sáu về cuối ngày · nhện kiểm tra lịch cuối tuần trước khi thị trường đóng cửa.');
  return lines;
}
function spSpiderChat(panel, mood) {
  const stateEl = panel.querySelector('.sp-state'), moodEl = panel.querySelector('.sp-mood');
  if (!stateEl || !moodEl) return;
  if (typeof spProbe !== 'undefined' && spProbe.active && spProbe.chatTitle) {
    const priorChat = moodEl._spiderChat;
    if (priorChat && priorChat.timer) { clearTimeout(priorChat.timer); priorChat.timer = 0; }
    stateEl.textContent = spProbe.chatTitle;
    moodEl.textContent = spProbe.chatText || 'Nhện đang tuần tra vùng dữ liệu vừa chọn…';
    moodEl.classList.remove('sp-act','sp-link'); moodEl.removeAttribute('role'); delete moodEl.dataset.k;
    return;
  }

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
    const candidates = [latest, latestRealtimeSignal, ...(Array.isArray(rtSignals) ? rtSignals : [])];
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
    ...quietLines.map(text => ({ state:'NHỆN QUAN SÁT', text, kind:'quiet' })),
    ...divergence.map(text => ({ state:'THỊ TRƯỜNG', text, kind:'divergence' })),
    ...(session ? [{ state:'PHIÊN', text:session.text.replace(/^Phiên:\s*/, ''), kind:'session' }] : []),
    ...(news ? [{ state:'LỊCH TIN', text:news.text, kind:'news' }] : [])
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
  // Tin tức
  if (spNews == null) items.push({ label: 'Tin tức', state: 'unk', text: 'Chưa có dữ liệu' });
  else if (spNews.blocked) items.push({ label: 'Tin tức', state: 'bad', text: 'Đang chặn: ' + (spNews.reason || 'có tin') });
  else items.push({ label: 'Tin tức', state: 'ok', text: 'An toàn' });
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
  const score = spNum(sig && sig.score), vr = spNum(sig && sig.volume_ratio);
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
    { name: 'Điểm', s: score == null ? null : spClamp(score / 100), t: score == null ? '—' : score.toFixed(0) },
    { name: 'Lệch RSI', s: diff == null ? null : spClamp(diff / 15), t: diff == null ? '—' : diff.toFixed(1) },
    { name: 'Volume', s: vr == null ? null : spClamp((vr - 0.8) / 1.2), t: vr == null ? '—' : vr.toFixed(1) + 'x' },
    { name: 'K.cách', s: dist == null ? null : (dist >= 8 && dist <= 30 ? 1 : dist >= 5 && dist <= 40 ? 0.6 : 0.3), t: dist == null ? '—' : String(dist) },
    { name: 'Vùng RSI', s: zone == null ? null : spClamp((zone - 45) / 30), t: zone == null ? '—' : zone.toFixed(0) },
    { name: 'D1', s: d1s, t: d1t },
    { name: 'Tin', s: spNews == null ? null : (spNews.blocked ? 0.05 : 1), t: spNews == null ? '—' : (spNews.blocked ? 'Chặn' : 'OK') },
  ];
}

function spDrawMiniSpider(ctx, x, y, r, color, phase = 0, heading = 0, curl = 0) {
  // Nhện 3 đốt chân, thân bóng 3D, mắt phát sáng; cùng bộ khớp với nhện bò trên tơ SL/TP.
  const k = r / 5.2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.scale(k, k);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // quầng sáng + bóng đổ
  const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, 10);
  halo.addColorStop(0, color + '55'); halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
  const legX = [2.4, 0.9, -0.7, -2.2], legB = [-0.75, -0.3, 0.2, 0.65];
  for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
    const side = sideIndex === 0 ? 1 : -1;
    for (let i = 0; i < 4; i++) {
      const sw = Math.sin(phase + i * Math.PI / 2 + (side > 0 ? Math.PI : 0)) * 0.48;
      const lift = Math.max(0, Math.cos(phase + i * Math.PI / 2 + (side > 0 ? Math.PI : 0))) * 0.5;
      const a = Math.PI / 2 + legB[i] + sw;
      const hx = legX[i], hy = side * 1.6;
      const ls = 1 - 0.5 * curl;
      const mx = hx + 1.6 * ls * Math.cos(a - 0.5), my = hy + side * (1.6 * ls * Math.sin(a - 0.5) + 0.6);   // khớp đùi, nhô lên
      const kx = mx + 3.4 * ls * Math.cos(a), ky = my + side * 3.4 * ls * Math.sin(a);
      const a2 = a + 0.85 + lift * 0.4 + curl * 1.5;
      const fx = kx + 3.6 * ls * Math.cos(a2), fy = ky + side * 3.6 * ls * Math.sin(a2);
      ctx.strokeStyle = color; ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(mx, my); ctx.lineTo(kx, ky); ctx.stroke();
      ctx.lineWidth = 0.65; ctx.strokeStyle = '#ecfeff';
      ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
      ctx.fillStyle = '#ecfeff'; ctx.beginPath(); ctx.arc(kx, ky, 0.5, 0, Math.PI * 2); ctx.fill();
    }
  }
  const body = (cx, rx, ry, lite) => {
    const g = ctx.createRadialGradient(cx - rx * .35, -ry * .4, 0.2, cx, 0, Math.max(rx, ry) * 1.2);
    g.addColorStop(0, lite); g.addColorStop(.55, color); g.addColorStop(1, '#06121f');
    ctx.fillStyle = g; ctx.strokeStyle = 'rgba(236,254,255,.75)'; ctx.lineWidth = 0.55;
    ctx.beginPath(); ctx.ellipse(cx, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  };
  body(-2.1, 3.5, 2.7, '#ffffff');
  // hoa văn lưng (đồng hồ cát)
  ctx.fillStyle = 'rgba(5,13,24,.55)';
  ctx.beginPath(); ctx.moveTo(-4.2, -1.1); ctx.lineTo(-2.1, 0); ctx.lineTo(-4.2, 1.1); ctx.lineTo(-0.2, 0.0); ctx.closePath(); ctx.fill();
  body(2.7, 2.2, 2.0, '#ffffff');
  // mắt phát sáng
  ctx.shadowColor = '#fff'; ctx.shadowBlur = 3;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(3.7, -1.0, 0.8, 0, Math.PI * 2); ctx.arc(3.7, 1.0, 0.8, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0; ctx.fillStyle = '#06121f';
  ctx.beginPath(); ctx.arc(3.95, -1.0, 0.38, 0, Math.PI * 2); ctx.arc(3.95, 1.0, 0.38, 0, Math.PI * 2); ctx.fill();
  // răng nanh
  ctx.strokeStyle = '#ecfeff'; ctx.lineWidth = 0.5;
  ctx.beginPath(); ctx.moveTo(4.7, -0.5); ctx.lineTo(5.6, -0.3); ctx.moveTo(4.7, 0.5); ctx.lineTo(5.6, 0.3); ctx.stroke();
  ctx.restore();
}

let spRadarRaf = 0, spRadarCanvas = null, spRadarNodes = [], spRadarSide = null;
let spRadarPulseAt = 0, spRadarLastRTKey = '';
// Trạng thái dùng chung giữa nhện radar và nhện bắn tơ; không tạo RAF/timer mới.
let spiderSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
let spiderTradeSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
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
    spDrawRadar(canvas, spRadarNodes, spRadarSide, now);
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
function spDrawRadar(canvas, nodes, side, now = performance.now()) {
  if (!canvas || !canvas.clientWidth) return;
  const signature = nodes.map(nd => nd.name + ':' + (nd.s == null ? '-' : nd.s.toFixed(3)) + ':' + nd.t).join('|');
  if (canvas.dataset.spSignature !== signature) {
    canvas.dataset.spSignature = signature;
    canvas._spChangedAt = now;
  }
  const changeAge = now - (canvas._spChangedAt || now);
  const w = canvas.clientWidth, h = canvas.clientHeight || 150;
  const dpr = Math.max(1, Number(window.devicePixelRatio) || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const n = nodes.length, cx = w / 2, cy = h / 2 + 2, R = Math.min(w / 2 - 34, h / 2 - 22);
  const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
  const pt = (i, f) => [cx + Math.cos(ang(i)) * R * f, cy + Math.sin(ang(i)) * R * f];
  spDrawWeb(ctx, cx, cy, R, n, ang, now);
  // Tia quét radar quay liên tục quanh mạng nhện.
  const sweep = (now / 1900) % (Math.PI * 2) - Math.PI / 2;
  ctx.save();
  // Chỉ giữ vùng quét hình quạt, không vẽ tia vàng sắc chạy quanh radar.
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, sweep - 0.36, sweep); ctx.closePath();
  ctx.fillStyle = 'rgba(255,176,72,.16)'; ctx.fill();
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
    if (changeAge >= 0 && changeAge < 1100) {
      const flash = 1 - changeAge / 1100;
      ctx.beginPath(); ctx.arc(x, y, 4 + (1 - flash) * 13, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,239,166,' + (flash * 0.8) + ')'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(x, y, 3.2 + pulse * 0.8, 0, Math.PI * 2); ctx.fillStyle = spColor(nd.s); ctx.fill();
    const lx = cx + Math.cos(ang(i)) * (R + 13), ly = cy + Math.sin(ang(i)) * (R + 13);
    ctx.textAlign = Math.abs(Math.cos(ang(i))) < 0.25 ? 'center' : Math.cos(ang(i)) > 0 ? 'left' : 'right';
    const lxx = Math.abs(Math.cos(ang(i))) < 0.25 ? lx : lx + (Math.cos(ang(i)) > 0 ? -4 : 4);
    ctx.fillStyle = '#8aa3b9'; ctx.fillText(nd.name, lxx, ly - 5);
    ctx.fillStyle = spColor(nd.s); ctx.fillText(nd.t, lxx, ly + 5);
  });
  // Nhện bò trên chính các đoạn thẳng nối các đỉnh tín hiệu (Tin → Giá → RSI...).
  // Không bò theo vòng lưới cố định; vị trí luôn bám theo giá trị radar hiện tại.
  if (n >= 2) {
    const vertices = nodes.map((nd, i) => pt(i, nd.s == null ? 0.06 : Math.max(0.06, nd.s)));
    // Nhện Radar tuần tra chậm, độc lập tốc độ với nhện trên chart.
    // Liên kết chỉ đổi màu/nhãn, không kéo Radar chạy nhanh theo tiến trình chart.
    const radarLink = spiderTradeSharedLink.active ? spiderTradeSharedLink : spiderSharedLink;
    const linkMatches = radarLink.active
      && String($('symbol').value || '').toUpperCase() === radarLink.symbol;
    const crawl = (now / 14500) % n;
    const edge = Math.floor(crawl), along = crawl - edge;
    const [ax, ay] = vertices[edge];
    const [bx, by] = vertices[(edge + 1) % n];
    const sx = ax + (bx - ax) * along;
    const sy = ay + (by - ay) * along;
    const heading = Math.atan2(by - ay, bx - ax);
    const linkedColor = linkMatches
      ? (radarLink.phase === 'danger' ? '#fb8796' : radarLink.phase === 'carry' ? '#ffe08a' : '#8debd1')
      : '#ffc16b';
    spDrawMiniSpider(ctx, sx, sy, 3.8, linkedColor, now / 150, heading + Math.sin(now / 650) * 0.10);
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
      return { k: 'happy', state: 'SẮP CHẠM TP', text: 'Nhện áp sát mục tiêu, đang canh chốt lời' };
    if (protectedSL)
      return { k: 'happy', state: 'ĐANG BẢO VỆ', text: countText + ' · Nhện đã kéo tơ bảo vệ vốn' };
    if (net > 0)
      return { k: 'happy', state: 'ĐANG CÓ LỜI', text: countText + ' · Nhện đang cố gắng giữ đà lợi nhuận +' + net.toFixed(2) + ' USD' };
    if (net < 0)
      return { k: 'sad', state: 'ĐANG ÂM', text: countText + ' · Nhện đang căng tơ phòng thủ ' + net.toFixed(2) + ' USD' };
    return { k: 'prey', state: 'ĐANG THEO DÕI', text: countText + ' · Nhện bám sát biến động, chờ cơ hội' };
  }
  if (spNews && spNews.blocked) return { k: 'alert', state: 'CẢNH BÁO', text: 'Tin tức đang chặn, nhện giữ tơ lại' };
  if (checks.outOfHours) return { k: 'sleep', state: 'NGỦ', text: 'Ngoài giờ giao dịch, nhện nghỉ một nhịp…' };
  if (latest && String(latest.signal_type || '').toUpperCase() === 'RT') {
    const age = now - (Number(latest.signal_time) - brokerOffsetSec);
    if (age >= -60 && age < 300) return { k: 'prey', state: 'BẮT MỒI', text: 'Tín hiệu realtime vừa xuất hiện, nhện đang giăng tơ!' };
  }
  if (other) {
    const sd = spSideOf(other), sc = spNum(other.score);
    return { k: 'prey', state: 'MÃ KHÁC', link: other, text: String(other.symbol || '') + ' vừa có tín hiệu ' + (sd === 'BUY' ? '▲' : '▼') + (sc == null ? '' : ' ' + sc.toFixed(0)) + ', chạm để xem' };
  }
  if (results.length) {
    if (results[0].profit > 0) return { k: 'happy', state: 'VỪA THẮNG', text: 'Nhiệm vụ trước đã xong, nhện đang tuần tra tiếp' };
    if (results[0].profit < 0) return { k: 'sad', state: 'VỪA THUA', text: 'Nhện vừa khép lại một lệnh, đang tìm nhịp mới' };
  }
  return latest ? { k: '', state: 'CHỜ XÁC NHẬN', text: 'Nhện đã thấy tín hiệu, đang chờ nến xác nhận' } : { k: '', state: 'ĐANG TUẦN TRA', text: 'Chưa có lệnh, nhện đang tuần tra tìm tín hiệu…' };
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
  const score = spNum(signal.score);
  if (score != null) lines.push('Độ mạnh tín hiệu ' + score.toFixed(0) + '/100 · ' + (score >= 75 ? 'khá nổi bật' : score >= 55 ? 'mức trung bình' : 'cần thận trọng'));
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
  if (spTab !== 'radar' || panel.hidden) spStopRadarAnimation();
  spSpiderChat(panel, mood);
  const toggle = panel.querySelector('.sp-min-toggle');
  toggle.textContent = spCollapsed ? '+' : '−';
  toggle.setAttribute('aria-expanded', String(!spCollapsed));

  const dirEl = panel.querySelector('.sp-dir');
  dirEl.textContent = side === 'BUY' ? '▲ BUY' : side === 'SELL' ? '▼ SELL' : '—';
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
  symEl.textContent = displaySymbol + (displayTf ? ' · ' + displayTf : '') + profitSuffix;
  symEl.classList.toggle('profit', hasOpenProfit && totalSymbolProfit >= 0);
  symEl.classList.toggle('loss', hasOpenProfit && totalSymbolProfit < 0);
  panel.querySelector('.sp-type').textContent = latest ? String(latest.signal_type || '—') : '—';

  const score = spNum(latest && latest.score);
  const badge = panel.querySelector('.sp-badge');
  const showOtherBadge = !!(other && (!latest || signalKey(other) !== signalKey(latest)));
  if (showOtherBadge) {
    const osd = spSideOf(other), osc = spNum(other.score);
    badge.textContent = String(other.symbol || '') + ' ' + (osd === 'BUY' ? '▲' : '▼') + (osc == null ? '' : ' ' + osc.toFixed(0));
    badge.dataset.k = signalKey(other);
  } else {
    badge.textContent = latest && String(latest.symbol || '').toUpperCase() !== currentSymbol
      ? '' : (side ? (side === 'BUY' ? '▲ ' : '▼ ') + (score == null ? '' : score.toFixed(0)) : '');
    delete badge.dataset.k;
  }
  badge.classList.toggle('other', showOtherBadge);
  badge.classList.toggle('sp-act', showOtherBadge);
  badge.classList.toggle('sell', !showOtherBadge && side === 'SELL');

  panel.querySelectorAll('.sp-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === spTab));
  panel.querySelectorAll('.sp-pane').forEach(p => p.classList.toggle('on', p.dataset.pane === spTab));

  // Gauge điểm so với ngưỡng STRONG
  const thr = spNum(latest && latest.strong_threshold);
  const fill = panel.querySelector('.sp-gauge-fill'), mark = panel.querySelector('.sp-gauge-mark');
  fill.style.width = (score == null ? 0 : spClamp(score / 100) * 100) + '%';
  fill.classList.toggle('strong', score != null && thr != null && thr > 0 && score >= thr);
  mark.style.display = thr > 0 ? 'block' : 'none';
  if (thr > 0) mark.style.left = spClamp(thr / 100) * 100 + '%';
  panel.querySelector('.sp-g-left').textContent = score == null ? '0/100' : score.toFixed(0) + '/100 · ' + String(latest.strength || '').toUpperCase();
  panel.querySelector('.sp-g-right').textContent = thr > 0 ? 'Ngưỡng STRONG ' + thr.toFixed(0) : '';

  if (spTab === 'radar') {
    spStartRadarAnimation(panel.querySelector('.sp-radar'), spNodes(latest, side), side);
  } else {
    spStopRadarAnimation();
  }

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
    line.innerHTML = dots.length ? dots.map((s, i) => {
      const sell = spSideOf(s) === 'SELL', rt = String(s.signal_type || '').toUpperCase() === 'RT';
      const t = new Date((Number(s.signal_time || s.time2) - brokerOffsetSec) * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
      if (rt) return '<span class="sp-dot sell-' + (sell ? '1' : '0') + ' ' + (sell ? 'sell ' : '') + 'rt" aria-label="' + esc((sell ? 'SELL ' : 'BUY ') + s.symbol + ' ' + t) + '"><em></em><small>' + t + '</small></span>';
      return '<span class="sp-dot ' + (sell ? 'sell ' : '') + 'hist" aria-label="' + esc((sell ? 'SELL ' : 'BUY ') + s.symbol + ' ' + t) + '"><em></em><small>' + t + '</small></span>';
    }).join('') : '<span class="sp-sum">Chưa có tín hiệu hôm nay cho mã này</span>';
    panel.querySelector('.sp-sum-sig').textContent = dots.length ? dots.length + ' tín hiệu hôm nay' : '';
    const wins = results.filter(r => r.profit > 0).length, losses = results.filter(r => r.profit < 0).length;
    const net = results.reduce((a, r) => a + r.profit, 0);
    panel.querySelector('.sp-res').innerHTML = results.slice(0, 16).reverse().map(r => '<i class="' + (r.profit < 0 ? 'l' : '') + '" title="' + esc(r.symbol || '') + '"></i>').join('');
    panel.querySelector('.sp-sum-res').textContent = results.length
      ? 'Hôm nay: ' + wins + ' thắng · ' + losses + ' thua · ' + (net > 0 ? '+' : '') + net.toFixed(2) : 'Hôm nay chưa có lệnh đóng';
  }
  if (spTab === 'scan') spRenderScan(panel, checks);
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
    const side = spSideOf(s), score = spNum(s.score);
    const ck = sym === cur ? curChecks : spChecks(side);
    let vd, cls;
    if (sym === cur) { vd = ck.verdict.replace('CHƯA CÓ TÍN HIỆU CHO MÃ NÀY', '—'); cls = ck.vcls; }
    else if (ck.items.slice(0, 3).some(x => x.state === 'bad')) { vd = 'NÊN CHỜ'; cls = 'bad'; }
    else { vd = 'MỞ MÃ ĐỂ DÒ'; cls = ''; }
    return { sym, s, side, score, vd, cls };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 8);
  const list = panel.querySelector('.sp-scanlist');
  list.innerHTML = rows.length ? rows.map(r => {
    const t = new Date((ts(r.s) - brokerOffsetSec) * 1000).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
    return '<button type="button" class="sp-row sp-act' + (r.sym === cur ? ' cur' : '') + '" data-k="' + esc(signalKey(r.s)) + '" aria-label="' + esc(r.sym + ' ' + r.side) + '">'
      + '<span class="d ' + (r.side === 'BUY' ? 'buy' : 'sell') + '">' + (r.side === 'BUY' ? '▲' : '▼') + '</span>'
      + '<span class="s">' + esc(r.sym) + '</span><span class="tf">' + esc(String(r.s.timeframe || '')) + ' · ' + t + '</span>'
      + '<span class="sc" style="color:' + spColor(r.score == null ? null : r.score / 100) + '">' + (r.score == null ? '—' : r.score.toFixed(0)) + '</span>'
      + '<i class="vd ' + r.cls + '" title="' + esc(r.vd) + '"></i></button>';
  }).join('') : '<span class="sp-sum">Chưa có tín hiệu nào hôm nay</span>';
  const none = allSyms.filter(x => !best.has(x)).length;
  panel.querySelector('.sp-sum-scan').textContent = rows.length
    ? rows.length + ' mã có tín hiệu' + (none > 0 ? ' · ' + none + ' mã chưa có' : '') + ' · chạm để mở · chấm xám: mở mã để dò đủ' : '';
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

async function spPollNews() {
  if (!apiAccessGranted) return;
  // Chỉ đồng bộ cấu hình Settings (/api/settings); tuyệt đối không đọc /api/news/feed hoặc ForexFactory.
  await syncEaSettings();
  spRefreshNewsStateFromSettings();
  spiderPlusRefresh();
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
  if (!spFinale.raf) spFinale.raf = requestAnimationFrame(spFinaleTick);
}
function spFinaleTick(now) {
  spFinale.raf = 0;
  const cv = spFinale.cv;
  if (!cv || !cv.isConnected) { spFinale.list = []; return; }
  const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.max(1, Number(window.devicePixelRatio) || 1);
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
    }, true);
  }
  if (activeRealDragItem && activeRealDragItem.captureEl && activeRealDragItem.captureEl.isConnected) return;
  const stageRect = stage.getBoundingClientRect(), host = $('priceChart').getBoundingClientRect();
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
      const y1 = oy + yl, mx = (xE + xr) / 2, my = (y0 + y1) / 2 + 6;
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
    if (!es) { es = { dx: 0, tx: 0, fx: 1, state: 'pause', until: performance.now() + 800, phase: 0, look: 0, seed: Math.random() * 50 }; spEntry.set(ticket, es); }
    // Chừa khoảng an toàn cho vùng bắt chạm, nhưng nhện vẫn áp sát mép trái chart.
    es.min = (ox + 25) - xE; es.max = (xr - 34) - xE;
    if (es.max < es.min) es.max = es.min;
    if (es.edgeDir == null) es.edgeDir = -1;
    es.dx = Math.min(es.max, Math.max(es.min, es.dx));
    html += '<line x1="' + (xE + es.min).toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + (xE + es.max).toFixed(1) + '" y2="' + y0.toFixed(1) + '" stroke="rgba(147,197,253,.28)" stroke-width="1" stroke-dasharray="1.5 4" stroke-linecap="round" pointer-events="none"/>'
      + '<g class="st-dead-end" transform="translate(' + (ox + 8).toFixed(1) + ' ' + y0.toFixed(1) + ')" pointer-events="none"><path d="M0 -13 V13 M-4 -10 L4 -10 M-4 10 L4 10" fill="none" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round" opacity=".58"/><circle r="4" fill="#fbbf24" opacity=".12"/></g>'
      + (svg.dataset.entryGuideTicket === ticket ? '<line class="st-entry-guide" x1="' + ox.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + (xr - 2).toFixed(1) + '" y2="' + y0.toFixed(1) + '" stroke="#93c5fd" stroke-width="1.35" stroke-dasharray="6 4" opacity=".95" pointer-events="none"/>' : '');
    const lotV = Number(p.volume ?? p.lots ?? p.lot);
    const isBuyP = /BUY|^0$/i.test(String(p.direction ?? p.type ?? p.side ?? ''));
    const lotTag = Number.isFinite(lotV) && lotV > 0
      ? '<text class="st-lot" y="-17" text-anchor="middle" pointer-events="none" style="font:800 10px system-ui,sans-serif;paint-order:stroke;stroke:rgba(5,13,24,.95);stroke-width:3px;fill:' + (isBuyP ? '#86efac' : '#fda4af') + '">' + (isBuyP ? '▲ ' : '▼ ') + lotV.toFixed(2) + '</text>' : '';
    const profitV = Number(p.profit);
    const profitTag = Number.isFinite(profitV)
      ? '<text class="st-profit" y="-30" text-anchor="middle" pointer-events="none" style="font:900 10px system-ui,sans-serif;paint-order:stroke;stroke:rgba(5,13,24,.96);stroke-width:3.5px;fill:' + (profitV > 0.004 ? '#86efac' : profitV < -0.004 ? '#fda4af' : '#e2e8f0') + '">' + (profitV > 0.004 ? '+' : profitV < -0.004 ? '−' : '') + Math.abs(profitV).toFixed(2) + '</text>' : '';
    html += '<g class="st-spider" data-ticket="' + ticket + '" data-ex="' + xE.toFixed(1) + '" data-ey="' + y0.toFixed(1) + '" transform="translate(' + (xE + es.dx).toFixed(1) + ' ' + y0.toFixed(1) + ')"><circle class="st-grab" r="22"/><circle class="st-halo" r="11"/><circle class="st-edge-alert" r="18" fill="none" stroke="#fbbf24" stroke-width="2" opacity="0" pointer-events="none"/><g class="st-sp-body" transform="scale(1.5)"' + '>' + (spEnsureSpiderAssets(), spSpiderMarkup({ legStroke: '#bfdbfe', abdFill: '#60a5fa', headFill: '#93c5fd' })) + '</g>' + profitTag + lotTag + '</g>';
  });
  svg.innerHTML = html;
  spGeo = geo;
  spCrawlStart();
}
// ===== Nhện bò sống động trên tơ SL/TP =====
let spGeo = [];
const spCrawl = { svg: null, map: new Map(), raf: 0, last: 0 };
let spCrawlHiddenAt = 0;
// Tạm dừng chuyển động nhện khi người dùng kéo thang giá bên phải.
// Không tích lũy dt trong lúc kéo để nhện không chạy bù khi thả tay.
let spPriceScaleDrag = null;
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
const SP_LEG_X = [2.4, 0.9, -0.7, -2.2], SP_LEG_B = [-0.75, -0.3, 0.2, 0.65];

// ===== Bộ nhện SVG dùng chung (cùng kiểu nhện radar): chân 3 đốt, thân bóng, mắt sáng =====
function spEnsureSpiderAssets() {
  if (document.getElementById('spSpiderDefs')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = '<svg id="spSpiderDefs" width="0" height="0" style="position:absolute;pointer-events:none" aria-hidden="true"><defs><radialGradient id="spShade" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#020a14" stop-opacity=".6"/></radialGradient></defs></svg>';
  document.body.appendChild(wrap.firstChild);
  const st = document.createElement('style');
  st.id = 'spSpiderStyle';
  st.textContent = '.sp-sh{fill:url(#spShade);pointer-events:none}.sp-mk{fill:rgba(5,13,24,.5)}.sp-sheen{fill:rgba(255,255,255,.5)}'
    + '.sp-tibx{fill:none;stroke:#ecfeff;stroke-width:.65;stroke-linecap:round;opacity:.9}.sp-eyex{filter:drop-shadow(0 0 1.2px #fff)}'
    + '.sp-fang{fill:none;stroke:#ecfeff;stroke-width:.5;stroke-linecap:round}.sp-bodyx{stroke:rgba(236,254,255,.8);stroke-width:.55}'
    + '#spiderWebFx .sp-shot-legs{stroke-width:1.15;stroke-linejoin:round}#spiderWebFx .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 0 5px rgba(45,212,191,.8))}'
    + '#spiderWebFx.sp-sell .sp-shot-spider{filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 0 5px rgba(240,107,126,.85))}';
  document.head.appendChild(st);
}
function spLegGeom(k, side, sw, lift = 0) {
  const a = Math.PI / 2 + SP_LEG_B[k] + sw;
  const hx = SP_LEG_X[k], hy = side * 1.6;
  const mx = hx + 1.6 * Math.cos(a - 0.5), my = hy + side * (1.6 * Math.sin(a - 0.5) + 0.6);
  const kx = mx + 3.4 * Math.cos(a), ky = my + side * 3.4 * Math.sin(a);
  const a2 = a + 0.85 + lift * 0.4;
  return [hx, hy, mx, my, kx, ky, kx + 3.6 * Math.cos(a2), ky + side * 3.6 * Math.sin(a2)];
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
  const abd = o.abdFill ? ' fill="' + o.abdFill + '"' : ' class="sp-shot-abdomen sp-bodyx"';
  const head = o.headFill ? ' fill="' + o.headFill + '"' : ' class="sp-shot-body sp-bodyx"';
  const bx = o.abdFill ? ' stroke="rgba(236,254,255,.8)" stroke-width=".55"' : '';
  return fem + tib
    + '<ellipse cx="-2.1" cy="0" rx="3.5" ry="2.7"' + abd + bx + '/><ellipse cx="-2.1" cy="0" rx="3.5" ry="2.7" class="sp-sh"/>'
    + '<path class="sp-mk" d="M-4.2 -1.1 L-2.1 0 L-4.2 1.1 L-0.2 0 Z"/>'
    + '<ellipse class="sp-sheen" cx="-3" cy="-1.1" rx="1.4" ry=".6" transform="rotate(-18 -3 -1.1)"/>'
    + '<circle cx="2.7" cy="0" r="2.1"' + head + bx + '/><circle cx="2.7" cy="0" r="2.1" class="sp-sh"/>'
    + '<circle class="sp-eyex" cx="3.7" cy="-1" r=".8" fill="#fff"/><circle class="sp-eyex" cx="3.7" cy="1" r=".8" fill="#fff"/>'
    + '<g class="sp-shot-pupils"><circle cx="3.95" cy="-1" r=".38" fill="#06121f"/><circle cx="3.95" cy="1" r=".38" fill="#06121f"/></g>'
    + '<path class="sp-fang" d="M4.7 -.5 L5.6 -.3 M4.7 .5 L5.6 .3"/>';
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

function spCrawlStop() {
  if (spCrawl.raf) cancelAnimationFrame(spCrawl.raf);
  spCrawl.raf = 0;
  if (spCrawl.svg) { spCrawl.svg.remove(); spCrawl.svg = null; }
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
  if (spPriceScaleDrag) {
    // Cập nhật mốc thời gian liên tục nhưng không chạy mô phỏng khi đang kéo trục giá.
    spCrawl.last = now;
    return;
  }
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
  for (const ticket of byTicket.keys()) {
    const es = spEntry.get(ticket);
    const node = es && document.querySelector('#spiderTradeFx .st-spider[data-ticket="' + ticket + '"]');
    if (!node || node.classList.contains('st-drag-source')) continue;
    const body = node.querySelector('.st-sp-body');
    if (!body) continue;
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
    if (es.state === 'walk') {
      const dir = Math.sign(es.tx - es.dx) || 1;
      spd = (16 + 14 * Math.max(0, -mood)) * (mood > 0.3 ? 0.7 : 1);
      es.dx += dir * Math.min(Math.abs(es.tx - es.dx), spd * dt);
      es.fxT = dir;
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
    es.fx += ((es.fxT || 1) - es.fx) * Math.min(1, dt * 7);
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
    }
    // Neo đường tơ SL/TP đi theo nhện Entry trên trục Entry, không lấy nhịp nhún thân.
    // Hình học đường bò sẽ được kéo theo có độ trễ ở tick SL/TP để tránh giật.
    const anchorX = ex + es.dx, anchorY = ey;
    for (const anchorGeo of (byTicket.get(ticket) || [])) {
      anchorGeo.entryX = anchorX;
      anchorGeo.entryY = anchorY;
    }
    body.setAttribute('transform', 'rotate(' + (lookAng * Math.sign(es.fx || 1) * 57.3).toFixed(1) + ') scale(' + (1.5 * es.fx * breathe).toFixed(3) + ' ' + (1.5 * breathe).toFixed(3) + ')');
    if (!es.legs || !es.legs[0] || !es.legs[0].isConnected) {
      es.legs = [...body.querySelectorAll('.sp-fem')]; es.tibs = [...body.querySelectorAll('.sp-tibx')];
    }
    if (es.legs.length === 8) {
      spSvgLegs(es.legs, es.tibs, es.phase, moving ? 0.5 : 0.1, moving);
      if (rest) { // vẫy cặp chân trước
        [0, 4].forEach(i => { const side = i < 4 ? 1 : -1; const gg = spLegGeom(0, side, -0.9 + rest, 0); es.legs[i].setAttribute('d', 'M' + gg[0] + ' ' + gg[1] + ' L' + gg[2].toFixed(2) + ' ' + gg[3].toFixed(2) + ' L' + gg[4].toFixed(2) + ' ' + gg[5].toFixed(2)); es.tibs[i].setAttribute('d', 'M' + gg[4].toFixed(2) + ' ' + gg[5].toFixed(2) + ' L' + gg[6].toFixed(2) + ' ' + gg[7].toFixed(2)); });
      }
    }
    body.style.filter = mood > 0.3 ? 'drop-shadow(0 0 5px rgba(253,230,138,.95))' : mood < -0.3 ? 'drop-shadow(0 0 5px rgba(251,113,133,.95))' : 'drop-shadow(0 1px 2px rgba(0,0,0,.5))';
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
      pathGeo.my = (pathGeo.y0 + pathGeo.y1) / 2 + 6 + flexY;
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
      c.silkAnchor.style.opacity = (anchorOn * .9).toFixed(2);
      c.silkGrip.setAttribute('cx', ax.toFixed(1)); c.silkGrip.setAttribute('cy', ay.toFixed(1));
      c.silkGrip.style.stroke = col;
      c.silkGrip.style.opacity = (anchorOn * .85).toFixed(2);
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
  } else if (btn.classList.contains('sp-tab')) {
    spTab = btn.dataset.tab; spStore.set(SP_LS.tab, spTab);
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
  setInterval(spPollNews, 60000);
  setInterval(() => { const p = $('spiderScanner'); if (p && !p.hidden && !document.hidden) spDrawTradeSilk(); }, 500);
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
  installSpiderPanelDrag(panel, host);
  positionSpiderScanner();
  spiderPlusInit();
  return panel;
}
function installSpiderPanelDrag(panel, host) {
  if (!panel || panel.dataset.dragReady === '1') return;
  panel.dataset.dragReady = '1';
  let drag = null;
  const stopChartEvent = event => {
    event.stopPropagation();
    if (event.cancelable) event.preventDefault();
  };
  panel.addEventListener('pointerdown', event => {
    // Nút D1 tự chặn pointerdown ở chính nó để vẫn nhận được click.
    if (event.target.closest('.sp-view-toggle,.sp-act,.sp-symbol-picker')) return;
    if (event.button > 0) return;
    stopChartEvent(event);
    const panelRect = panel.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    drag = {
      pointerId: event.pointerId,
      offsetX: event.clientX - panelRect.left,
      offsetY: event.clientY - panelRect.top,
      hostRect,
      width: panelRect.width,
      height: panelRect.height
    };
    panel.classList.add('sp-dragging');
    panel.style.left = (panelRect.left - hostRect.left) + 'px';
    panel.style.top = (panelRect.top - hostRect.top) + 'px';
    panel.style.bottom = 'auto';
    panel.style.right = 'auto';
    panel.dataset.userPositioned = '1';
    try { panel.setPointerCapture(event.pointerId); } catch (_) {}
  }, true);
  // Chặn pointerdown của nút ở pha bubble: target vẫn nhận pointer/click,
  // nhưng chart cha không nhận được thao tác chạm nút.
  panel.addEventListener('pointerdown', event => {
    if (event.target.closest('.sp-view-toggle,.sp-act')) event.stopPropagation();
  });
  panel.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    stopChartEvent(event);
    const maxLeft = Math.max(0, drag.hostRect.width - drag.width);
    const maxTop = Math.max(0, drag.hostRect.height - drag.height);
    const left = Math.min(maxLeft, Math.max(0, event.clientX - drag.hostRect.left - drag.offsetX));
    const top = Math.min(maxTop, Math.max(0, event.clientY - drag.hostRect.top - drag.offsetY));
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  }, true);
  const finishDrag = event => {
    if (!drag || (event.pointerId != null && event.pointerId !== drag.pointerId)) return;
    stopChartEvent(event);
    const pointerId = drag.pointerId;
    drag = null;
    panel.classList.remove('sp-dragging');
    try { if (panel.hasPointerCapture(pointerId)) panel.releasePointerCapture(pointerId); } catch (_) {}
  };
  panel.addEventListener('pointerup', finishDrag, true);
  panel.addEventListener('pointercancel', finishDrag, true);
  panel.addEventListener('lostpointercapture', finishDrag, true);
  ['click','dblclick','wheel'].forEach(type => panel.addEventListener(type, event => event.stopPropagation(), true));
}

function positionSpiderScanner() {
  const panel = $('spiderScanner');
  const stage = document.querySelector('.chart-stage');
  const chart = $('priceChart');
  if (!panel || !stage || !chart) return;
  if (panel.dataset.userPositioned === '1') return;
  // Mặc định ghim Spider ở góc trái bên trên chart-stage; người dùng vẫn kéo được.
  panel.style.left = '8px';
  panel.style.right = 'auto';
  panel.style.top = '8px';
  panel.style.bottom = 'auto';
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
// Đồng hồ animation chỉ chạy khi trang đang hiển thị; thời gian ở nền không làm nhện tua nhanh.
let spiderFxHiddenAt = document.hidden ? performance.now() : 0;
let spiderFxHiddenTotal = 0;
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
  return now - spiderFxHiddenTotal - (spiderFxHiddenAt ? Math.max(0, now - spiderFxHiddenAt) : 0);
}
let spiderFxLastSignal = null;
let spiderFxLastBars = null;
let spiderFxLastRsi = null;
// Lưu dấu tối đa 4 cặp pivot đã được phát; chỉ là lớp hiển thị, không tạo tín hiệu mới.
let spiderFxMemories = [];
function stopSpiderSignalAnimation() {
  // Dừng animation cũ ngay khi RSI không còn cặp phân kỳ được renderer xác nhận.
  if (spiderFxFrame) cancelAnimationFrame(spiderFxFrame);
  spiderFxFrame = 0;
  spiderFxQueue = [];
  spiderFxQueueRunning = false;
  spiderFxLastSignal = null;
  spiderFxLastBars = null;
  spiderFxLastRsi = null;
  spiderSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
  spiderTradeSharedLink = { active:false, symbol:'', phase:'idle', progress:0, prey:'' };
  $('spiderWebFx')?.remove();
  spiderFxMode = 'idle';
  spiderPatrolBars = null;
}
function resetSpiderForSymbolChange() {
  // Mỗi lần đổi symbol, xoá toàn bộ trạng thái hiển thị của mã trước
  // để panel bắt đầu đọc dữ liệu mới từ đầu, không giữ tín hiệu cũ.
  stopSpiderSignalAnimation();
  spiderFxMemories = [];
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
  if (spiderFxFrame || !spiderFxLastSignal || !spiderFxLastBars) return;
  requestAnimationFrame(() => animateSpiderSignalCarry(spiderFxLastSignal, spiderFxLastBars, spiderFxLastRsi || []));
}

let spiderFxMode = 'idle';
let spiderPatrolBars = null;
let spiderPatrolSymbol = '';
function startSpiderZigZagPatrol(bars) {
  if (!Array.isArray(bars) || bars.length < 12) {
    stopSpiderSignalAnimation();
    return;
  }
  const symbol = String($('symbol')?.value || '').toUpperCase();
  if (spiderFxFrame && spiderFxMode === 'patrol' && spiderPatrolSymbol === symbol) {
    spiderPatrolBars = bars;
    return;
  }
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
  patrolTrail.setAttribute('stroke-width','1.65');
  patrolTrail.setAttribute('stroke-linecap','round');
  patrolTrail.setAttribute('stroke-linejoin','round');
  patrolTrail.setAttribute('opacity','0.72');

  const spider = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  spider.setAttribute('class', 'sp-shot-spider');
  const _sp_legs = spSpiderParts(spider);
  const legs = _sp_legs.legs, tibs = _sp_legs.tibs;
  svg.classList.remove('sp-sell', 'sp-realtime', 'sp-fx-fade');
  svg.replaceChildren(patrolTrail, preyGlow, preyCore, preyTag, spider);

  let lastPaintAt = 0;
  let patrolPauseStarted = 0;
  let patrolHoldUntil = 0;
  let patrolClockAt = spiderFxActiveTime();
  let route = [];
  let routeKey = '';
  let routeLength = 0;
  let segmentStarts = [];
  let routeStarted = spiderFxActiveTime();
  const rebuildRoute = () => {
    const data = spiderPatrolBars;
    if (!Array.isArray(data) || data.length < 12) return;
    // Chỉ dùng các pivot ZigZag đã xác nhận, không lấy high/low nến đang chạy làm mồi.
    const nextRoute = buildSpiderZigZagPivots(data).slice(-8)
      .map(p => ({time:p.time, price:p.price, type:p.type}));
    if (nextRoute.length < 2) return;
    const key = nextRoute.map(p => [p.time,p.price,p.type].join(':')).join('|');
    if (key !== routeKey) {
      routeKey = key;
      route = nextRoute;
      routeStarted = spiderFxActiveTime();
    }
    segmentStarts = [];
    routeLength = 0;
    const stageRect = stage.getBoundingClientRect();
    const priceRect = $('priceChart').getBoundingClientRect();
    const ox = priceRect.left-stageRect.left, oy = priceRect.top-stageRect.top;
    const coords = route.map(p => ({
      x: ox + priceChart.timeScale().timeToCoordinate(p.time),
      y: oy + candleSeries.priceToCoordinate(p.price)
    }));
    // Nối pivot cuối cùng tới giá đóng cửa của cây nến hiện tại.
    const currentBar = data[data.length - 1];
    if (currentBar && Number.isFinite(Number(currentBar.close))) {
      coords.push({
        x: ox + priceChart.timeScale().timeToCoordinate(Number(currentBar.time)),
        y: oy + candleSeries.priceToCoordinate(Number(currentBar.close))
      });
    }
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
    if (!svg.isConnected || spiderFxMode !== 'patrol') { spiderFxFrame=0; return; }
    const motionNow = spiderFxActiveTime(now);

    // Đóng băng tiến trình bò, nhưng vẫn cập nhật tọa độ theo chart mỗi frame.
    // Nhờ vậy nhện và đường ZigZag luôn neo vào đúng nến/mức giá khi kéo thang giá.
    const chartBeingDragged = typeof isChartPointerDown !== 'undefined' && isChartPointerDown;
    if (chartBeingDragged) {
      if (!patrolPauseStarted) patrolPauseStarted = motionNow;
    } else if (patrolPauseStarted) {
      patrolPauseStarted = 0;
      patrolHoldUntil = motionNow + 280;
    }
    const freezePatrolClock = chartBeingDragged || motionNow < patrolHoldUntil;
    if (freezePatrolClock) routeStarted += Math.max(0, motionNow - patrolClockAt);
    patrolClockAt = motionNow;

    // Trong lúc kéo/zoom, cập nhật đường và tọa độ ở mọi frame để ZigZag
    // bám sát vị trí mới của nến; trạng thái bò vẫn được đóng băng.
    if (!chartBeingDragged && !freezePatrolClock && now-lastPaintAt < 33) {
      spiderFxFrame=requestAnimationFrame(tick);
      return;
    }
    lastPaintAt=now;
    rebuildRoute();
    const coords = route._coords || [];
    if (coords.length >= 2 && routeLength > 0) {
      const width=Math.max(1,stage.clientWidth), height=Math.max(1,stage.clientHeight);
      svg.setAttribute('viewBox','0 0 '+width+' '+height);
      svg.setAttribute('width',width); svg.setAttribute('height',height);

      // Đi theo ZigZag tới nến hiện tại, sau đó quay ngược đúng tuyến cũ.
      // Nhện luôn hiện; mỗi lần chạm pivot trên cả hai chiều đều phát sáng và cập nhật mồi.
      const waypointCount = Math.min(route.length, coords.length - 1);
      if (waypointCount >= 1) {
        const contactMs = 360;
        const endIndex = coords.length - 1;
        const path = [];
        for (let i = 0; i <= endIndex; i++) path.push(i);
        for (let i = endIndex - 1; i >= 0; i--) path.push(i);

        const phases = [];
        let cycleMs = 0;
        for (let k = 1; k < path.length; k++) {
          const fromIndex = path[k-1], toIndex = path[k];
          const from = coords[fromIndex], to = coords[toIndex];
          const d = Math.hypot(to.x-from.x,to.y-from.y);
          const travel = Math.max(700, d/24*1000);
          phases.push({kind:'move',fromIndex,toIndex,duration:travel});
          cycleMs += travel;
          if (toIndex < waypointCount) {
            phases.push({kind:'touch',pivotIndex:toIndex,duration:contactMs});
            cycleMs += contactMs;
          }
        }
        // Dừng ngắn tại điểm xuất phát rồi lặp lại, không ẩn hoặc tạo lại nhện.
        phases.push({kind:'pause',pivotIndex:0,duration:520});
        cycleMs += 520;

        let phaseTime = (motionNow-routeStarted) % cycleMs;
        let currentPhase = phases[phases.length-1];
        for (const phase of phases) {
          if (phaseTime < phase.duration) { currentPhase=phase; break; }
          phaseTime -= phase.duration;
        }

        let pos, angle=0, moving=false, touching=false, carriedPivotIndex=0;
        // Xác định pivot gần nhất đã được chạm trước pha hiện tại.
        for (const phase of phases) {
          if (phase === currentPhase) break;
          if (phase.kind === 'touch' || phase.kind === 'pause') carriedPivotIndex=phase.pivotIndex;
        }
        if (currentPhase.kind === 'move') {
          const from=coords[currentPhase.fromIndex], to=coords[currentPhase.toIndex];
          const t=Math.max(0,Math.min(1,phaseTime/currentPhase.duration));
          pos={x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t};
          angle=Math.atan2(to.y-from.y,to.x-from.x);
          moving=true;
        } else {
          touching=currentPhase.kind==='touch';
          carriedPivotIndex=currentPhase.pivotIndex;
          const p=coords[carriedPivotIndex];
          pos={x:p.x,y:p.y};
          if (carriedPivotIndex>0) {
            const prev=coords[carriedPivotIndex-1];
            angle=Math.atan2(p.y-prev.y,p.x-prev.x);
          } else {
            const next=coords[1];
            angle=Math.atan2(next.y-p.y,next.x-p.x);
          }
        }

        // Đường đi chỉ hiện phía sau nhện: kéo dài khi đi tới, thu ngắn khi quay về.
        let trailPoints = [];
        if (currentPhase.kind === 'move' && currentPhase.fromIndex < currentPhase.toIndex) {
          for (let i=0;i<=currentPhase.fromIndex;i++) trailPoints.push(coords[i]);
          trailPoints.push(pos);
        } else if (currentPhase.kind === 'move' && currentPhase.fromIndex > currentPhase.toIndex) {
          for (let i=0;i<=currentPhase.toIndex;i++) trailPoints.push(coords[i]);
          trailPoints.push(pos);
        } else {
          for (let i=0;i<=Math.min(carriedPivotIndex,coords.length-1);i++) trailPoints.push(coords[i]);
        }
        if (currentPhase.kind === 'pause' && currentPhase.pivotIndex === 0) trailPoints = [];
        patrolTrail.setAttribute('d',trailPoints.length>1
          ? trailPoints.map((p,i)=>(i?'L':'M')+p.x.toFixed(2)+' '+p.y.toFixed(2)).join(' ')
          : '');

        const pivot=route[Math.min(carriedPivotIndex,route.length-1)];
        const prey=pivot?.type==='H'?'+H':'+L';
        const targetPoint=coords[Math.min(carriedPivotIndex,coords.length-1)];
        spider.setAttribute('transform','translate('+(pos.x+Math.sin(now/120)*.2)+' '+(pos.y+Math.cos(now/140)*.2)+') rotate('+(angle*180/Math.PI)+') scale(.98)');
        const legPhase=motionNow/(moving?90:150);
        spSvgLegs(legs,tibs,legPhase,moving?.5:.18,moving);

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
    spiderFxFrame=requestAnimationFrame(tick);
  };
  spiderFxFrame=requestAnimationFrame(tick);
}

function buildSpiderZigZagPivots(bars) {
  if (!Array.isArray(bars) || bars.length < 12) return [];
  const depth = 4, backstep = 3;
  let atrSum = 0, atrCount = 0;
  for (let i = 1; i < bars.length; i++) {
    const h = Number(bars[i]?.high), l = Number(bars[i]?.low), pc = Number(bars[i-1]?.close);
    if (![h,l,pc].every(Number.isFinite)) continue;
    atrSum += Math.max(h-l, Math.abs(h-pc), Math.abs(l-pc));
    atrCount++;
  }
  const atr = atrCount ? atrSum / atrCount : 0;
  const lastClose = Math.abs(Number(bars[bars.length-1]?.close) || 0);
  const deviation = Math.max(atr * 0.85, lastClose * 0.00008);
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
  const score = Number(signal?.score);
  const strength = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) / 100 : 0.5;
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
        anchor.setAttribute('cx', p2.x);
        anchor.setAttribute('cy', p2.y);
        spinner.setAttribute('cx', tipX);
        spinner.setAttribute('cy', tipY);
        spinner.style.opacity = firing ? String(1 - progress * .25) : '0';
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
        spider.setAttribute('transform', 'translate(' + (displayX + Math.sin(now / 95) * .35) + ' ' + (displayY + Math.cos(now / 110) * .3) + ') rotate(' + ((baseAngle + turn) * 180 / Math.PI) + ') scale(' + (observing ? '1.12' : (crawling ? '1.02' : '.94')) + ')');
        spSvgLegs(shotLegs, shotTibs, legPhase, observing ? 0.72 : 0.5, true);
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
// ===== Nhện thám hiểm: kéo con nhện đang bò sang vùng Volume / RSI / Giá để đọc & "nói" giá trị phân tích =====
const spProbe = { svg: null, g: null, legs: null, tibs: null, thread: null, guide: null, zone: null, bubble: null, pulse: null,
  active: false, dragging: false, parked: false, x: 0, y: 0, ax: 0, ay: 0, vx: 0, grabDx: 0, grabDy: 0,
  raf: 0, phase: 0, hideTimer: 0, typeTimer: 0, lastKey: '', orig: null, lastAnalysis: null,
  roam: null, roamAt: 0, scanAt: 0, lastChatAt: 0, chatTitle: '', chatText: '', pulseAt: 0, pulseKind: '' };

function spProbeEnsureUi() {
  const stage = document.querySelector('.chart-stage');
  if (!stage) return false;
  spEnsureSpiderAssets();
  if (!document.getElementById('spProbeStyle')) {
    const st = document.createElement('style');
    st.id = 'spProbeStyle';
    st.textContent = '#spiderProbeFx{position:absolute;inset:0;width:100%;height:100%;z-index:60;overflow:visible;pointer-events:none}'
      + '#spiderProbeFx .pr-thread{display:none}'
      + '#spiderProbeFx .pr-guide{stroke:rgba(253,230,138,.7);stroke-width:1;stroke-dasharray:3 4}'
      + '#spiderProbeFx .pr-pulse{fill:none;stroke:#facc15;stroke-width:1.5;opacity:0;filter:drop-shadow(0 0 5px rgba(250,204,21,.9))}'
      + '#spiderProbeFx .pr-spider{filter:drop-shadow(0 2px 3px rgba(0,0,0,.55)) drop-shadow(0 0 7px rgba(45,212,191,.85))}'
      + '.sp-probe-zone{position:absolute;z-index:58;pointer-events:none;border-radius:6px;border:1px dashed rgba(253,230,138,.7);background:rgba(253,230,138,.08);box-shadow:inset 0 0 18px rgba(253,230,138,.12);display:none;font:800 10px system-ui,sans-serif;color:#fde68a;letter-spacing:.08em;padding:3px 6px}'
      + '.sp-probe-bubble{position:absolute;z-index:61;pointer-events:auto;max-width:min(260px,78%);padding:8px 10px 9px;border-radius:12px;background:rgba(10,18,30,.94);border:1px solid rgba(94,234,212,.5);color:#e5f4f2;font:12px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.5),0 0 14px rgba(45,212,191,.18);display:none}'
      + '.sp-probe-bubble b.t{display:block;font-size:10px;letter-spacing:.09em;color:#5eead4;margin-bottom:3px}'
      + '.sp-probe-bubble .v{color:#fde68a;font-weight:700}.sp-probe-bubble .up{color:#4ade80}.sp-probe-bubble .dn{color:#fb7185}'
      + '.sp-probe-bubble .sum{margin-top:5px;padding-top:5px;border-top:1px solid rgba(148,163,184,.25);color:#cbd5e1}'
      + '.sp-probe-bubble:after{content:"";position:absolute;left:var(--tail,24px);bottom:-6px;width:10px;height:10px;background:inherit;border-right:1px solid rgba(94,234,212,.5);border-bottom:1px solid rgba(94,234,212,.5);transform:rotate(45deg)}'
      + '.sp-probe-bubble.below:after{bottom:auto;top:-6px;transform:rotate(225deg)}';
    document.head.appendChild(st);
  }
  if (!spProbe.svg || !spProbe.svg.isConnected) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.id = 'spiderProbeFx'; svg.setAttribute('aria-hidden', 'true');
    const guide = document.createElementNS(NS, 'line'); guide.setAttribute('class', 'pr-guide'); guide.style.display = 'none';
    const pulse = document.createElementNS(NS, 'circle'); pulse.setAttribute('class', 'pr-pulse'); pulse.setAttribute('r', '5');
    const thread = document.createElementNS(NS, 'path'); thread.setAttribute('class', 'pr-thread');
    const g = document.createElementNS(NS, 'g'); g.setAttribute('class', 'pr-spider');
    // Probe dùng đúng bộ hình nhện radar, nhưng khai báo màu tường minh để không rơi về fill đen ngoài #spiderWebFx.
    g.innerHTML = spSpiderMarkup({ legStroke: '#bfdbfe', abdFill: '#60a5fa', headFill: '#93c5fd' });
    const parts = { legs: [...g.querySelectorAll('.sp-fem')], tibs: [...g.querySelectorAll('.sp-tibx')] };
    svg.append(guide, thread, pulse, g);
    stage.appendChild(svg);
    spProbe.svg = svg; spProbe.g = g; spProbe.legs = parts.legs; spProbe.tibs = parts.tibs; spProbe.thread = thread; spProbe.guide = guide; spProbe.pulse = pulse;
    const zone = document.createElement('div'); zone.className = 'sp-probe-zone'; stage.appendChild(zone); spProbe.zone = zone;
    const bubble = document.createElement('div'); bubble.className = 'sp-probe-bubble'; stage.appendChild(bubble); spProbe.bubble = bubble;
    bubble.addEventListener('click', () => spProbeEnd(true));
  }
  return true;
}

function spProbeOrigSpider() {
  const el = document.querySelector('#spiderWebFx .sp-shot-spider');
  if (!el) return null;
  const svg = document.getElementById('spiderWebFx');
  if (svg && Number(getComputedStyle(svg).opacity) < 0.25) return null;
  return el;
}
function spProbeStageRect() { return document.querySelector('.chart-stage').getBoundingClientRect(); }

// ----- phân tích -----
function spProbeBarAt(clientX) {
  const bars = candleSeries.data() || [];
  if (!bars.length) return null;
  const pr = document.getElementById('priceChart').getBoundingClientRect();
  const logical = priceChart.timeScale().coordinateToLogical(clientX - pr.left);
  if (logical == null || !Number.isFinite(logical)) return null;
  const idx = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
  return { bars, idx, bar: bars[idx] };
}
function spProbeFmtTime(t) {
  const off = typeof brokerOffsetSec === 'number' ? brokerOffsetSec : 0;
  const d = new Date((Number(t) - off + 7 * 3600) * 1000);   // hiển thị GMT+7
  const p = n => String(n).padStart(2, '0');
  return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' ' + p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1);
}
function spProbeSignals() {
  const sym = String($('symbol')?.value || '').toUpperCase(), tf = String($('tf')?.value || '').toUpperCase();
  const list = typeof spPool !== 'undefined' && spPool instanceof Map ? [...spPool.values()] : [];
  return list.filter(s => String(s.symbol || '').toUpperCase() === sym && String(s.timeframe || '').toUpperCase() === tf);
}
function spProbeAnalyze(zone, clientX, clientY) {
  const at = spProbeBarAt(clientX);
  if (!at || !at.bar) return null;
  const { bars, idx, bar } = at;
  const sym = String($('symbol')?.value || '');
  const dg = typeof priceDigits === 'function' ? priceDigits(sym) : (typeof mt5Digits === 'number' ? mt5Digits : 5);
  const f = v => Number(v).toFixed(dg);
  const up = bar.close >= bar.open;
  // Volume
  const win = bars.slice(Math.max(0, idx - 20), idx).map(b => Number(b.volume)).filter(Number.isFinite);
  const avg = win.length ? win.reduce((a, b) => a + b, 0) / win.length : 0;
  const vol = Number(bar.volume) || 0;
  const ratio = avg > 0 ? vol / avg : 0;
  const prevVol = idx > 0 ? Number(bars[idx - 1].volume) || 0 : 0;
  const volTag = ratio >= 1.8 ? ['rất cao', 'up'] : ratio >= 1.2 ? ['cao', 'up'] : ratio >= 0.7 ? ['trung bình', ''] : ['thấp', 'dn'];
  const rank = (() => { const w = bars.slice(Math.max(0, idx - 49), idx + 1).map(b => Number(b.volume) || 0).sort((a, b) => a - b); return w.length ? Math.round(100 * (w.indexOf(vol) + 1) / w.length) : 0; })();
  // RSI
  const rsiData = typeof rsiSeries.data === 'function' ? (rsiSeries.data() || []) : [];
  const rsiAt = t => { const p = rsiData.find(x => x.time === t); return p && Number.isFinite(p.value) ? p.value : null; };
  const rsiV = rsiAt(bar.time), rsiPrev = idx >= 3 ? rsiAt(bars[idx - 3].time) : null;
  const rsiWindow = rsiData.filter(x => Number(x.time) <= Number(bar.time) && Number.isFinite(Number(x.value))).slice(-5).map(x => Number(x.value));
  const rsiAvg5 = rsiWindow.length ? rsiWindow.reduce((a,b) => a+b, 0) / rsiWindow.length : null;
  const rsiVsAvg = rsiV != null && rsiAvg5 != null ? rsiV - rsiAvg5 : null;
  const rsiTag = rsiV == null ? null : rsiV >= 70 ? ['quá mua', 'dn'] : rsiV <= 30 ? ['quá bán', 'up'] : rsiV >= 55 ? ['nghiêng tăng', 'up'] : rsiV <= 45 ? ['nghiêng giảm', 'dn'] : ['trung tính', ''];
  const rsiSlope = rsiV != null && rsiPrev != null ? rsiV - rsiPrev : null;
  const rsiIndex = rsiData.findIndex(x => x.time === bar.time);
  const rsiBefore = rsiIndex > 0 ? Number(rsiData[rsiIndex - 1].value) : null;
  const rsiAfter = rsiIndex >= 0 && rsiIndex < rsiData.length - 1 ? Number(rsiData[rsiIndex + 1].value) : null;
  const rsiPivot = rsiV != null && Number.isFinite(rsiBefore) && Number.isFinite(rsiAfter)
    ? (rsiV > rsiBefore && rsiV >= rsiAfter ? 'đỉnh RSI cục bộ' : rsiV < rsiBefore && rsiV <= rsiAfter ? 'đáy RSI cục bộ' : '')
    : '';
  const leftBars = bars.slice(Math.max(0, idx - 2), idx);
  const rightBars = bars.slice(idx + 1, Math.min(bars.length, idx + 3));
  const pricePivot = rightBars.length >= 1 && leftBars.length >= 1
    ? (bar.high >= Math.max(...leftBars.map(x => Number(x.high)), ...rightBars.map(x => Number(x.high))) ? 'đỉnh giá cục bộ'
      : bar.low <= Math.min(...leftBars.map(x => Number(x.low)), ...rightBars.map(x => Number(x.low))) ? 'đáy giá cục bộ' : '')
    : '';
  // Pivot / tín hiệu gần nhất
  const sigs = spProbeSignals();
  const tfSec = bars.length > 1 ? Math.abs(bars[1].time - bars[0].time) : 900;
  const near = sigs.map(s => {
    const d1 = Math.abs(Number(s.time1) - bar.time), d2 = Math.abs(Number(s.time2) - bar.time);
    return { s, d: Math.min(d1, d2), which: d1 <= d2 ? 1 : 2 };
  }).filter(x => x.d <= tfSec * 2).sort((a, b) => a.d - b.d)[0] || null;
  const body = Math.abs(bar.close - bar.open), range = Math.max(1e-12, bar.high - bar.low);
  const bodyPct = Math.round(100 * body / range);
  const upW = bar.high - Math.max(bar.open, bar.close), dnW = Math.min(bar.open, bar.close) - bar.low;
  const hdr = spProbeFmtTime(bar.time);
  const lines = []; let title = '';
  const cls = x => x ? ' class="' + x + '"' : '';
  if (zone === 'volume') {
    title = '📊 VOLUME · ' + hdr;
    lines.push('Volume <span class="v">' + vol.toLocaleString('en-US') + '</span> = <span class="v">' + (ratio ? ratio.toFixed(2) + '×' : 'n/a') + '</span> TB20 → <span' + cls(volTag[1]) + '>' + volTag[0] + '</span>');
    lines.push('Xếp hạng <span class="v">top ' + (100 - rank + 1) + '%</span> trong 50 nến · so nến trước ' + (prevVol > 0 ? (vol >= prevVol ? '<span class="up">+' : '<span class="dn">') + Math.round((vol / prevVol - 1) * 100) + '%</span>' : 'n/a'));
    lines.push('Nến <span' + cls(up ? 'up' : 'dn') + '>' + (up ? 'xanh' : 'đỏ') + '</span>, thân ' + bodyPct + '% biên độ');
    if (near && Number.isFinite(Number(near.s.volume_ratio)) && Number(near.s.volume_ratio) > 0) lines.push('Pivot ' + near.which + ' của tín hiệu: vol ' + Number(near.s.volume_ratio).toFixed(2) + '×');
  } else if (zone === 'rsi') {
    title = '📈 RSI · ' + hdr;
    if (rsiV == null) lines.push('Chưa có RSI cho nến này.');
    else {
      lines.push('RSI <span class="v">' + rsiV.toFixed(1) + '</span> → <span' + cls(rsiTag[1]) + '>' + rsiTag[0] + '</span>');
      if (rsiAvg5 != null) lines.push('SMA5 RSI <span class="v">' + rsiAvg5.toFixed(1) + '</span> · RSI lệch <span' + cls((rsiVsAvg || 0) >= 0 ? 'up' : 'dn') + '>' + ((rsiVsAvg || 0) >= 0 ? '+' : '') + rsiVsAvg.toFixed(1) + '</span>');
      if (rsiSlope != null) lines.push('So 3 nến trước: <span' + cls(rsiSlope >= 0 ? 'up' : 'dn') + '>' + (rsiSlope >= 0 ? '+' : '') + rsiSlope.toFixed(1) + '</span> (' + (rsiSlope >= 0 ? 'đang tăng' : 'đang giảm') + ')');
      lines.push('Cách 70: <span class="v">' + (70 - rsiV).toFixed(1) + '</span> · cách 30: <span class="v">' + (rsiV - 30).toFixed(1) + '</span>');
      if (rsiPivot) lines.push('<span class="up">' + rsiPivot + '</span> · RSI ' + rsiV.toFixed(1));
    }
    if (near && Number.isFinite(Number(near.s.rsi1)) && Number.isFinite(Number(near.s.rsi2))) {
      const dv = Number(near.s.rsi2) - Number(near.s.rsi1);
      lines.push('Phân kỳ ' + (String(near.s.direction).toUpperCase() === 'BUY' ? 'tăng' : 'giảm') + ': RSI <span class="v">' + Number(near.s.rsi1).toFixed(1) + ' → ' + Number(near.s.rsi2).toFixed(1) + '</span> (' + (dv >= 0 ? '+' : '') + dv.toFixed(1) + ')');
    }
  } else {
    const pr = document.getElementById('priceChart').getBoundingClientRect();
    const py = candleSeries.coordinateToPrice(clientY - pr.top);
    title = '🕷 GIÁ · ' + hdr;
    if (py != null && Number.isFinite(py)) {
      const cur = Number(latestMarketPrice) || bars[bars.length - 1].close;
      const diff = py - cur, pct = cur ? diff / cur * 100 : 0;
      const pip = Math.pow(10, dg >= 4 ? dg - 1 : dg > 2 ? dg - 1 : dg);   // pip tương đối: 4/5 số lẻ → 0.0001
      lines.push('Mức giá <span class="v">' + f(py) + '</span> · cách giá hiện tại <span' + cls(diff >= 0 ? 'up' : 'dn') + '>' + (diff >= 0 ? '+' : '') + (diff * pip).toFixed(1) + ' pip (' + pct.toFixed(2) + '%)</span>');
    }
    lines.push('O ' + f(bar.open) + ' · H ' + f(bar.high) + ' · L ' + f(bar.low) + ' · C ' + f(bar.close));
    lines.push('Nến <span' + cls(up ? 'up' : 'dn') + '>' + (up ? 'xanh' : 'đỏ') + '</span>, thân ' + bodyPct + '% · bóng trên ' + Math.round(100 * upW / range) + '% / dưới ' + Math.round(100 * dnW / range) + '%');
    if (pricePivot) lines.push('<span class="up">' + pricePivot + '</span> · ' + f(pricePivot === 'đỉnh giá cục bộ' ? bar.high : bar.low));
  }
  // Tổng hợp nến này
  const bits = [];
  if (ratio) bits.push('vol ' + ratio.toFixed(1) + '×');
  if (rsiV != null) bits.push('RSI ' + rsiV.toFixed(0));
  bits.push(up ? 'nến xanh' : 'nến đỏ');
  let verdict = '';
  if (rsiV != null && ratio) {
    if (up && ratio >= 1.2 && rsiV < 70) verdict = 'lực mua có volume xác nhận, RSI còn dư địa.';
    else if (up && rsiV >= 70) verdict = 'tăng nhưng RSI đã quá mua, coi chừng đảo chiều.';
    else if (!up && ratio >= 1.2 && rsiV > 30) verdict = 'lực bán có volume xác nhận, RSI còn dư địa giảm.';
    else if (!up && rsiV <= 30) verdict = 'giảm nhưng RSI đã quá bán, có thể hồi.';
    else if (ratio < 0.7) verdict = 'volume yếu, nhịp này thiếu sức thuyết phục.';
    else verdict = 'tín hiệu trung tính, chưa nghiêng rõ về bên nào.';
  }
  const sum = bits.join(' · ') + (verdict ? ' → ' + verdict : '');
  return { zone, title, lines, sum, barTime: bar.time, key: zone + '|' + bar.time + '|' + (zone === 'price' ? Math.round(clientY / 6) : '') };
}

function spProbeZoneOf(clientX, clientY) {
  const pr = document.getElementById('priceChart').getBoundingClientRect();
  const rr = document.getElementById('rsiChart').getBoundingClientRect();
  if (clientY >= rr.top && clientY <= rr.bottom) return { zone: 'rsi', rect: rr };
  if (clientY >= pr.top + pr.height * 0.82 && clientY <= pr.bottom) return { zone: 'volume', rect: { left: pr.left, right: pr.right, top: pr.top + pr.height * 0.82, bottom: pr.bottom - 24, width: pr.width, height: pr.height * 0.18 - 24 } };
  return { zone: 'price', rect: pr };
}

function spProbeAnalyzeOverview() {
  const bars = candleSeries && typeof candleSeries.data === 'function' ? (candleSeries.data() || []) : [];
  const visible = priceChart.timeScale().getVisibleLogicalRange();
  if (!visible || bars.length < 12) return null;
  const lo = Math.max(0, Math.floor(visible.from));
  const hi = Math.min(bars.length - 1, Math.ceil(visible.to));
  if (hi - lo < 10) return null;
  // Đánh giá cả vùng chart đang quan sát, ưu tiên 40 nến gần nhất trong vùng.
  const end = hi;
  const start = Math.max(lo, end - 39);
  const sample = bars.slice(start, end + 1);
  if (sample.length < 10) return null;
  const first = sample[0], last = sample[sample.length - 1];
  const pct = (a,b) => b ? (a / b - 1) * 100 : 0;
  const mean = a => a.length ? a.reduce((x,y) => x + y, 0) / a.length : 0;
  const ranges = sample.map(b => Math.max(0, Number(b.high) - Number(b.low)));
  const avgRangePct = mean(sample.map(b => Number(b.close) ? (Number(b.high)-Number(b.low))/Number(b.close)*100 : 0));
  const netPct = pct(Number(last.close), Number(first.close));
  const half = Math.max(4, Math.floor(sample.length / 2));
  const prevHalf = sample.slice(0, half), lastHalf = sample.slice(-half);
  const prevHigh = Math.max(...prevHalf.map(b => Number(b.high) || -Infinity));
  const lastHigh = Math.max(...lastHalf.map(b => Number(b.high) || -Infinity));
  const prevLow = Math.min(...prevHalf.map(b => Number(b.low) || Infinity));
  const lastLow = Math.min(...lastHalf.map(b => Number(b.low) || Infinity));
  const structureUp = lastHigh > prevHigh && lastLow > prevLow;
  const structureDown = lastHigh < prevHigh && lastLow < prevLow;
  const threshold = Math.max(0.025, avgRangePct * 0.32);
  let trend = Math.abs(netPct) <= threshold ? 'đi ngang' : netPct > 0 ? 'tăng' : 'giảm';
  if (structureUp && netPct > 0) trend = 'tăng';
  if (structureDown && netPct < 0) trend = 'giảm';
  const trendTone = trend === 'tăng' ? 'up' : trend === 'giảm' ? 'dn' : '';
  const structure = structureUp ? 'đỉnh/đáy sau cao hơn' : structureDown ? 'đỉnh/đáy sau thấp hơn' : 'cấu trúc chưa rõ';
  // Volume: so trung bình 5 nến mới nhất với 20 nến trước đó trong cùng vùng dữ liệu.
  const recent = sample.slice(-5), prior = sample.slice(-25, -5);
  const recentVol = mean(recent.map(b => Number(b.volume) || 0));
  const priorVol = mean(prior.map(b => Number(b.volume) || 0));
  const volRatio = priorVol > 0 ? recentVol / priorVol : 0;
  const upVol = recent.filter(b => Number(b.close) >= Number(b.open)).reduce((a,b) => a + (Number(b.volume)||0), 0);
  const downVol = recent.filter(b => Number(b.close) < Number(b.open)).reduce((a,b) => a + (Number(b.volume)||0), 0);
  const volSide = upVol > downVol * 1.18 ? 'nến tăng chiếm ưu thế' : downVol > upVol * 1.18 ? 'nến giảm chiếm ưu thế' : 'volume hai phía cân bằng';
  const volState = volRatio >= 1.5 ? 'tăng mạnh' : volRatio >= 1.15 ? 'nhích lên' : volRatio > 0 && volRatio <= 0.7 ? 'thấp' : 'bình thường';
  // RSI: đánh giá mức hiện tại, trung bình ngắn hạn và hướng động lượng.
  const rsiData = typeof rsiSeries?.data === 'function' ? (rsiSeries.data() || []) : [];
  const rsiByTime = new Map(rsiData.map(x => [String(x.time), Number(x.value)]));
  const rv = sample.map(b => rsiByTime.get(String(b.time))).filter(Number.isFinite);
  const rsiNow = rv.length ? rv[rv.length - 1] : null;
  const rsiRecent = rv.slice(-5), rsiPrior = rv.slice(-10, -5);
  const rsiAvg = mean(rsiRecent);
  const rsiDelta = rsiPrior.length ? rsiAvg - mean(rsiPrior) : null;
  const rsiState = rsiNow == null ? 'chưa đủ dữ liệu RSI'
    : rsiNow >= 70 ? 'quá mua' : rsiNow <= 30 ? 'quá bán'
    : rsiNow >= 60 ? 'động lượng tăng mạnh' : rsiNow >= 52 ? 'nghiêng tăng'
    : rsiNow <= 40 ? 'động lượng giảm mạnh' : rsiNow <= 48 ? 'nghiêng giảm' : 'trung tính';
  // Chỉ gọi là phân kỳ khi có tín hiệu đã được hệ thống ghi nhận trong vùng gần nhất.
  const sym = String($('symbol')?.value || '').toUpperCase();
  const tf = String($('tf')?.value || '').toUpperCase();
  const signals = typeof spPool !== 'undefined' && spPool instanceof Map ? [...spPool.values()] : [];
  const tfSec = sample.length > 1 ? Math.abs(Number(sample[sample.length-1].time) - Number(sample[sample.length-2].time)) : 900;
  const near = signals.filter(x => String(x.symbol||'').toUpperCase() === sym && String(x.timeframe||'').toUpperCase() === tf)
    .map(x => ({s:x, d:Math.min(Math.abs(Number(x.time2)-Number(last.time)), Math.abs(Number(x.time1)-Number(last.time)))}))
    .filter(x => Number.isFinite(x.d) && x.d <= tfSec * 8).sort((a,b) => a.d-b.d)[0];
  const divergence = near ? (String(near.s.direction).toUpperCase() === 'BUY' ? 'có phân kỳ tăng gần đây' : 'có phân kỳ giảm gần đây') : 'chưa thấy phân kỳ gần';
  let agreement = 'các chỉ báo chưa đồng thuận';
  if (trend === 'tăng' && rsiNow != null && rsiNow >= 52 && upVol >= downVol) agreement = 'giá, RSI và volume cùng nghiêng tăng';
  else if (trend === 'giảm' && rsiNow != null && rsiNow <= 48 && downVol >= upVol) agreement = 'giá, RSI và volume cùng nghiêng giảm';
  else if (trend === 'đi ngang') agreement = 'thị trường tích lũy, chưa có hướng rõ';
  else if ((trend === 'tăng' && rsiNow != null && rsiNow < 48) || (trend === 'giảm' && rsiNow != null && rsiNow > 52)) agreement = 'giá và RSI đang bất đồng, động lượng cần xác nhận';
  const volText = volRatio > 0 ? volRatio.toFixed(2) + '× so với 20 nến trước' : 'chưa đủ volume';
  const rsiText = rsiNow == null ? 'RSI chưa có' : 'RSI ' + rsiNow.toFixed(1) + (rsiDelta == null ? '' : (rsiDelta >= 0 ? ' (động lượng +' : ' (động lượng ') + rsiDelta.toFixed(1) + ')');
  const line1 = 'Xu hướng ' + trend + ' · ' + structure + ' · ' + (netPct >= 0 ? '+' : '') + netPct.toFixed(2) + '%';
  const volShort = volRatio > 0 ? volRatio.toFixed(1) + '×' : 'n/a';
  const rsiShort = rsiNow == null ? 'n/a' : rsiNow.toFixed(0) + (rsiDelta == null ? '' : (rsiDelta >= 1 ? ' ↑' : rsiDelta <= -1 ? ' ↓' : ' →'));
  const agreeShort = agreement.includes('cùng nghiêng tăng') ? 'đồng thuận tăng'
    : agreement.includes('cùng nghiêng giảm') ? 'đồng thuận giảm'
    : agreement.includes('tích lũy') ? 'đang tích lũy'
    : agreement.includes('bất đồng') ? 'giá/RSI bất đồng' : 'chưa đồng thuận';
  const sideShort = upVol > downVol * 1.18 ? 'nến tăng trội' : downVol > upVol * 1.18 ? 'nến giảm trội' : 'hai phía cân bằng';
  const divShort = near ? (String(near.s.direction).toUpperCase() === 'BUY' ? ' · phân kỳ tăng' : ' · phân kỳ giảm') : '';
  const line2 = 'Vol ' + volShort + ' (' + volState + ', ' + sideShort + ') · RSI ' + rsiShort + ' ' + rsiState + ' · ' + agreeShort + divShort;
  return {
    zone: 'overview',
    title: sym + ' ' + tf + ' · TỔNG QUAN THỊ TRƯỜNG',
    lines: [line1, line2],
    sum: line2,
    key: sym + '|' + tf + '|' + last.time + '|' + trend + '|' + Math.round(rsiNow || 0) + '|' + Math.round(volRatio * 10),
    hot: volRatio >= 1.5 || (rsiNow != null && (rsiNow >= 70 || rsiNow <= 30)) || !!near
  };
}

function spProbeRenderBubble(a, instant) {
  // Dùng đúng hai dòng chat Radar, không tạo bong bóng che chart.
  const panel = $('spiderScanner');
  const state = panel && panel.querySelector('.sp-state');
  const mood = panel && panel.querySelector('.sp-mood');
  const title = String(a.title || 'NHỆN THÁM HIỂM').replace(/^[^A-Z0-9]+/i, '');
  const detail = (a.lines || []).map(x => String(x).replace(/<[^>]*>/g, '')).slice(0, 2).join(' · ');
  spProbe.chatTitle = title.toUpperCase();
  spProbe.chatText = detail || String(a.sum || 'Đang rà soát vùng dữ liệu');
  if (state) state.textContent = spProbe.chatTitle;
  if (mood) {
    mood.textContent = spProbe.chatText;
    mood.classList.remove('sp-act','sp-link');
    mood.removeAttribute('role');
    delete mood.dataset.k;
  }
  if (spProbe.bubble) spProbe.bubble.style.display = 'none';
}
function spProbePositionBubble() {
  const b = spProbe.bubble; if (!b || b.style.display === 'none') return;
  const sr = spProbeStageRect();
  const w = b.offsetWidth, h = b.offsetHeight;
  let left = spProbe.x - 30; left = Math.max(6, Math.min(sr.width - w - 6, left));
  let top = spProbe.y - 34 - h, below = false;
  if (top < 6) { top = spProbe.y + 34; below = true; }
  b.classList.toggle('below', below);
  b.style.left = left + 'px'; b.style.top = top + 'px';
  b.style.setProperty('--tail', Math.max(10, Math.min(w - 24, spProbe.x - left - 5)) + 'px');
}

function spProbeUpdate(clientX, clientY, instant = false) {
  const z = spProbeZoneOf(clientX, clientY);
  const sr = spProbeStageRect();
  const zn = spProbe.zone;
  zn.style.display = 'block';
  zn.style.left = (z.rect.left - sr.left) + 'px'; zn.style.top = (z.rect.top - sr.top) + 'px';
  zn.style.width = z.rect.width + 'px'; zn.style.height = (z.rect.height || (z.rect.bottom - z.rect.top)) + 'px';
  zn.textContent = z.zone === 'volume' ? 'VOLUME' : z.zone === 'rsi' ? 'RSI' : 'GIÁ';
  // Mỗi vùng được đọc tại đúng cây nến mà nhện đang chạm trên đường tuần tra.
  const at = spProbeBarAt(clientX);
  const a = at ? spProbeAnalyze(z.zone, clientX, clientY) : spProbeAnalyzeOverview();
  if (!a) return;
  // vạch dọc snap vào giữa nến
  const snapAt = spProbeBarAt(clientX);
  const pr = document.getElementById('priceChart').getBoundingClientRect();
  if (snapAt) {
    const cx = priceChart.timeScale().logicalToCoordinate(snapAt.idx);
    if (cx != null) { spProbe.guide.setAttribute('x1', cx + pr.left - sr.left); spProbe.guide.setAttribute('x2', cx + pr.left - sr.left); spProbe.guide.setAttribute('y1', 0); spProbe.guide.setAttribute('y2', sr.height); spProbe.guide.style.display = ''; }
  }
  if (a.key !== spProbe.lastKey || instant) {
    spProbe.lastKey = a.key; spProbe.lastAnalysis = a;
    spProbeRenderBubble(a, instant || spProbe.dragging);
    const hot = !!a.hot;
    if (hot) { spProbe.pulseAt = performance.now(); spProbe.pulseKind = z.zone; }
  }
}

// ----- vẽ / vòng lặp -----

// Các điểm pivot ZigZag High/Low trong vùng chart đang nhìn thấy.
function spProbeFindPricePivots() {
  const bars = candleSeries?.data?.() || [];
  const visible = priceChart.timeScale().getVisibleLogicalRange();
  if (!visible || bars.length < 12) return [];
  const lo = Math.max(0, Math.floor(visible.from)), hi = Math.min(bars.length - 1, Math.ceil(visible.to));
  const pivots = buildSpiderZigZagPivots(bars.slice(Math.max(0, lo - 8), hi + 1))
    .map(p => ({...p, index:p.index + Math.max(0, lo - 8)}));
  const pr = document.getElementById('priceChart').getBoundingClientRect();
  const sr = spProbeStageRect();
  return pivots.map(p => {
    const x = priceChart.timeScale().timeToCoordinate(p.time);
    const y = candleSeries.priceToCoordinate(p.price);
    if (![x,y].every(Number.isFinite)) return null;
    return { ...p, x:x + pr.left - sr.left, y:y + pr.top - sr.top,
      clientX:x + pr.left, clientY:y + pr.top };
  }).filter(Boolean).slice(-12);
}

// Đường nhện tuần tra: SMA20 của volume hoặc SMA5 của RSI, lấy mẫu trên vùng nhìn thấy.
function spProbeFindAverageTrack(zone) {
  const bars = candleSeries?.data?.() || [];
  const visible = priceChart.timeScale().getVisibleLogicalRange();
  if (!visible || bars.length < 12) return [];
  const lo = Math.max(0, Math.floor(visible.from)), hi = Math.min(bars.length - 1, Math.ceil(visible.to));
  const pr = document.getElementById('priceChart').getBoundingClientRect();
  const rr = document.getElementById('rsiChart').getBoundingClientRect();
  const sr = spProbeStageRect();
  const series = zone === 'rsi' ? rsiSeries : volumeSeries;
  const data = zone === 'rsi' ? (rsiSeries?.data?.() || []) : (volumeSeries?.data?.() || []);
  const byTime = new Map(data.map(p => [String(p.time), Number(p.value)]));
  const period = zone === 'rsi' ? 5 : 20;
  const result = [];
  for (let i = Math.max(lo, period - 1); i <= hi; i += 2) {
    const vals = [];
    for (let j = i - period + 1; j <= i; j++) {
      const v = byTime.get(String(bars[j]?.time));
      if (Number.isFinite(v)) vals.push(v);
    }
    if (vals.length < Math.max(3, Math.ceil(period * .65))) continue;
    const avg = vals.reduce((a,b) => a+b, 0) / vals.length;
    const x = priceChart.timeScale().timeToCoordinate(bars[i].time);
    const y = series.priceToCoordinate(avg);
    const rect = zone === 'rsi' ? rr : pr;
    if (![x,y].every(Number.isFinite)) continue;
    const clientX = x + pr.left, clientY = y + rect.top;
    result.push({ x:clientX - sr.left, y:clientY - sr.top, clientX, clientY, avg, index:i });
  }
  return result;
}

function spProbeFindVolumeHotspots() {
  const bars = candleSeries && typeof candleSeries.data === 'function' ? (candleSeries.data() || []) : [];
  if (bars.length < 22) return [];
  const pr = document.getElementById('priceChart').getBoundingClientRect();
  const visible = priceChart.timeScale().getVisibleLogicalRange();
  if (!visible) return [];
  const lo = Math.max(20, Math.floor(visible.from));
  const hi = Math.min(bars.length - 1, Math.ceil(visible.to));
  if (hi <= lo) return [];
  // Chỉ quét phiên của cây nến mới nhất (theo GMT+7), không nhặt volume từ ngày cũ.
  const off = typeof brokerOffsetSec === 'number' ? brokerOffsetSec : 0;
  const dayKey = t => {
    const d = new Date((Number(t) - off + 7 * 3600) * 1000);
    return d.getUTCFullYear() + '-' + d.getUTCMonth() + '-' + d.getUTCDate();
  };
  const today = dayKey(bars[bars.length - 1].time);
  const found = [];
  for (let i = lo; i <= hi; i++) {
    if (dayKey(bars[i].time) !== today) continue;
    const vol = Number(bars[i].volume) || 0;
    const prev = bars.slice(Math.max(0, i - 20), i).map(x => Number(x.volume) || 0);
    if (!prev.length) continue;
    const avg = prev.reduce((a,b) => a+b, 0) / prev.length;
    const ratio = avg > 0 ? vol / avg : 0;
    if (ratio < 1.8) continue;
    const x = priceChart.timeScale().logicalToCoordinate(i);
    if (x == null || !Number.isFinite(x)) continue;
    found.push({ index:i, x:x + pr.left - spProbeStageRect().left, ratio, time:bars[i].time, volume:vol });
  }
  return found.sort((a,b) => b.ratio - a.ratio).slice(0, 5);
}

function spProbeFrame(now) {
  spProbe.raf = 0;
  if (!spProbe.active) return;
  const dt = Math.min(0.05, (now - (spProbe.last || now)) / 1000); spProbe.last = now;
  spProbe.phase += dt * (spProbe.dragging ? 14 : 3.4);
  if (spProbe.parked && spProbe.roam && !spProbe.dragging) {
    const r = spProbe.roam;
    // Bò tuần tra theo quỹ đạo bất quy tắc nhỏ, luôn nằm trong vùng người dùng chọn.
    const t = now / 1000;
    const rx = Math.min(30, Math.max(9, r.width * 0.16));
    const ry = Math.min(18, Math.max(7, r.height * 0.20));
    const nx = r.cx + Math.cos(t * 0.82) * rx + Math.sin(t * 1.47) * rx * 0.22;
    const ny = r.cy + Math.sin(t * 1.03) * ry + Math.cos(t * 1.71) * ry * 0.18;
    spProbe.x = Math.max(r.left + 9, Math.min(r.right - 9, nx));
    spProbe.y = Math.max(r.top + 9, Math.min(r.bottom - 9, ny));
    if (now >= spProbe.scanAt) {
      spProbe.scanAt = now + 2600;
      const sr = spProbeStageRect();
      if (r.zone === 'price') {
        // Quay về đúng cơ chế nhện pivot: lần lượt bò qua ZigZag High/Low đã xác nhận.
        const pivots = spProbeFindPricePivots();
        if (pivots.length) {
          const pick = pivots[(r.pivotIndex || 0) % pivots.length];
          r.pivotIndex = ((r.pivotIndex || 0) + 1) % pivots.length;
          r.targetX = pick.x; r.targetY = pick.y;
          r.targetBar = pick.index; r.targetType = pick.type;
          spProbe.guide.setAttribute('x1', pick.x); spProbe.guide.setAttribute('x2', pick.x);
          spProbe.guide.setAttribute('y1', r.top); spProbe.guide.setAttribute('y2', r.bottom);
          spProbe.guide.style.display = '';
          spProbeUpdate(pick.clientX, pick.clientY, true);
        }
      } else if (r.zone === 'volume' || r.zone === 'rsi') {
        // Tuần tra theo đường trung bình động của chính vùng được chọn.
        const track = spProbeFindAverageTrack(r.zone);
        if (track.length) {
          const pick = track[(r.trackIndex || 0) % track.length];
          r.trackIndex = ((r.trackIndex || 0) + 1) % track.length;
          r.targetX = pick.x; r.targetY = pick.y;
          spProbe.guide.setAttribute('x1', pick.x); spProbe.guide.setAttribute('x2', pick.x);
          spProbe.guide.setAttribute('y1', r.top); spProbe.guide.setAttribute('y2', r.bottom);
          spProbe.guide.style.display = '';
          spProbeUpdate(pick.clientX, pick.clientY, true);
        }
      }
      spProbeUpdate(Number.isFinite(r.targetX) ? r.targetX + sr.left : spProbe.x + sr.left,
        Number.isFinite(r.targetY) ? r.targetY + sr.top : spProbe.y + sr.top, false);
    }
    // Di chuyển mượt liên tục giữa các cột volume được phát hiện.
    if (Number.isFinite(r.targetX)) {
      const dx = r.targetX - spProbe.x, dy = r.targetY - spProbe.y;
      spProbe.x += dx * Math.min(1, dt * 3.2);
      spProbe.y += dy * Math.min(1, dt * 3.2);
    }
  }
  spProbe.vx += ((spProbe.dragging ? spProbe.vxT || 0 : (spProbe.parked ? Math.cos(now/1000*.82)*18 : 0)) - spProbe.vx) * Math.min(1, dt * 8);
  const tilt = Math.max(-28, Math.min(28, spProbe.vx * 0.12));
  // Giữ kích thước nhỏ như nhện radar gốc; không phóng đại probe.
  spProbe.g.setAttribute('transform', 'translate(' + spProbe.x.toFixed(1) + ' ' + spProbe.y.toFixed(1) + ') rotate(' + tilt.toFixed(1) + ') rotate(90) scale(1.0)');
  spSvgLegs(spProbe.legs, spProbe.tibs, spProbe.phase, spProbe.dragging ? 0.62 : 0.42, true);
  // Không kéo tơ từ vị trí cũ: nhện tự bò độc lập trên vùng đang quét.
  spProbe.thread.setAttribute('d', '');
  if (spProbe.pulse && spProbe.pulseAt) {
    const age = now - spProbe.pulseAt;
    if (age >= 0 && age < 850) {
      spProbe.pulse.setAttribute('cx', spProbe.x.toFixed(1)); spProbe.pulse.setAttribute('cy', spProbe.y.toFixed(1));
      spProbe.pulse.setAttribute('r', String(5 + age * 0.035));
      spProbe.pulse.style.opacity = String(0.85 * (1 - age / 850));
      spProbe.pulse.style.stroke = spProbe.pulseKind === 'rsi' ? '#a78bfa' : spProbe.pulseKind === 'volume' ? '#facc15' : '#5eead4';
    } else spProbe.pulse.style.opacity = '0';
  }
  const orig = spProbeOrigSpider(); if (orig) orig.style.visibility = 'hidden';
  spProbe.raf = requestAnimationFrame(spProbeFrame);
}

function spProbeStart(clientX, clientY) {
  if (!spProbeEnsureUi()) return false;
  const sr = spProbeStageRect();
  if (!spProbe.active) {
    const orig = spProbeOrigSpider();
    if (!orig) return false;
    const r = orig.getBoundingClientRect();
    spProbe.x = r.left + r.width / 2 - sr.left; spProbe.y = r.top + r.height / 2 - sr.top;
    spProbe.ax = spProbe.x; spProbe.ay = spProbe.y; spProbe.orig = orig;
    spProbe.active = true; spProbe.last = 0;
    spProbe.svg.style.display = '';
  }
  clearTimeout(spProbe.hideTimer);
  spProbe.dragging = true; spProbe.parked = false;
  spProbe.grabDx = spProbe.x - (clientX - sr.left); spProbe.grabDy = spProbe.y - (clientY - sr.top);
  if (!spProbe.raf) spProbe.raf = requestAnimationFrame(spProbeFrame);
  return true;
}
function spProbeMove(clientX, clientY) {
  const sr = spProbeStageRect();
  const nx = clientX - sr.left + spProbe.grabDx, ny = clientY - sr.top + spProbe.grabDy;
  spProbe.vxT = (nx - spProbe.x) * 30; spProbe.x = nx; spProbe.y = ny;
  spProbeUpdate(spProbe.x + sr.left, spProbe.y + sr.top);
}
function spProbeDrop() {
  spProbe.dragging = false; spProbe.parked = true; spProbe.vxT = 0;
  const sr = spProbeStageRect();
  const clientX = spProbe.x + sr.left, clientY = spProbe.y + sr.top;
  const z = spProbeZoneOf(clientX, clientY);
  spProbe.roam = {
    zone:z.zone,
    left:z.rect.left-sr.left, right:z.rect.right-sr.left,
    top:z.rect.top-sr.top, bottom:z.rect.bottom-sr.top,
    width:z.rect.width, height:z.rect.height,
    cx:spProbe.x, cy:spProbe.y
  };
  spProbe.ax = spProbe.x; spProbe.ay = spProbe.y;
  spProbe.scanAt = 0; spProbe.lastKey = '';
  spProbeUpdate(clientX, clientY, true);
  clearTimeout(spProbe.hideTimer);
  // Không tự biến mất: người dùng có thể tiếp tục kéo sang vùng khác; Escape để kết thúc.
  spProbe.hideTimer = 0;
}
function spProbeEnd() {
  clearTimeout(spProbe.hideTimer); clearTimeout(spProbe.typeTimer);
  spProbe.active = false; spProbe.dragging = false; spProbe.parked = false; spProbe.lastKey = ''; spProbe.roam = null; spProbe.chatTitle = ''; spProbe.chatText = '';
  if (spProbe.raf) cancelAnimationFrame(spProbe.raf); spProbe.raf = 0;
  if (spProbe.svg) spProbe.svg.style.display = 'none';
  if (spProbe.bubble) spProbe.bubble.style.display = 'none';
  if (spProbe.zone) spProbe.zone.style.display = 'none';
  if (spProbe.guide) spProbe.guide.style.display = 'none';
  if (spProbe.pulse) spProbe.pulse.style.opacity = '0';
  const panel = $('spiderScanner');
  if (panel) { const st = panel.querySelector('.sp-state'); const mo = panel.querySelector('.sp-mood'); if (st) st.textContent = ''; if (mo) mo.textContent = ''; }
  const orig = document.querySelector('#spiderWebFx .sp-shot-spider'); if (orig) orig.style.visibility = '';
}

function spProbeHitTest(clientX, clientY) {
  const sr = spProbeStageRect();
  if (spProbe.active) {
    const cx = spProbe.x + sr.left, cy = spProbe.y + sr.top;
    if (Math.hypot(clientX - cx, clientY - cy) <= 30) return true;
    return false;
  }
  const orig = spProbeOrigSpider(); if (!orig) return false;
  const r = orig.getBoundingClientRect();
  if (!(r.width > 0)) return false;
  return Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2)) <= Math.max(26, r.width * 0.8);
}

function spProbeInstall() {
  if (spProbe.installed) return;
  const stage = document.querySelector('.chart-stage');
  if (!stage) return;
  spProbe.installed = true;
  let pid = null;
  const down = (cx, cy, ev) => {
    if (!spProbeHitTest(cx, cy)) return false;
    if (!spProbeStart(cx, cy)) return false;
    ev.preventDefault(); ev.stopImmediatePropagation();
    return true;
  };
  stage.addEventListener('pointerdown', ev => {
    if (ev.button > 0 || pid != null) return;
    if (!down(ev.clientX, ev.clientY, ev)) return;
    pid = ev.pointerId;
    try { stage.setPointerCapture(pid); } catch (_) {}
  }, true);
  stage.addEventListener('pointermove', ev => { if (ev.pointerId === pid && spProbe.dragging) { ev.preventDefault(); ev.stopImmediatePropagation(); spProbeMove(ev.clientX, ev.clientY); } }, true);
  const up = ev => { if (ev.pointerId === pid) { try { stage.releasePointerCapture(pid); } catch (_) {} pid = null; if (spProbe.dragging) { ev.stopImmediatePropagation(); spProbeDrop(); } } };
  stage.addEventListener('pointerup', up, true);
  stage.addEventListener('pointercancel', up, true);
  // Chặn chart nhận sự kiện chuột/cảm ứng song song khi đang bắt nhện (LWC dùng mouse/touch)
  ['mousedown', 'touchstart'].forEach(type => stage.addEventListener(type, ev => {
    const p = ev.touches ? ev.touches[0] : ev;
    if (p && (spProbe.dragging || spProbeHitTest(p.clientX, p.clientY))) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, { capture: true, passive: false }));
  ['mousemove', 'touchmove'].forEach(type => stage.addEventListener(type, ev => { if (spProbe.dragging) { ev.preventDefault(); ev.stopImmediatePropagation(); } }, { capture: true, passive: false }));
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && spProbe.active) spProbeEnd(); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', spProbeInstall);
else setTimeout(spProbeInstall, 0);
setInterval(() => { if (!spProbe.installed) spProbeInstall(); }, 1500);
