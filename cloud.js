"use strict";
/* Đăng nhập, lưu đám mây và quản trị bằng Firebase. Không có cấu hình thì chạy trên máy này. */
const SDK = "https://www.gstatic.com/firebasejs/13.5.1/";
const USER_DOMAIN = "@taikhoan.chambai.app"; // tên đăng nhập được đổi thành email nội bộ
let A, F, auth, db, me = null;

const show = id => { for (const x of ["loading","login","app"]) $("#"+x).hidden = x !== id; };
const banner = html => { $("#banner").innerHTML = html; $("#banner").hidden = !html; };

/* Lưu đám mây: chỉ ghi những tài liệu đã thay đổi */
function docsOf(d) {
  const m = new Map();
  for (const e of d.exams) m.set("exams/" + e.id, JSON.stringify(e));
  for (const r of d.results) m.set(`results/${r.exam}_${r.sbd}`, JSON.stringify(r));
  return m;
}
let chain = Promise.resolve(), pending = 0;
function cloudStore(uid) {
  let saved = new Map();
  return {
    uid,
    async load() {
      const read = async name => (await F.getDocs(F.collection(db, "users", uid, name))).docs.map(x => x.data());
      const d = {exams: await read("exams"), results: await read("results")};
      d.exams.sort((a, b) => a.id.localeCompare(b.id));
      saved = docsOf(d);
      return d;
    },
    save(d) {
      const now = docsOf(d);
      pending++;
      chain = chain.then(async () => {
        const ops = [];
        for (const [p, j] of now) if (saved.get(p) !== j) ops.push([p, j]);
        for (const p of saved.keys()) if (!now.has(p)) ops.push([p, null]);
        for (let i = 0; i < ops.length; i += 400) {
          const batch = F.writeBatch(db);
          for (const [p, j] of ops.slice(i, i+400)) {
            const ref = F.doc(db, "users", uid, ...p.split("/"));
            if (j === null) batch.delete(ref); else batch.set(ref, JSON.parse(j));
          }
          await batch.commit();
        }
        saved = now;
      }).catch(e => alert("Chưa lưu được lên máy chủ: " + (e.code || e.message))).finally(() => pending--);
    }
  };
}
addEventListener("beforeunload", ev => { if (pending) ev.preventDefault(); });

const AUTH_ERRORS = {
  "auth/invalid-credential": "Sai tên đăng nhập hoặc mật khẩu.",
  "auth/email-already-in-use": "Tên đăng nhập này đã có người dùng.",
  "auth/weak-password": "Mật khẩu cần ít nhất 6 ký tự.",
  "auth/popup-closed-by-user": "Bạn đã đóng cửa sổ đăng nhập.",
  "auth/popup-blocked": "Trình duyệt chặn cửa sổ đăng nhập. Hãy cho phép cửa sổ bật lên.",
  "auth/unauthorized-domain": "Tên miền này chưa được cho phép trong Firebase (Authentication → Settings → Authorized domains).",
  "auth/operation-not-allowed": "Kiểu đăng nhập này chưa được bật trong Firebase."
};
let newName = "";
const loginError = e => $("#loginMsg").textContent = AUTH_ERRORS[e.code] || "Lỗi đăng nhập: " + (e.code || e.message);

async function startSession(user) {
  const ref = F.doc(db, "users", user.uid);
  let snap = await F.getDoc(ref);
  if (!snap.exists()) {
    const email = user.email || "";
    const name = newName || user.displayName || email.split("@")[0];
    await F.setDoc(ref, {name, email: email.endsWith(USER_DOMAIN) ? "" : email, username: email.endsWith(USER_DOMAIN) ? email.split("@")[0] : "",
      role: "teacher", blocked: false, createdAt: Date.now(), lastSeen: Date.now()});
    snap = await F.getDoc(ref);
  }
  me = {uid: user.uid, ...snap.data()};
  if (me.blocked) { me = null; await A.signOut(auth); show("login"); $("#loginMsg").textContent = "Tài khoản này đã bị khoá. Liên hệ quản trị viên."; return; }
  const beat = () => F.updateDoc(ref, {lastSeen: Date.now()}).catch(() => {});
  beat(); setInterval(beat, 120000);
  $("#who").textContent = `${me.name} · ${me.role === "admin" ? "Quản trị viên" : "Giáo viên"}`;
  $("#logout").hidden = false;
  $("#adminBtn").hidden = me.role !== "admin";
  $("#whereData").textContent = "Đề, đáp án và điểm được lưu trên Firebase theo tài khoản của bạn. Quản trị viên xem được. File tải lên và ảnh phiếu không được lưu.";
  Store = cloudStore(me.uid);
  const mine = await Store.load();
  welcome(me.name); show("app");
  // lần đầu đăng nhập: đề nghị chuyển dữ liệu đang có trên máy lên tài khoản
  const local = await localStore.load();
  if (!mine.exams.length && local.exams.length && confirm("Máy này có dữ liệu chưa gắn tài khoản. Chuyển lên tài khoản của bạn?")) {
    useData(local); persist();
    localStore.save({exams: [], results: []});
  } else useData(mine);
}

/* ===== Quản trị ===== */
let users = [];
const when = t => +t ? new Date(+t).toLocaleString("vi-VN") : "";
const online = u => Date.now() - u.lastSeen < 5 * 60000;
async function showAdmin() {
  if (me?.role !== "admin") return;
  $("#userTable").innerHTML = "<tr><td>Đang tải…</td></tr>";
  try {
    users = (await F.getDocs(F.collection(db, "users"))).docs.map(x => ({uid: x.id, ...x.data()})).sort((a, b) => b.lastSeen - a.lastSeen);
    drawUsers();
  } catch (e) { $("#userTable").innerHTML = `<tr><td class="err">Không tải được: ${esc(e.code || e.message)}</td></tr>`; }
}
function drawUsers() {
  const q = $("#userFind").value.toLowerCase();
  $("#adminStats").innerHTML = [["Tài khoản", users.length], ["Đang trực tuyến", users.filter(online).length], ["Dùng trong 7 ngày", users.filter(u => Date.now() - u.lastSeen < 7*864e5).length], ["Bị khoá", users.filter(u => u.blocked).length]]
    .map(([l, v]) => `<div class="stat">${l}<b>${v}</b></div>`).join("");
  $("#userTable").innerHTML = "<tr><th>Người dùng</th><th>Quyền</th><th>Hoạt động gần nhất</th><th>Thao tác</th></tr>" +
    users.filter(u => `${u.name} ${u.email} ${u.username}`.toLowerCase().includes(q)).map(u => {
      const btn = (act, label, cls="") => `<button data-act="${act}" data-uid="${esc(u.uid)}" class="${cls}">${label}</button>`;
      return `<tr><td><b>${esc(u.name)}</b><br><span class="muted">${esc(u.email || u.username)}</span></td>
        <td>${u.role === "admin" ? "Quản trị" : "Giáo viên"}${u.blocked ? ' <span class="err">(khoá)</span>' : ""}</td>
        <td>${online(u) ? '<span class="ok">● Trực tuyến</span>' : esc(when(u.lastSeen))}</td>
        <td>${btn("view", "Xem dữ liệu")} ${u.uid === me.uid ? "" : btn("block", u.blocked ? "Mở khoá" : "Khoá") + " " + btn("role", u.role === "admin" ? "Bỏ quyền QT" : "Cấp quyền QT") + " " + btn("wipe", "Xoá dữ liệu", "bad")}</td></tr>`;
    }).join("");
}
async function viewUser(u) {
  await chain;
  const store = cloudStore(u.uid), d = await store.load();
  Store = store; useData(d);
  if (u.uid === me.uid) return banner("");
  banner(`Đang xem và sửa dữ liệu của <b>${esc(u.name)}</b> <button id="backMine">Về dữ liệu của tôi</button>`);
  $("#backMine").onclick = () => viewUser(me);
}
$("#userTable").onclick = async ev => {
  const {act, uid} = ev.target.dataset, u = users.find(x => x.uid === uid);
  if (!u) return;
  const ref = F.doc(db, "users", uid);
  try {
    if (act === "view") return await viewUser(u);
    if (act === "block") await F.updateDoc(ref, {blocked: !u.blocked});
    if (act === "role") { if (!confirm(`Đổi quyền của ${u.name}?`)) return; await F.updateDoc(ref, {role: u.role === "admin" ? "teacher" : "admin"}); }
    if (act === "wipe") {
      if (!confirm(`Xoá toàn bộ đề và điểm của ${u.name}?`)) return;
      const store = cloudStore(uid); await store.load(); store.save({exams: [], results: []}); await chain;
      if (Store.uid === uid) await viewUser(me);
    }
    showAdmin();
  } catch (e) { alert("Không thực hiện được: " + (e.code || e.message)); }
};
$("#userFind").oninput = drawUsers;
$("#adminReload").onclick = showAdmin;

async function boot() {
  if (!window.FIREBASE_CONFIG) {
    Store = localStore;
    const d = await localStore.load();
    show("app");
    $("#who").textContent = "Chế độ một máy";
    $("#whereData").textContent = "Dữ liệu chỉ lưu trong trình duyệt của máy này. Hãy tải bản sao lưu thường xuyên.";
    useData(d);
    banner("Chưa bật đăng nhập: điền cấu hình Firebase vào file <b>config.js</b> (xem HUONG-DAN.md).");
    return;
  }
  try {
    const [app, a, f] = await Promise.all(["app","auth","firestore"].map(n => import(SDK + `firebase-${n}.js`)));
    A = a; F = f;
    const fb = app.initializeApp(window.FIREBASE_CONFIG);
    auth = A.getAuth(fb); db = F.getFirestore(fb);
  } catch (e) { $("#loading").textContent = "Không kết nối được Firebase. Kiểm tra mạng và file config.js."; return; }
  $("#gLogin").onclick = () => A.signInWithPopup(auth, new A.GoogleAuthProvider()).catch(loginError);
  $("#pwForm").onsubmit = ev => {
    ev.preventDefault(); $("#loginMsg").textContent = "";
    const u = $("#uName").value.trim().toLowerCase(), p = $("#uPass").value;
    if (!/^[a-z0-9_][a-z0-9._-]{2,29}$/.test(u)) return $("#loginMsg").textContent = "Tên đăng nhập 3–30 ký tự: chữ không dấu, số, dấu . _ -";
    const up = ev.submitter?.value === "up";
    newName = up ? $("#dName").value.trim() || u : "";
    const btn = ev.submitter; btn?.classList.add("busy");
    (up ? A.createUserWithEmailAndPassword : A.signInWithEmailAndPassword)(auth, u + USER_DOMAIN, p)
      .catch(e => { loginError(e); shake(); }).finally(() => btn?.classList.remove("busy"));
  };
  $("#logout").onclick = async () => { await chain; await A.signOut(auth); location.reload(); };
  A.onAuthStateChanged(auth, user => {
    if (!user) return show("login");
    if (me) return;
    show("loading");
    startSession(user).catch(e => { show("login"); $("#loginMsg").textContent = "Không mở được dữ liệu (kiểm tra luật Firestore): " + (e.code || e.message); A.signOut(auth); });
  });
}
boot();
