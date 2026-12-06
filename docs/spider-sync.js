/* Đồng bộ tuỳ chọn con vật (skin, kích thước, hiệu ứng, tự đổi con) qua Firestore.
 * Nạp SAU spider-skins.js, là script thường (không cần type="module"):
 *   <script src="spider-skins.js"></script>
 *   <script src="spider-sync.js"></script>
 * Tự dùng Firebase của trang nếu có (bản compat `firebase.*` hoặc bản modular đã khởi tạo).
 * Dữ liệu: users/{uid}/settings/spider
 */
(() => {
  const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';
  // Chỉ điền khi trang CHƯA tự khởi tạo Firebase
  const FALLBACK_CONFIG = { apiKey: 'DAN_API_KEY', authDomain: 'DAN_PROJECT_ID.firebaseapp.com', projectId: 'DAN_PROJECT_ID', appId: 'DAN_APP_ID' };

  const box = document.createElement('div');
  box.innerHTML = '<button type="button" hidden style="width:100%;margin-top:8px;padding:7px 10px">Đăng nhập Google để đồng bộ</button><small style="display:block;margin-top:4px;opacity:.75"></small>';
  const [button, status] = box.children;
  (document.getElementById('spiderSkinSettings') || document.body).after(box);
  const say = t => { status.textContent = t; };
  const fail = (what, e) => { say(what + ': ' + ((e && (e.code || e.message)) || e)); console.warn('[spider-sync]', e); };

  // ---- Lớp bọc: cùng giao diện cho compat và modular ----
  // Trang dùng Firebase compat: chờ auth.js / config.js khởi tạo xong (tối đa ~20 giây)
  async function waitForApp() {
    const fb = window.firebase;
    if (!(fb && fb.firestore && fb.auth)) return;
    for (let i = 0; i < 80 && !fb.apps.length; i++) await new Promise(r => setTimeout(r, 250));
  }
  async function backend() {
    await waitForApp();
    const fb = window.firebase;
    if (fb && fb.apps && fb.apps.length && fb.firestore && fb.auth) {
      const auth = fb.auth(), db = fb.firestore();
      return {
        onUser: cb => auth.onAuthStateChanged(cb),
        signIn: () => auth.signInWithPopup(new fb.auth.GoogleAuthProvider()),
        watch(uid, onSnap, onErr) {
          const ref = db.doc('users/' + uid + '/settings/spider');
          const stop = ref.onSnapshot({ includeMetadataChanges: true }, s => onSnap({
            fromCache: s.metadata.fromCache, pending: s.metadata.hasPendingWrites, data: s.exists ? s.data() : null,
          }), onErr);
          return { stop, save: d => ref.set(d) };
        },
      };
    }
    if (fb && fb.firestore) throw new Error('Trang chưa khởi tạo Firebase (kiểm tra config.js)');
    const [appM, authM, fsM] = await Promise.all(['app', 'auth', 'firestore'].map(n => import(SDK + 'firebase-' + n + '.js')));
    const app = appM.getApps().length ? appM.getApp() : appM.initializeApp(window.SP_FIREBASE_CONFIG || FALLBACK_CONFIG);
    const auth = authM.getAuth(app), db = fsM.getFirestore(app);
    return {
      onUser: cb => authM.onAuthStateChanged(auth, cb),
      signIn: () => authM.signInWithPopup(auth, new authM.GoogleAuthProvider()),
      watch(uid, onSnap, onErr) {
        const ref = fsM.doc(db, 'users', uid, 'settings', 'spider');
        const stop = fsM.onSnapshot(ref, { includeMetadataChanges: true }, s => onSnap({
          fromCache: s.metadata.fromCache, pending: s.metadata.hasPendingWrites, data: s.exists() ? s.data() : null,
        }), onErr);
        return { stop, save: d => fsM.setDoc(ref, d) };
      },
    };
  }

  backend().then(b => {
    let watcher = null;
    button.addEventListener('click', () => b.signIn().catch(e => fail('Không đăng nhập được', e)));
    b.onUser(user => {
      if (watcher) { watcher.stop(); watcher = null; }
      window.spSetCloudSave(null);
      button.hidden = !!user;
      if (!user) { say('Chưa đồng bộ: tuỳ chọn chỉ lưu trên máy này.'); return; }
      say('Đang đồng bộ…');
      const w = watcher = b.watch(user.uid, s => {
        if (s.fromCache || s.pending) return;   // chờ dữ liệu thật từ máy chủ, tránh cache rỗng ghi đè
        window.spSetCloudSave(d => w.save(d).catch(e => fail('Không lưu được', e)));
        window.spReceiveCloud(s.data);
        say('Đã đồng bộ: ' + (user.email || user.uid));
      }, e => fail('Không đọc được', e));
    });
  }).catch(e => fail('Không khởi tạo được Firebase', e));
})();
