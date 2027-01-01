"use strict";
/* Phân tích năng lực theo số báo danh và độ khó câu hỏi */
const levelOf = x => x >= 8 ? "Giỏi" : x >= 6.5 ? "Khá" : x >= 5 ? "Trung bình" : "Cần hỗ trợ";
// Tỉ lệ làm đúng của một câu (0..1), null nếu chưa chấm
function accuracy(exam, q, r, i) {
  if (q.t === "es" && r.essay[i] === undefined) return null;
  if (q.t === "tf") { const s = String(r.ans[i] ?? "").replace(/D/g, "Đ"); return [0,1,2,3].filter(k => s[k] === q.a[k]).length / 4; }
  const m = maxPoint(exam, q);
  return m ? scoreQ(exam, q, r.ans[i], r.essay[i]) / m : null;
}
// Chỉ phân tích bài đã quét đủ trang và chấm xong tự luận
function completeResults() {
  const done = [], skipped = [];
  for (const r of data.results) {
    const e = examById(r.exam), key = e?.codes[r.code];
    if (!key) continue;
    const full = layout(key, r.style).every((_, i) => r.pages.includes(i+1)) && key.every((q, i) => q.t !== "es" || r.essay[i] !== undefined);
    const t = total(e, r);
    (full ? done : skipped).push({r, e, key, score: t.max ? round(t.got / t.max * 10) : 0});
  }
  return {done, skipped};
}
const pct = x => Math.round(x * 100);
const bar = (label, v) => `<div class="bar"><span>${esc(label)}</span><i><s style="width:${pct(v)}%"></s></i><b>${pct(v)}%</b></div>`;
function trend(scores) {
  const x = i => scores.length < 2 ? 320 : 40 + i * 580 / (scores.length-1), y = v => 150 - v * 13;
  return `<svg class="chart" viewBox="0 0 640 170" role="img" aria-label="Điểm qua các bài">
    ${[0,5,10].map(v => `<line x1="30" x2="630" y1="${y(v)}" y2="${y(v)}" stroke="#e4e6f0"/><text x="8" y="${y(v)+4}" font-size="11" fill="#676b85">${v}</text>`).join("")}
    <polyline fill="none" stroke="#4f46e5" stroke-width="3" points="${scores.map((v, i) => x(i) + "," + y(v)).join(" ")}"/>
    ${scores.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="#7c3aed"/><text x="${x(i)}" y="${y(v)-8}" font-size="11" text-anchor="middle">${v}</text>`).join("")}
  </svg>`;
}
function showAnalysis() {
  const {done, skipped} = completeResults();
  const ids = [...new Set(done.map(d => d.r.sbd))].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}));
  const nameOf = sbd => done.filter(d => d.r.sbd === sbd && d.r.name).pop()?.r.name || "";
  const keep = $("#stuSel").value;
  $("#stuSel").innerHTML = ids.map(s => `<option value="${esc(s)}">${esc(s)} ${esc(nameOf(s))}</option>`).join("");
  if (ids.includes(keep)) $("#stuSel").value = keep;
  const note = skipped.length ? `<p class="muted">${skipped.length} bài chưa đủ trang hoặc chưa chấm tự luận nên không tính.</p>` : "";
  const sbd = $("#stuSel").value;
  if (!sbd) $("#stuReport").innerHTML = "<p>Chưa có bài chấm hoàn chỉnh.</p>" + note;
  else {
    const mine = done.filter(d => d.r.sbd === sbd).sort((a, b) => (a.e.id).localeCompare(b.e.id));
    const avg = round(mine.reduce((a, d) => a + d.score, 0) / mine.length);
    const types = {};
    const wrong = mine.map(d => {
      const miss = [];
      d.key.forEach((q, i) => {
        const a = accuracy(d.e, q, d.r, i);
        if (a === null) return;
        (types[q.t] ||= []).push(a);
        if (a < 1) miss.push(i+1);
      });
      return `<tr><td>${esc(d.e.title)}</td><td>${esc(d.r.code)}</td><td><b>${d.score}</b></td><td>${miss.join(", ") || "Không"}</td></tr>`;
    });
    const list = Object.entries(types).map(([t, v]) => [TYPE_NAME[t], v.reduce((a, b) => a+b, 0) / v.length, v.length]).sort((a, b) => b[1] - a[1]);
    const strong = list.filter(l => l[1] >= 0.75).map(l => l[0]), weak = list.filter(l => l[1] < 0.5).map(l => l[0]);
    const diff = mine.length > 1 ? round(mine[mine.length-1].score - mine[0].score) : null;
    $("#stuReport").innerHTML = `<h3>${esc(sbd)} ${esc(nameOf(sbd))}</h3>
      <div class="stats"><div class="stat">Điểm trung bình (thang 10)<b>${avg}</b></div><div class="stat">Xếp mức<b>${levelOf(avg)}</b></div><div class="stat">Số bài<b>${mine.length}</b></div>
      ${diff === null ? "" : `<div class="stat">So với bài đầu<b>${diff > 0 ? "+" : ""}${diff}</b></div>`}</div>
      <h3>Điểm qua các bài (theo thứ tự tạo bài)</h3>${trend(mine.map(d => d.score))}
      <h3>Tỉ lệ làm đúng theo dạng câu</h3>${list.map(l => bar(l[0], l[1])).join("")}
      <p><b>Nhận xét:</b> ${strong.length ? "Làm tốt dạng " + esc(strong.join(", ")) + ". " : ""}${weak.length ? "Cần luyện thêm dạng " + esc(weak.join(", ")) + "." : "Không có dạng nào dưới 50%."}</p>
      <h3>Từng bài</h3><table><tr><th>Bài</th><th>Mã</th><th>Điểm</th><th>Câu chưa đúng hết</th></tr>${wrong.join("")}</table>${note}`;
  }
  const groups = [...new Set(done.map(d => d.e.id + "|" + d.r.code))];
  const prev = $("#qaSel").value;
  $("#qaSel").innerHTML = groups.map(g => { const [id, code] = g.split("|"); return `<option value="${esc(g)}">${esc(examById(id).title)} · mã ${esc(code)}</option>`; }).join("");
  if (groups.includes(prev)) $("#qaSel").value = prev;
  const set = done.filter(d => d.e.id + "|" + d.r.code === $("#qaSel").value);
  if (!set.length) { $("#qaReport").innerHTML = ""; return; }
  const stats = set[0].key.map((q, i) => {
    const v = set.map(d => accuracy(d.e, q, d.r, i)).filter(a => a !== null);
    return {n: i+1, q, v: v.reduce((a, b) => a+b, 0) / (v.length || 1)};
  }).sort((a, b) => a.v - b.v);
  $("#qaReport").innerHTML = `<p class="muted">${set.length} bài. Sắp xếp từ câu khó nhất.</p>` + stats.map(s => bar(`Câu ${s.n} (${TYPE_NAME[s.q.t]})`, s.v)).join("");
}
$("#stuSel").onchange = $("#qaSel").onchange = showAnalysis;
$("#printReport").onclick = () => { document.body.classList.add("report"); window.print(); };
addEventListener("afterprint", () => document.body.classList.remove("report"));
