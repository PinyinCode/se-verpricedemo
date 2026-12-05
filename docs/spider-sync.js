/* Đồng bộ tuỳ chọn con vật qua Firestore. Nạp SAU spider-skins.js bằng:
 *   <script type="module" src="spider-sync.js"></script>
 * Dữ liệu: users/{uid}/settings/spider
 */
import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, setDoc, onSnapshot } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

// 1) DÁN CẤU HÌNH CỦA BẠN VÀO ĐÂY (Firebase Console > Project settings > Your apps > Web)
const firebaseConfig = {
  apiKey: 'DAN_API_KEY',
  authDomain: 'DAN_PROJECT_ID.firebaseapp.com',
  projectId: 'DAN_PROJECT_ID',
  appId: 'DAN_APP_ID',
};

// Nếu trang đã khởi tạo Firebase (bản modular) thì dùng lại
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app), db = getFirestore(app);

// Nút đăng nhập + dòng trạng thái trong hộp "Cài đặt giao dịch"
const box = document.createElement('div');
box.innerHTML = '<button type="button" style="width:100%;margin-top:8px;padding:7px 10px"></button><small style="display:block;margin-top:4px;opacity:.75"></small>';
const [button, status] = box.children;
document.getElementById('spiderSkinSettings')?.after(box);
const say = text => { status.textContent = text; };
const fail = (what, error) => { say(what + ': ' + (error.code || error.message)); console.warn('[spider-sync]', error); };

button.addEventListener('click', () => {
  const task = auth.currentUser ? signOut(auth) : signInWithPopup(auth, new GoogleAuthProvider());
  task.catch(error => fail('Không đăng nhập được', error));
});

let stop = null;
onAuthStateChanged(auth, user => {
  if (stop) { stop(); stop = null; }
  window.spSetCloudSave(null);
  button.textContent = user ? 'Đăng xuất đồng bộ' : 'Đăng nhập Google để đồng bộ';
  if (!user) { say('Chưa đồng bộ: tuỳ chọn chỉ lưu trên máy này.'); return; }

  const ref = doc(db, 'users', user.uid, 'settings', 'spider');
  say('Đang đồng bộ…');
  stop = onSnapshot(ref, { includeMetadataChanges: true }, snap => {
    // Chờ dữ liệu thật từ máy chủ, tránh bộ nhớ đệm rỗng ghi đè dữ liệu trên mây
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
    window.spSetCloudSave(data => setDoc(ref, data).catch(error => fail('Không lưu được', error)));
    window.spReceiveCloud(snap.exists() ? snap.data() : null);
    say('Đã đồng bộ: ' + (user.email || user.uid));
  }, error => fail('Không đọc được', error));
});
