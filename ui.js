"use strict";
/* Hiệu ứng, thông báo, trang chủ, giao diện sáng/tối */
function toast(text, type = "info") {
  const t = document.createElement("div");
  t.className = "toast " + type; t.textContent = text;
  $("#toasts").append(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 400); }, Math.max(3000, text.length * 70));
}
// thông báo dạng thẻ thay cho hộp alert của trình duyệt
window.alert = text => toast(String(text), "warn");

let audio = null;
function beep() {
  try {
    audio ||= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.08, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.18);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.2);
  } catch (e) { /* máy không có âm thanh */ }
}
function celebrate(text) { beep(); toast("✓ " + text, "good"); }
function welcome(name) { toast(`Chào mừng ${name}! 👋`, "good"); }
function shake() { const c = $(".login"); c.classList.remove("shake"); void c.offsetWidth; c.classList.add("shake"); }

function countUp(el, to) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return el.textContent = to;
  const start = performance.now();
  const step = now => {
    const k = Math.min(1, (now - start) / 700);
    el.textContent = k === 1 ? to : Math.round(to * (1 - (1-k)**3));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function showHome() {
  const h = new Date().getHours();
  $("#hello").textContent = (h < 11 ? "Chào buổi sáng" : h < 14 ? "Chào buổi trưa" : h < 18 ? "Chào buổi chiều" : "Chào buổi tối") + " 👋";
  const rows = data.results.map(r => {
    const e = examById(r.exam);
    if (!e?.codes[r.code]) return null;
    const t = total(e, r);
    return {r, e, score: t.max ? round(t.got / t.max * 10) : 0};
  }).filter(Boolean);
  const stats = [["📚","Bài kiểm tra", data.exams.length], ["🧾","Bài đã chấm", rows.length], ["🎓","Học sinh", new Set(rows.map(x => x.r.sbd)).size],
    ["⭐","Điểm trung bình", rows.length ? round(rows.reduce((a, x) => a + x.score, 0) / rows.length) : 0]];
  $("#homeStats").innerHTML = stats.map(s => `<div class="stat"><i>${s[0]}</i>${s[1]}<b></b></div>`).join("");
  document.querySelectorAll("#homeStats b").forEach((b, i) => countUp(b, stats[i][2]));
  const recent = rows.sort((a, b) => (b.r.savedAt || 0) - (a.r.savedAt || 0)).slice(0, 6);
  $("#recent").innerHTML = recent.length ? "<table><tr><th>Học sinh</th><th>Bài</th><th>Điểm</th></tr>" +
    recent.map(x => `<tr><td>${esc(x.r.sbd)} ${esc(x.r.name)}</td><td>${esc(x.e.title)}</td><td><span class="score ${x.score >= 5 ? "" : "low"}">${x.score}</span></td></tr>`).join("") + "</table>"
    : `<p class="muted">Chưa có bài nào. Bắt đầu từ bước 1 ở trên nhé.</p>`;
}
$("#home").addEventListener("click", ev => { const t = ev.target.closest("[data-go]")?.dataset.go; if (t) showTab(t); });

function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  $("#theme").textContent = dark ? "☀️ Giao diện sáng" : "🌙 Giao diện tối";
}
let dark = false;
try { dark = localStorage.getItem("theme") === "dark"; } catch (e) {}
setTheme(dark);
$("#theme").onclick = () => { dark = !dark; setTheme(dark); try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) {} };

// gợn sóng khi bấm nút
addEventListener("pointerdown", ev => {
  const b = ev.target.closest("button");
  if (!b || b.disabled) return;
  const r = b.getBoundingClientRect(), s = document.createElement("span");
  s.className = "ripple";
  s.style.left = ev.clientX - r.left + "px"; s.style.top = ev.clientY - r.top + "px";
  b.append(s); setTimeout(() => s.remove(), 550);
});
