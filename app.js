
"use strict";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const round = n => Math.round(n * 100) / 100;
const TYPE_NAME = {mc:"ABCD", tf:"Đúng-Sai", sh:"Trả lời ngắn", es:"Tự luận"};

/* ===== Lưu trữ: máy này (IndexedDB) hoặc đám mây (cloud.js) ===== */
let data = {exams: [], results: []};
let Store = null;
const persist = () => Store.save(data);
const YEAR = 365 * 24 * 3600 * 1000;
// Xoá đáp án và điểm đã lưu quá 1 năm. Trả về true nếu dữ liệu thay đổi.
function purge() {
  const now = Date.now(); let changed = false;
  for (const x of [...data.exams, ...data.results]) if (!x.savedAt) { x.savedAt = now; changed = true; }
  const old = new Set(data.exams.filter(e => now - e.savedAt > YEAR).map(e => e.id));
  const n = data.results.length;
  data.exams = data.exams.filter(e => !old.has(e.id));
  data.results = data.results.filter(r => !old.has(r.exam) && now - r.savedAt <= YEAR);
  return changed || old.size > 0 || n !== data.results.length;
}
const localStore = {
  idb: null,
  load() {
    return new Promise(res => {
      const empty = {exams: [], results: []};
      try {
        const r = indexedDB.open("cham-bai", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => {
          this.idb = r.result;
          const g = this.idb.transaction("kv").objectStore("kv").get("data");
          g.onsuccess = () => res(g.result || empty);
          g.onerror = () => res(empty);
        };
        r.onerror = () => res(empty);
      } catch (e) { res(empty); }
    });
  },
  save(d) {
    if (!this.idb) { alert("Trình duyệt không cho lưu dữ liệu. Hãy tải bản sao lưu trước khi đóng trang."); return; }
    const t = this.idb.transaction("kv", "readwrite");
    t.objectStore("kv").put(d, "data");
    t.onerror = t.onabort = () => alert("Không lưu được dữ liệu (có thể hết dung lượng).");
  }
};
// Nạp một bộ dữ liệu (của mình, hoặc của người dùng khác khi quản trị viên xem)
function useData(d) {
  data = d; curId = null; job = null; queue = []; drafts = {};
  $("#review").hidden = true;
  if (purge()) persist();
  showTab("home");
}

/* ===== Đọc đáp án dán vào ===== */
function parseKey(text) {
  const t = text.toUpperCase()
    // "1 A 2 B": cả đoạn là cặp số câu và đáp án
    .replace(/^(\s*\d{1,3}\s+[A-D])+\s*$/, m => m.replace(/\d+/g, ""))
    .replace(/(^|[\s;|])(?:CÂU\s*)?\d{1,3}\s*[.):]\s+/g, "$1")
    .replace(/(^|[\s;|])(?:CÂU\s*)?\d{1,3}(?:[ \t]*[.):\-]\s*|(?=[A-DĐ]|TL))(?=[A-DĐS]|TL)/g, "$1");
  const qs = [], errors = [];
  for (const tok of t.split(/[\s;|]+/).filter(Boolean)) {
    let m;
    if ((m = tok.match(/^TL(?:[:=(](\d+(?:[.,]\d+)?)\)?)?$/))) qs.push({t:"es", a:"", p: m[1] ? +m[1].replace(",", ".") : null});
    else if (/^[ĐDS]{4}$/.test(tok) && /[ĐS]/.test(tok)) qs.push({t:"tf", a: tok.replace(/D/g, "Đ")});
    else if (/^[A-D,]+$/.test(tok) && /[A-D]/.test(tok)) for (const c of tok.replace(/,/g, "")) qs.push({t:"mc", a:c});
    else if (/^-?\d+([.,]\d+)?,?$/.test(tok)) {
      const v = tok.replace(/,$/, "").replace(".", ",");
      if (v.length > 6) errors.push(`"${tok}" dài hơn 6 ký tự`); else qs.push({t:"sh", a:v});
    } else errors.push(`Không hiểu "${tok}"`);
  }
  if (qs.length > 200) errors.push(`Có ${qs.length} câu, tối đa là 200`);
  return {qs, errors};
}
const keyToText = qs => qs.map((q, i) => `${i+1}. ${q.t === "es" ? "TL" + (q.p != null ? ":" + q.p : "") : q.a}`).join("\n");

/* ===== Bố cục phiếu (đơn vị mm) — dùng chung cho in và quét ===== */
const MARKS = [[11.5,11.5],[198.5,11.5],[198.5,285.5],[11.5,285.5]];
const ORIENT = [24,11.5];
const VERSION = [140,285.5]; // dấu nhận biết mẫu phiếu giãn ô
const BOLDMARK = [150,285.5]; // dấu nhận biết phiếu in chữ đậm trong ô
const LETTER = {color:"#3a3a3a", size:2.8};
// Lượng mực của chữ in sẵn trong ô, để trừ đi khi đọc
const glyphCache = {};
function glyphInk(v) {
  if (v in glyphCache) return glyphCache[v];
  const k = 20, size = 5*k, c = document.createElement("canvas"); c.width = c.height = size;
  const x = c.getContext("2d", {willReadFrequently:true});
  x.fillStyle = "#fff"; x.fillRect(0, 0, size, size);
  x.fillStyle = LETTER.color; x.font = `${LETTER.size*k}px Arial,sans-serif`; x.textAlign = "center";
  x.fillText(v, size/2, size/2 + LETTER.size*0.36*k);
  const d = x.getImageData(0, 0, size, size).data, r = R*0.8*k;
  let sum = 0, all = 0;
  for (let i = 0; i < size; i++) for (let j = 0; j < size; j++)
    if (Math.hypot(i - size/2, j - size/2) <= r) { sum += 1 - d[4*(j*size+i)]/255; all++; }
  return glyphCache[v] = sum/all;
}
const PAGEBITS = [90,100,110,120].map(x => [x,285.5]);
const R = 2.1;
const idGrid = (x0, cols) => Array.from({length:cols}, (_, c) => Array.from({length:10}, (_, d) => ({x:x0 + c*6.2, y:40 + d*5, v:String(d)})));
const SBD = idGrid(132, 6), CODE = idGrid(177, 3);
const TOP = 94, BOT = 278, LEFT = 11, COLW = 37.8;
const SHORT_ROWS = ["-", ",", "0","1","2","3","4","5","6","7","8","9"];

const WRITEMARK = [60,285.5]; // dấu nhận biết phiếu ghi
/* Phiếu ghi: học sinh viết đáp án vào ô, tiết kiệm giấy */
function writeLayout(qs) {
  const pages = [];
  let pg, y;
  const newPage = () => { pg = {qs:[], heads:[], style:"write"}; pages.push(pg); y = TOP; };
  newPage();
  const heads = {mc:"Trắc nghiệm: viết A, B, C hoặc D (chữ in hoa)", tf:"Đúng / Sai: viết Đ hoặc S vào từng ô a, b, c, d", sh:"Trả lời ngắn: viết mỗi ký tự vào một ô, từ trái sang", es:"Tự luận: viết trong khung"};
  const nCols = Math.max(4, ...qs.filter(q => q.t === "sh").map(q => q.a.length));
  const size = {mc:{h:16, per:18, w:10.4}, tf:{h:19, per:5, w:37.8}, sh:{h:17, per:5, w:37.8}, es:{h:52, per:1, w:187}};
  let i = 0;
  while (i < qs.length) {
    const type = qs[i].t, z = size[type];
    let j = i; while (j < qs.length && qs[j].t === type) j++;
    let head = true;
    while (i < j) {
      if (y + (head ? 6 : 0) + z.h > BOT) { newPage(); head = true; }
      if (head) { pg.heads.push({y: y + 3.5, text: heads[type]}); y += 6; head = false; }
      for (let c = 0; c < z.per && i < j; c++, i++) {
        const x = LEFT + c * z.w, q = {n:i, t:type};
        if (type === "mc") q.cells = [{x, y:y+4.5, w:z.w, h:10}];
        else if (type === "tf") q.cells = [0,1,2,3].map(k => ({x:x+1+k*8.6, y:y+8, w:8.6, h:9}));
        else if (type === "sh") q.cells = Array.from({length:nCols}, (_, k) => ({x:x+1+k*34.5/nCols, y:y+5, w:34.5/nCols, h:9}));
        else q.box = {x:LEFT+1, y:y+1, w:186, h:50};
        pg.qs.push(q);
      }
      y += z.h;
    }
  }
  return pages;
}
function layout(qs, style) {
  if (style === "write") return writeLayout(qs);
  const pages = [];
  // mọi câu trả lời ngắn trong đề có cùng số cột (4, hoặc 5-6 nếu có đáp án dài) để không lộ độ dài đáp án
  const nCols = Math.max(4, ...qs.filter(q => q.t === "sh").map(q => q.a.length));
  const gap = nCols === 4 ? 6.6 : nCols === 5 ? 6.2 : 5.6, x0 = nCols === 4 ? 9 : nCols === 5 ? 8 : 6;
  let pg, y;
  const newPage = () => { pg = {qs:[], heads:[]}; pages.push(pg); y = TOP; };
  newPage();
  const heads = {mc:"Trắc nghiệm: tô một đáp án", tf:"Đúng / Sai: mỗi ý tô Đ hoặc S", sh:"Trả lời ngắn: ghi vào ô vuông, rồi tô mỗi cột một ký tự (máy chỉ chấm ô tô)", es:"Tự luận: viết trong khung"};
  let i = 0;
  while (i < qs.length) {
    const type = qs[i].t;
    let j = i; while (j < qs.length && qs[j].t === type) j++;
    const need = {mc:5.2, tf:25, sh:77, es:52}[type];
    while (i < j) {
      if (y + 6 + need > BOT) newPage();
      pg.heads.push({y: y + 3.5, text: heads[type]});
      y += 6;
      if (type === "mc") {
        const maxRows = Math.floor((BOT - y) / 5.2);
        const n = Math.min(j - i, maxRows * 5), rows = Math.ceil(n / 5);
        for (let k = 0; k < n; k++) {
          const x = LEFT + Math.floor(k / rows) * COLW, cy = y + (k % rows) * 5.2 + 2.6;
          pg.qs.push({n:i+k, t:type, lx:x+6, ly:cy, opts:["A","B","C","D"].map((v, o) => ({x:x+10+o*6, y:cy, v}))});
        }
        i += n; y += rows * 5.2 + 2;
      } else if (type === "es") {
        while (i < j && y + need <= BOT) {
          pg.qs.push({n:i, t:type, box:{x:LEFT+1, y:y+1, w:186, h:50}});
          i++; y += need;
        }
      } else {
        while (i < j && y + need <= BOT) {
          for (let c = 0; c < 5 && i < j; c++, i++) {
            const x = LEFT + c * COLW;
            const q = {n:i, t:type, lx:x+2, ly:y+3.5};
            if (type === "tf") q.rows = [0,1,2,3].map(r => ["Đ","S"].map((v, o) => ({x:x+15+o*8, y:y+7.5+r*4.9, v})));
            else q.cols = Array.from({length:nCols}, (_, cc) => cc).map(cc => SHORT_ROWS.map((v, r) => ({x:x+x0+cc*gap, y:y+15+r*5.2, v}))
              .filter(b => !(b.v === "-" && cc > 0) && !(b.v === "," && (cc === 0 || cc === nCols-1))));
            pg.qs.push(q);
          }
          y += need;
        }
      }
    }
  }
  return pages;
}

function sheetSVG(exam, code, page, pageNo, total) {
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" font-family="Arial,sans-serif"><rect width="210" height="297" fill="#fff"/>`;
  const sq = (p, w) => s += `<rect x="${p[0]-w/2}" y="${p[1]-w/2}" width="${w}" height="${w}" fill="#000"/>`;
  const tx = (x, y, t, size=3, extra="") => s += `<text x="${x}" y="${y}" font-size="${size}" ${extra}>${esc(t)}</text>`;
  const bub = (b, label, filled) => {
    s += `<circle cx="${b.x}" cy="${b.y}" r="${R}" fill="${filled ? "#000" : "none"}" stroke="#222" stroke-width="0.3"/>`;
    if (label && !filled) tx(b.x, b.y + LETTER.size*0.36, label, LETTER.size, `text-anchor="middle" fill="${LETTER.color}"`);
  };
  MARKS.forEach(p => sq(p, 7)); sq(ORIENT, 5); sq(VERSION, 4); sq(BOLDMARK, 4);
  PAGEBITS.forEach((p, i) => { if (pageNo >> (3 - i) & 1) sq(p, 5); else s += `<rect x="${p[0]-2.5}" y="${p[1]-2.5}" width="5" height="5" fill="none" stroke="#ccc" stroke-width="0.2"/>`; });
  tx(11, 24, "PHIẾU TRẢ LỜI", 6, `font-weight="bold"`);
  const title = exam.title.length > 55 ? exam.title.slice(0, 54) + "…" : exam.title;
  tx(11, 31, title, 3.6);
  tx(11, 43, "Họ và tên: ..................................................................", 3.5);
  tx(11, 53, "Lớp: .......................   Ngày: ...............................", 3.5);
  const writing = page.style === "write";
  if (writing) sq(WRITEMARK, 4);
  tx(11, 65, writing ? "• Viết rõ ràng bằng bút mực đậm, không viết ra ngoài ô." : "• Tô kín ô tròn bằng bút chì đậm hoặc bút đen.", 3);
  tx(11, 70, writing ? "• Số báo danh và mã đề: tô vào ô tròn bên phải." : "• Tẩy sạch khi muốn đổi đáp án.", 3);
  tx(11, 75, "• Không làm bẩn, gấp các ô vuông đen.", 3);
  tx(11, 83, `Trang ${pageNo}/${total}`, 3.5, `font-weight="bold"`);
  const grid = (g, label, val) => {
    tx((g[0][0].x + g[g.length-1][0].x)/2, 31, label, 3.2, `text-anchor="middle" font-weight="bold"`);
    g.forEach((col, c) => {
      s += `<rect x="${col[0].x-2.8}" y="33" width="5.6" height="4.2" fill="none" stroke="#222" stroke-width="0.25"/>`;
      if (val) tx(col[0].x, 36.3, val[c], 3, `text-anchor="middle"`);
      col.forEach(b => bub(b, b.v, val && val[c] === b.v));
    });
  };
  grid(SBD, "SỐ BÁO DANH"); grid(CODE, "MÃ ĐỀ", code);
  page.heads.forEach(h => tx(11, h.y, h.text, 3.2, `font-weight="bold"`));
  for (const q of page.qs) {
    if (q.cells) {
      const a = q.cells[0], mid = `text-anchor="middle"`;
      tx(q.t === "mc" ? a.x + a.w/2 : a.x, q.t === "tf" ? a.y - 5 : a.y - 1.2, q.t === "mc" ? q.n+1 : "Câu " + (q.n+1), 3, (q.t === "mc" ? mid + " " : "") + `font-weight="bold"`);
      q.cells.forEach((c, k) => {
        s += `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="none" stroke="#222" stroke-width="0.3"/>`;
        if (q.t === "tf") tx(c.x + c.w/2, c.y - 1, "abcd"[k], 2.8, mid);
      });
    }
    else if (q.t === "mc") { tx(q.lx, q.ly + 1, q.n+1, 2.8, `text-anchor="end" font-weight="bold"`); q.opts.forEach(b => bub(b, b.v)); }
    else if (q.t === "tf") {
      tx(q.lx, q.ly, "Câu " + (q.n+1), 3, `font-weight="bold"`);
      q.rows.forEach((row, r) => { tx(row[0].x - 6, row[0].y + 1, "abcd"[r] + ")", 2.8); row.forEach(b => bub(b, b.v)); });
    } else if (q.t === "sh") {
      tx(q.lx, q.ly, "Câu " + (q.n+1), 3, `font-weight="bold"`);
      q.cols.forEach(col => {
        const x = col.find(b => b.v === "0").x, y = q.ly + 2;
        s += `<rect x="${x-2.6}" y="${y}" width="5.2" height="5.6" fill="none" stroke="#222" stroke-width="0.25"/>`;
        col.forEach(b => bub(b, b.v));
      });
    } else {
      const b = q.box;
      s += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="#222" stroke-width="0.3"/>`;
      tx(b.x + 2, b.y + 5, "Câu " + (q.n+1), 3.2, `font-weight="bold"`);
      for (let k = 1; k <= 5; k++) s += `<line x1="${b.x+3}" x2="${b.x+b.w-3}" y1="${b.y+6+k*7.2}" y2="${b.y+6+k*7.2}" stroke="#ddd" stroke-width="0.2"/>`;
    }
  }
  return s + "</svg>";
}
function allSheets(exam, code) {
  const pages = layout(exam.codes[code], exam.sheetStyle);
  return pages.map((p, i) => sheetSVG(exam, code, p, i+1, pages.length));
}

/* ===== Quản lý đề ===== */
let curId = null;
let drafts = {}; // đáp án đọc từ file, chờ kiểm tra: {mãĐề: nội dung}
const cur = () => data.exams.find(e => e.id === curId);
const examById = id => data.exams.find(e => e.id === id);

function fillExamSelects() {
  if (!cur()) curId = data.exams[0]?.id ?? null;
  const opts = data.exams.map(e => `<option value="${esc(e.id)}">${esc(e.title)}</option>`).join("") || `<option value="">(chưa có bài)</option>`;
  for (const s of ["#examSel","#sheetExam","#scanExam","#resExam"]) { $(s).innerHTML = opts; if (curId) $(s).value = curId; }
}
function showExam(code) {
  fillExamSelects();
  const e = cur();
  $("#examForm").hidden = $("#keyCard").hidden = $("#delExam").hidden = !e;
  if (!e) return;
  for (const [id, k] of [["title","title"],["scale","scale"],["pMc","mc"],["pTf","tf"],["pSh","sh"],["pEs","es"]]) $("#"+id).value = k in e ? e[k] : e.points[k];
  const codes = [...new Set([...Object.keys(e.codes), ...Object.keys(drafts)])].sort();
  $("#expiry").textContent = "Tự xoá sau ngày " + new Date((e.savedAt || Date.now()) + YEAR).toLocaleDateString("vi-VN") + " (lưu lại đáp án để gia hạn).";
  code = code ?? codes[0] ?? "101";
  $("#code").value = code;
  $("#keyText").value = drafts[code] ?? (e.codes[code] ? keyToText(e.codes[code]) : "");
  $("#codeList").innerHTML = codes.map(c => `<button data-code="${esc(c)}" class="${c === code ? "pri" : ""}">${esc(c)}${c in drafts ? " • chưa lưu" : ""}</button>`).join("");
  $("#keyMsg").textContent = "";
  preview();
}
function preview() {
  const {qs, errors} = parseKey($("#keyText").value);
  const count = Object.entries(TYPE_NAME).map(([t, n]) => [n, qs.filter(q => q.t === t).length]).filter(x => x[1]).map(x => `${x[0]}: ${x[1]}`).join(" · ");
  $("#keyPreview").innerHTML = (errors.length ? `<p class="err">${errors.slice(0,8).map(esc).join("<br>")}</p>` : "") +
    (qs.length ? `<p><b>${qs.length} câu</b> (${count})</p><table><tr><th>Câu</th><th>Dạng</th><th>Đáp án</th></tr>${qs.map((q, i) => `<tr><td>${i+1}</td><td>${TYPE_NAME[q.t]}</td><td>${q.t === "es" ? "chấm tay" : esc(q.a)}</td></tr>`).join("")}</table>` : "");
}
$("#newExam").onclick = () => {
  const e = {id: "e" + Date.now(), title: "Bài kiểm tra " + (data.exams.length + 1), scale: 10, points: {mc:0.25, tf:1, sh:0.5, es:1}, codes: {}, savedAt: Date.now()};
  data.exams.push(e); curId = e.id; drafts = {}; persist(); showExam();
};
$("#delExam").onclick = () => {
  if (!confirm("Xoá bài này cùng toàn bộ điểm đã chấm?")) return;
  data.exams = data.exams.filter(e => e.id !== curId);
  data.results = data.results.filter(r => r.exam !== curId);
  curId = null; drafts = {}; persist(); showExam();
};
$("#examSel").onchange = ev => { curId = ev.target.value; drafts = {}; showExam(); };
$("#title").onchange = ev => { cur().title = ev.target.value.trim() || "Không tên"; persist(); fillExamSelects(); };
$("#scale").onchange = ev => { cur().scale = +ev.target.value || 10; persist(); };
for (const [id, k] of [["pMc","mc"],["pTf","tf"],["pSh","sh"],["pEs","es"]]) $("#"+id).onchange = ev => { cur().points[k] = Math.max(0, +ev.target.value || 0); persist(); };
$("#keyText").oninput = preview;
$("#codeList").onclick = ev => { const c = ev.target.dataset.code; if (c) showExam(c); };
// giữ nội dung đang sửa của bản đọc từ file khi chuyển qua lại giữa các mã đề
$("#keyText").addEventListener("input", () => { const c = $("#code").value.trim(); if (c in drafts) drafts[c] = $("#keyText").value; });
$("#code").onchange = ev => { const c = ev.target.value.trim(); if (cur().codes[c] || c in drafts) showExam(c); };
$("#saveKey").onclick = () => {
  const code = $("#code").value.trim(), {qs, errors} = parseKey($("#keyText").value);
  const msg = (t, ok) => { $("#keyMsg").textContent = t; $("#keyMsg").className = ok ? "ok" : "err"; };
  if (!/^\d{3}$/.test(code)) return msg("Mã đề phải gồm đúng 3 chữ số.");
  if (errors.length || !qs.length) return msg("Đáp án còn lỗi hoặc đang trống, chưa lưu.");
  const old = cur().codes[code];
  if (old && data.results.some(r => r.exam === curId && r.code === code) && old.map(q => q.t).join() !== qs.map(q => q.t).join())
    return msg("Mã đề này đã có bài chấm: chỉ sửa được đáp án, không đổi số câu hay dạng câu.");
  cur().codes[code] = qs; cur().savedAt = Date.now(); delete drafts[code]; persist(); showExam(code); msg(`Đã lưu mã đề ${code}: ${qs.length} câu.`, true);
};
$("#delCode").onclick = () => {
  const code = $("#code").value.trim();
  if (code in drafts && !cur().codes[code]) { delete drafts[code]; return showExam(); }
  if (!cur().codes[code] || !confirm(`Xoá mã đề ${code}?`)) return;
  delete cur().codes[code]; delete drafts[code]; data.results = data.results.filter(r => !(r.exam === curId && r.code === code));
  persist(); showExam();
};

/* ===== In phiếu ===== */
function showSheets(code) {
  fillExamSelects();
  const e = cur(), codes = e ? Object.keys(e.codes).sort() : [];
  $("#sheetCode").innerHTML = codes.map(c => `<option>${esc(c)}</option>`).join("");
  if (code) $("#sheetCode").value = code;
  $("#sheetStyle").value = e?.sheetStyle || "bubble";
  $("#sheetStyle").disabled = !e;
  $("#printOne").disabled = $("#printAll").disabled = !codes.length;
  $("#preview").innerHTML = codes.length ? allSheets(e, $("#sheetCode").value).join("") : `<p class="err">Hãy lưu đáp án cho ít nhất một mã đề trước.</p>`;
}
$("#sheetExam").onchange = ev => { curId = ev.target.value; showSheets(); };
$("#sheetCode").onchange = ev => showSheets(ev.target.value);
$("#sheetStyle").onchange = ev => { cur().sheetStyle = ev.target.value; persist(); showSheets($("#sheetCode").value); };
function printSheets(codes) {
  $("#printArea").innerHTML = codes.flatMap(c => allSheets(cur(), c)).join("");
  setTimeout(() => window.print(), 100);
}
$("#printOne").onclick = () => printSheets([$("#sheetCode").value]);
$("#printAll").onclick = () => printSheets(Object.keys(cur().codes).sort());

/* ===== Nhận dạng phiếu ===== */
function binarize(img) {
  const {width:w, height:h, data:d} = img;
  const g = new Uint8Array(w*h), I = new Float64Array((w+1)*(h+1));
  for (let i = 0; i < w*h; i++) g[i] = (d[4*i]*77 + d[4*i+1]*150 + d[4*i+2]*29) >> 8;
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y*w+x]; I[(y+1)*(w+1)+x+1] = I[y*(w+1)+x+1] + row; } }
  const rad = Math.round(Math.max(w, h) / 20), bg = new Float32Array(w*h), bin = new Uint8Array(w*h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y-rad), y1 = Math.min(h, y+rad+1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x-rad), x1 = Math.min(w, x+rad+1), i = y*w+x;
      bg[i] = (I[y1*(w+1)+x1] - I[y0*(w+1)+x1] - I[y1*(w+1)+x0] + I[y0*(w+1)+x0]) / ((x1-x0)*(y1-y0));
      bin[i] = g[i] < bg[i] * 0.68 ? 1 : 0;
    }
  }
  return {w, h, g, bg, bin};
}
function findSquares({w, h, bin}) {
  const seen = new Uint8Array(w*h), stack = new Int32Array(w*h), out = [];
  const minS = Math.max(w, h) * 0.008, maxS = Math.max(w, h) * 0.05;
  for (let s = 0; s < w*h; s++) {
    if (!bin[s] || seen[s]) continue;
    let top = 0, n = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
    stack[top++] = s; seen[s] = 1;
    while (top) {
      const p = stack[--top], x = p % w, y = (p - x) / w;
      n++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && bin[p-1] && !seen[p-1]) { seen[p-1] = 1; stack[top++] = p-1; }
      if (x < w-1 && bin[p+1] && !seen[p+1]) { seen[p+1] = 1; stack[top++] = p+1; }
      if (y > 0 && bin[p-w] && !seen[p-w]) { seen[p-w] = 1; stack[top++] = p-w; }
      if (y < h-1 && bin[p+w] && !seen[p+w]) { seen[p+w] = 1; stack[top++] = p+w; }
    }
    const bw = x1-x0+1, bh = y1-y0+1;
    if (bw < minS || bh < minS || bw > maxS || bh > maxS || bw/bh < 0.6 || bw/bh > 1.6 || n/(bw*bh) < 0.62) continue;
    out.push({x: sx/n + 0.5, y: sy/n + 0.5, n});
  }
  return out;
}
function findCorners(squares) {
  const sorted = [...squares].sort((a, b) => b.n - a.n).slice(0, 80);
  let best = null, bestArea = 0;
  for (const ref of sorted) {
    const set = sorted.filter(c => c.n > ref.n*0.65 && c.n < ref.n*1.5);
    if (set.length < 4) continue;
    const pick = f => set.reduce((a, b) => f(b) > f(a) ? b : a);
    const q = [pick(p => -p.x-p.y), pick(p => p.x-p.y), pick(p => p.x+p.y), pick(p => p.y-p.x)];
    if (new Set(q).size < 4) continue;
    const len = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);
    const a = (len(q[0],q[1]) + len(q[3],q[2]))/2, b = (len(q[1],q[2]) + len(q[0],q[3]))/2;
    const ratio = Math.min(a,b) / Math.max(a,b);
    // cạnh ô vuông so với chiều rộng phiếu phải đúng cỡ 7/187
    const side = Math.sqrt(ref.n) / Math.min(a,b);
    if (ratio < 0.52 || ratio > 0.86 || side < 0.025 || side > 0.055) continue;
    if (a*b > bestArea) { bestArea = a*b; best = q; }
  }
  return best;
}
function homography(src, dst) {
  const A = [];
  src.forEach(([x,y], i) => {
    const [u,v] = dst[i];
    A.push([x,y,1,0,0,0,-u*x,-u*y,u], [0,0,0,x,y,1,-v*x,-v*y,v]);
  });
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c+1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c]/A[c][c]; for (let k = c; k < 9; k++) A[r][k] -= f*A[c][k]; }
  }
  const h = A.map((r, i) => r[8]/r[i]);
  return (x, y) => { const d = h[6]*x + h[7]*y + 1; return [(h[0]*x+h[1]*y+h[2])/d, (h[3]*x+h[4]*y+h[5])/d]; };
}
// Tỉ lệ điểm tối trong một vùng tròn trên phiếu (mm)
function darkness(im, map, x, y, r) {
  let dark = 0, all = 0;
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
    if (i*i + j*j > 25) continue;
    const [px, py] = map(x + i*r/5, y + j*r/5);
    const X = px|0, Y = py|0;
    all++;
    if (X >= 0 && Y >= 0 && X < im.w && Y < im.h) { const k = Y*im.w+X; if (im.g[k] < im.bg[k]*0.68) dark++; }
  }
  return dark/all;
}
function locate(im) {
  const q = findCorners(findSquares(im));
  if (!q) return null;
  let best = null;
  for (let r = 0; r < 4; r++) {
    const pts = [0,1,2,3].map(i => q[(i+r)%4]).map(p => [p.x, p.y]);
    const len = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
    if (len(pts[0], pts[1]) > len(pts[1], pts[2])) continue;
    const map = homography(MARKS, pts);
    const score = darkness(im, map, ORIENT[0], ORIENT[1], 1.8) - darkness(im, map, 210-ORIENT[0], ORIENT[1], 1.8);
    if (score > 0.5 && (!best || score > best.score)) best = {map, score};
  }
  return best && best.map;
}
// Độ đậm trung bình trong ô (0 = giấy trắng, 1 = đen kịt): đọc được cả bút chì nhạt
function ink(im, map, x, y, r) {
  let sum = 0, all = 0;
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) {
    if (i*i + j*j > 25) continue;
    const [px, py] = map(x + i*r/5, y + j*r/5);
    const X = px|0, Y = py|0;
    all++;
    if (X >= 0 && Y >= 0 && X < im.w && Y < im.h) { const k = Y*im.w+X; sum += Math.max(0, 1 - im.g[k]/im.bg[k]); }
  }
  return sum/all;
}
const FILLED = 0.07; // chỉ cần dính màu là tính
function readGroup(im, map, bubbles, label, warns) {
  const raw = bubbles.map(b => ({b, d: ink(im, map, b.x, b.y, R*0.8) - (im.bold ? glyphInk(b.v) : 0)}));
  // so với các ô trống cùng nhóm, để bù ảnh tối hoặc mờ
  const sorted = raw.map(x => x.d).sort((a, b) => a - b);
  const base = Math.min(0.16, sorted[Math.floor(raw.length * 0.4)]);
  const on = raw.map(x => ({b: x.b, d: x.d - base})).filter(x => x.d >= FILLED).sort((a, b) => b.d - a.d);
  if (!on.length) return "";
  if (on.length > 1) warns.push(`${label}: nhiều ô dính màu, đã lấy ô đậm nhất (${on[0].b.v})${on[1].d > on[0].d * 0.85 ? ", HAI Ô GẦN BẰNG NHAU, hãy kiểm tra" : ""}`);
  return on[0].b.v;
}
// Giấy cong hoặc ống kính méo làm ô lệch một chút: dò lại vị trí theo viền ô in sẵn
function snap(im, map, bubbles) {
  let best = [0, 0], top = -1;
  for (let dx = -1.6; dx <= 1.61; dx += 0.4) for (let dy = -1.6; dy <= 1.61; dy += 0.4) {
    let sum = 0;
    for (const b of bubbles) for (let a = 0; a < 16; a++) {
      const [px, py] = map(b.x + dx + R*Math.cos(a*Math.PI/8), b.y + dy + R*Math.sin(a*Math.PI/8));
      const X = px|0, Y = py|0;
      if (X >= 0 && Y >= 0 && X < im.w && Y < im.h) sum += Math.max(0, 1 - im.g[Y*im.w+X] / im.bg[Y*im.w+X]);
    }
    sum -= (dx*dx + dy*dy) * bubbles.length * 0.02;
    if (sum > top) { top = sum; best = [dx, dy]; }
  }
  for (const b of bubbles) { b.x += best[0]; b.y += best[1]; }
}
function readSheet(im, exam) {
  const map = locate(im);
  if (!map) throw new Error("Không tìm thấy đủ 4 ô vuông đen. Chụp thẳng hơn, đủ sáng và thấy cả tờ phiếu.");
  const warns0 = [];
  const newSheet = darkness(im, map, VERSION[0], VERSION[1], 1.3) > 0.6;
  const LOWRES = Math.hypot(...map(198.5, 11.5).map((v, i) => v - map(11.5, 11.5)[i])) / 187 < 2.8;
  if (LOWRES) warns0.push("Ảnh hơi nhỏ: đưa phiếu lại gần (webcam máy tính thì xoay ngang tờ phiếu) để đọc chính xác hơn.");
  const warns = [...warns0];
  im.bold = darkness(im, map, BOLDMARK[0], BOLDMARK[1], 1.3) > 0.6;
  const readId = (grid, label) => grid.map(c => c.map(b => ({...b}))).map((col, i) => (snap(im, map, col), readGroup(im, map, col, `${label} cột ${i+1}`, warns) || "_")).join("");
  const code = readId(CODE, "Mã đề"), sbd = readId(SBD, "Số báo danh");
  const pageNo = PAGEBITS.reduce((a, p) => a*2 + (darkness(im, map, p[0], p[1], 1.6) > 0.6 ? 1 : 0), 0);
  const style = darkness(im, map, WRITEMARK[0], WRITEMARK[1], 1.3) > 0.6 ? "write" : "bubble";
  return {map, code, sbd, pageNo, warns, im, exam, newSheet, style};
}
function readAnswers(sc, code) {
  const key = sc.exam.codes[code];
  if (!key) throw new Error(`Bài này chưa có đáp án cho mã đề "${code}".`);
  const pages = layout(key, sc.style), page = pages[sc.pageNo - 1];
  if (!page) throw new Error("Không đọc được số trang hoặc phiếu không khớp với đáp án.");
  const ans = {}, warns = [];
  if (!sc.newSheet && key.some(q => q.t === "sh")) throw new Error("Đây là phiếu mẫu cũ. Phần trả lời ngắn đã đổi, hãy in lại phiếu ở mục In phiếu.");
  for (const q of page.qs) {
    const L = "Câu " + (q.n+1);
    if (q.cells) { ans[q.n] = ""; continue; } // chữ viết tay: reader.js đọc từ ảnh đã nắn thẳng
    // trả lời ngắn cao nên dò từng cột, các dạng khác dò theo từng câu
    if (q.t === "sh") q.cols.forEach(c => snap(sc.im, sc.map, c));
    else if (q.t !== "es") snap(sc.im, sc.map, (q.opts || q.rows).flat());
    if (q.t === "mc") ans[q.n] = readGroup(sc.im, sc.map, q.opts, L, warns);
    else if (q.t === "tf") ans[q.n] = q.rows.map((r, i) => readGroup(sc.im, sc.map, r, L + " ý " + "abcd"[i], warns) || "-").join("");
    else if (q.t === "sh") ans[q.n] = q.cols.map((c, i) => readGroup(sc.im, sc.map, c, L + " cột " + (i+1), warns)).join("");
    else ans[q.n] = "";
  }
  return {key, page, total: pages.length, ans, warns};
}

/* ===== Chấm điểm ===== */
const norm = s => { const t = String(s).trim().replace(".", ","); return /^-?\d+(,\d+)?$/.test(t) ? String(Number(t.replace(",", "."))) : t; };
const maxPoint = (exam, q) => +(q.t === "es" && q.p != null ? q.p : exam.points[q.t]) || 0;
function scoreQ(exam, q, a, essay) {
  const m = maxPoint(exam, q);
  if (q.t === "es") return Math.min(m, Math.max(0, +essay || 0));
  if (q.t === "mc") return String(a ?? "").toUpperCase() === q.a ? m : 0;
  if (q.t === "sh") return a && norm(a) === norm(q.a) ? m : 0;
  const s = String(a ?? "").toUpperCase().replace(/D/g, "Đ");
  const right = [0,1,2,3].filter(i => s[i] === q.a[i]).length;
  return m * [0, 0.1, 0.25, 0.5, 1][right];
}
function total(exam, res) {
  const key = exam.codes[res.code];
  let got = 0, max = 0;
  key.forEach((q, i) => { max += maxPoint(exam, q); got += scoreQ(exam, q, res.ans[i], res.essay[i]); });
  return {got: round(got), max: round(max), conv: max ? round(got/max*exam.scale) : 0};
}

/* ===== Màn hình chấm ===== */
let job = null, queue = [], stream = null, liveTimer = null;
const scanExam = () => examById($("#scanExam").value);
const msg = (t, bad) => { $("#scanMsg").textContent = t; $("#scanMsg").className = bad ? "err" : "muted"; };

function toImage(source, sw, sh) {
  const k = Math.min(1, 1900 / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.round(sw*k); c.height = Math.round(sh*k);
  const x = c.getContext("2d", {willReadFrequently:true});
  x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(source, 0, 0, c.width, c.height);
  return x.getImageData(0, 0, c.width, c.height);
}
const S = 5; // số pixel/mm của ảnh đã nắn thẳng
function warpSheet(src, map) {
  const out = new ImageData(210*S, 297*S);
  for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
    const [u, v] = map((x+0.5)/S, (y+0.5)/S);
    const i = 4*(y*out.width+x), X = u|0, Y = v|0;
    if (X >= 0 && Y >= 0 && X < src.width && Y < src.height) { const j = 4*(Y*src.width+X); for (let k = 0; k < 4; k++) out.data[i+k] = src.data[j+k]; }
    else out.data.fill(255, i, i+4);
  }
  const c = document.createElement("canvas"); c.width = out.width; c.height = out.height;
  c.getContext("2d").putImageData(out, 0, 0);
  return c;
}
function crop(canvas, x, y, w, h) {
  const c = document.createElement("canvas"); c.width = w*S; c.height = h*S;
  c.getContext("2d").drawImage(canvas, x*S, y*S, w*S, h*S, 0, 0, w*S, h*S);
  return c.toDataURL("image/jpeg", 0.65);
}
function process(img) {
  const exam = scanExam();
  if (!exam || !Object.keys(exam.codes).length) throw new Error("Hãy tạo bài và lưu đáp án trước khi chấm.");
  const sc = readSheet(binarize(img), exam);
  const flat = warpSheet(img, sc.map);
  job = {sc, flat, essay: {}};
  $("#rSbd").value = sc.sbd.replace(/_/g, ""); $("#rCode").value = sc.code;
  $("#rName").value = "";
  $("#rNameImg").src = crop(flat, 9, 37, 112, 20);
  $("#review").hidden = false;
  applyCode();
}
function answerImg(q) {
  const a = q.cells[0], b = q.cells[q.cells.length-1];
  return crop(job.flat, a.x, a.y, b.x + b.w - a.x, a.h);
}
function applyCode() {
  if (!job) return;
  const code = $("#rCode").value.trim();
  try { Object.assign(job, readAnswers(job.sc, code), {code}); }
  catch (e) {
    job.code = null; $("#rWarn").innerHTML = `<p class="err">${esc(e.message)}</p>`;
    $("#rTable").innerHTML = $("#rEssays").innerHTML = $("#rScore").textContent = "";
    $("#rSave").disabled = true; draw(); return;
  }
  $("#rSave").disabled = false;
  const doubt = [];
  for (const q of job.page.qs) if (q.cells) {
    const r = readWritten(job.flat, q);
    job.ans[q.n] = r.text;
    if (!r.sure) doubt.push(q.n);
  }
  const prev = findResult($("#rSbd").value.trim());
  if (prev && !$("#rName").value) $("#rName").value = prev.name || "";
  const warns = [...job.sc.warns, ...job.warns];
  if (job.total > 1) warns.unshift(`Phiếu trang ${job.sc.pageNo}/${job.total}. Điểm tổng được cộng dồn theo số báo danh.`);
  $("#rWarn").innerHTML = warns.length ? `<p class="warn">${warns.map(esc).join("<br>")}</p>` : "";
  $("#rEssays").innerHTML = job.page.qs.filter(q => q.t === "es").map(q => {
    const b = q.box, m = maxPoint(job.sc.exam, job.key[q.n]);
    return `<div class="essay"><b>Câu ${q.n+1} (tự luận)</b><img src="${crop(job.flat, b.x, b.y, b.w, b.h)}" alt="Bài viết câu ${q.n+1}">
      <label>Điểm (tối đa ${m})<input type="number" min="0" max="${m}" step="0.25" data-es="${q.n}" value="${prev?.essay[q.n] ?? ""}"></label></div>`;
  }).join("");
  for (const inp of document.querySelectorAll("[data-es]")) {
    if (inp.value !== "") job.essay[inp.dataset.es] = +inp.value;
    inp.oninput = () => { job.essay[inp.dataset.es] = inp.value === "" ? undefined : +inp.value; update(); };
  }
  $("#rTable").innerHTML = `<tr><th>Câu</th><th>Đáp án</th><th>Bài làm</th><th>Điểm</th></tr>` + job.page.qs.filter(q => q.t !== "es").map(q =>
    `<tr><td>${q.n+1}</td><td>${esc(job.key[q.n].a)}</td><td>${q.cells ? `<img class="cellimg" src="${answerImg(q)}" alt="Bài làm câu ${q.n+1}"> ` : ""}<input size="6" maxlength="${q.t === "mc" ? 1 : q.t === "tf" ? 4 : 6}" data-q="${q.n}" value="${esc(job.ans[q.n])}" autocomplete="off"></td><td id="pt${q.n}"></td></tr>`).join("");
  const inputs = [...document.querySelectorAll("[data-q]")], writing = job.sc.style === "write";
  inputs.forEach((inp, k) => {
    inp.oninput = () => {
      job.ans[inp.dataset.q] = inp.value.toUpperCase(); update();
      // gõ đủ ký tự thì nhảy sang câu tiếp
      if (writing && inp.maxLength < 6 && inp.value.length >= inp.maxLength) inputs[k+1]?.focus();
    };
    inp.onfocus = () => inp.select();
    inp.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); inputs[k+1]?.focus(); } };
  });
  if (writing) {
    for (const inp of inputs) if (doubt.includes(+inp.dataset.q)) inp.classList.add("doubt");
    $("#rWarn").innerHTML += `<p class="warn">Phiếu ghi: máy đã đọc chữ viết, hãy đối chiếu với ảnh từng ô.${doubt.length ? " Chưa chắc (tô vàng): câu " + doubt.map(n => n+1).join(", ") + "." : ""}</p>`;
  }
  update();
}
function update() {
  let got = 0, max = 0;
  for (const q of job.page.qs) {
    const k = job.key[q.n], p = scoreQ(job.sc.exam, k, job.ans[q.n], job.essay[q.n]);
    got += p; max += maxPoint(job.sc.exam, k);
    const cell = $("#pt"+q.n);
    if (cell) { cell.textContent = round(p); cell.className = p ? "ok" : "err"; }
  }
  $("#rScore").textContent = `Điểm trang này: ${round(got)} / ${round(max)}`;
  draw();
}
function draw() {
  const c = $("#warp"); c.width = job.flat.width; c.height = job.flat.height;
  const x = c.getContext("2d"); x.drawImage(job.flat, 0, 0);
  if (!job.code) return;
  x.lineWidth = 3;
  const ring = (b, col) => { x.strokeStyle = col; x.beginPath(); x.arc(b.x*S, b.y*S, (R+0.4)*S, 0, 7); x.stroke(); };
  const mark = (group, mine, right) => group.forEach(b => {
    if (b.v === mine) ring(b, b.v === right ? "#0a8f3c" : "#d52b1e");
    else if (b.v === right) ring(b, "#1769d1");
  });
  for (const q of job.page.qs) {
    if (q.cells) continue;
    const k = job.key[q.n], a = String(job.ans[q.n] ?? "");
    if (q.t === "mc") mark(q.opts, a, k.a);
    if (q.t === "tf") q.rows.forEach((r, i) => mark(r, a[i]?.replace("D", "Đ"), k.a[i]));
    if (q.t === "sh") { const ok = a && norm(a) === norm(k.a); q.cols.forEach((col, i) => col.forEach(b => { if (b.v === a[i]) ring(b, ok ? "#0a8f3c" : "#d52b1e"); })); }
  }
}
const findResult = sbd => job && data.results.find(r => r.exam === job.sc.exam.id && r.sbd === sbd);
$("#rCode").onchange = () => { job.essay = {}; applyCode(); };
$("#rSbd").onchange = () => { job.essay = {}; $("#rName").value = ""; applyCode(); };
$("#rSave").onclick = () => {
  const sbd = $("#rSbd").value.trim();
  if (!/^\d{1,6}$/.test(sbd)) return alert("Nhập số báo danh (1 đến 6 chữ số).");
  let r = findResult(sbd);
  if (r && r.code !== job.code) {
    if (!confirm(`SBD ${sbd} đã được chấm với mã đề ${r.code}. Thay bằng bài này?`)) return;
    data.results = data.results.filter(x => x !== r); r = null;
  } else if (r && r.pages.includes(job.sc.pageNo) && !confirm(`SBD ${sbd} đã chấm trang này. Ghi đè?`)) return;
  if (!r) data.results.push(r = {exam: job.sc.exam.id, sbd, code: job.code, name: "", ans: {}, essay: {}, pages: []});
  Object.assign(r.ans, job.ans);
  for (const q of job.page.qs) if (q.t === "es") r.essay[q.n] = job.essay[q.n];
  r.name = $("#rName").value.trim();
  r.savedAt = Date.now();
  if (!r.pages.includes(job.sc.pageNo)) r.pages.push(job.sc.pageNo);
  r.style = job.sc.style;
  persist(); msg(`Đã lưu SBD ${sbd}.`); celebrate(`Đã lưu SBD ${sbd}`); next();
};
$("#rSkip").onclick = () => next();
function next() {
  job = null; $("#review").hidden = true;
  if (queue.length) loadFile(queue.shift());
}
async function loadFile(file) {
  msg(`Đang đọc ${file.name}… (còn ${queue.length} ảnh chờ)`);
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    process(toImage(im, im.naturalWidth, im.naturalHeight));
    msg(`${file.name} (còn ${queue.length} ảnh chờ)`);
  } catch (e) {
    const t = `${file.name}: ${e.name === "EncodingError" ? "không mở được ảnh, hãy dùng JPG hoặc PNG" : e.message}`;
    msg(t, true);
    if (queue.length) { alert(t); loadFile(queue.shift()); }
  } finally { URL.revokeObjectURL(url); }
}
$("#files").onchange = ev => { queue = [...ev.target.files]; ev.target.value = ""; if (queue.length) loadFile(queue.shift()); };

function stopCam() {
  stream?.getTracks().forEach(t => t.stop()); stream = null; clearInterval(liveTimer);
  $("#video").hidden = true; $("#camShot").disabled = true; $("#camStart").textContent = "Bật camera";
}
$("#camStart").onclick = async () => {
  if (stream) return stopCam();
  try {
    stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment", width:{ideal:1920}, height:{ideal:1440}}});
  } catch (e) { return msg("Không mở được camera. Cần mở trang bằng https (GitHub Pages) và cho phép dùng camera.", true); }
  const v = $("#video"); v.srcObject = stream; v.hidden = false; await v.play();
  $("#camShot").disabled = false; $("#camStart").textContent = "Tắt camera";
  let last = null, armed = true;
  liveTimer = setInterval(() => {
    if (!v.videoWidth || job) return;
    const k = 900 / Math.max(v.videoWidth, v.videoHeight);
    const found = locate(binarize(toImage(v, v.videoWidth*k, v.videoHeight*k)));
    v.style.outline = found ? "5px solid #0a8f3c" : "5px solid transparent";
    msg(found ? "Đã thấy phiếu (viền xanh). Giữ yên hoặc bấm Chụp và chấm." : "Đưa cả tờ phiếu vào khung hình, đủ 4 ô vuông đen.");
    const p = found && found(105, 148);
    // phải đưa phiếu cũ ra khỏi khung hình thì mới tự chụp tiếp
    if (!p) armed = true;
    else if (armed && $("#auto").checked && last && Math.hypot(p[0]-last[0], p[1]-last[1]) < 8) { armed = false; $("#camShot").click(); }
    last = p;
  }, 800);
};
$("#camShot").onclick = () => {
  const v = $("#video");
  try { process(toImage(v, v.videoWidth, v.videoHeight)); msg("Đã chụp. Kiểm tra bên dưới rồi lưu."); $("#review").scrollIntoView({behavior:"smooth"}); }
  catch (e) { msg(e.message, true); }
};
$("#scanExam").onchange = ev => { curId = ev.target.value; job = null; queue = []; $("#review").hidden = true; };

/* ===== Kết quả, sao lưu ===== */
function resultRows() {
  const e = cur(); if (!e) return [];
  return data.results.filter(r => r.exam === e.id && e.codes[r.code]).sort((a, b) => a.sbd.localeCompare(b.sbd, undefined, {numeric:true})).map(r => {
    const t = total(e, r), key = e.codes[r.code], pages = layout(key, r.style);
    const missing = pages.map((_, i) => i+1).filter(p => !r.pages.includes(p));
    const ungraded = key.filter((q, i) => q.t === "es" && r.essay[i] === undefined).length;
    const note = [missing.length ? "thiếu trang " + missing.join(",") : "", ungraded ? `${ungraded} câu tự luận chưa chấm` : ""].filter(Boolean).join("; ");
    return {r, t, note};
  });
}
function showResults() {
  fillExamSelects();
  const rows = resultRows();
  $("#csv").disabled = !rows.length;
  $("#stats").textContent = rows.length ? `${rows.length} bài · trung bình ${round(rows.reduce((a, x) => a + x.t.conv, 0)/rows.length)} · cao nhất ${Math.max(...rows.map(x => x.t.conv))} · thấp nhất ${Math.min(...rows.map(x => x.t.conv))}` : "Chưa có bài nào được chấm.";
  $("#resTable").innerHTML = rows.length ? `<tr><th>SBD</th><th>Họ tên</th><th>Mã đề</th><th>Điểm thô</th><th>Điểm quy đổi</th><th>Ghi chú</th><th></th></tr>` +
    rows.map(({r, t, note}) => `<tr><td>${esc(r.sbd)}</td><td>${esc(r.name)}</td><td>${esc(r.code)}</td><td>${t.got}/${t.max}</td><td><b>${t.conv}</b></td><td>${esc(note)}</td><td><button class="bad" data-del="${esc(r.sbd)}">Xoá</button></td></tr>`).join("") : "";
}
$("#resExam").onchange = ev => { curId = ev.target.value; showResults(); };
$("#resTable").onclick = ev => {
  const sbd = ev.target.dataset.del;
  if (sbd === undefined || !confirm(`Xoá bài của SBD ${sbd}?`)) return;
  data.results = data.results.filter(r => !(r.exam === curId && r.sbd === sbd)); persist(); showResults();
};
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("#csv").onclick = () => {
  const cell = v => { let s = String(v ?? ""); if (/^[=+@]/.test(s) || /^-(?!\d)/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const lines = [["SBD","Họ tên","Mã đề","Điểm thô","Điểm tối đa","Điểm quy đổi","Ghi chú"],
    ...resultRows().map(({r, t, note}) => [r.sbd, r.name, r.code, t.got, t.max, t.conv, note])];
  download("ket-qua.csv", "\ufeffsep=,\r\n" + lines.map(l => l.map(cell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
};
$("#export").onclick = () => download("sao-luu-cham-bai.json", JSON.stringify(data), "application/json");
$("#import").onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = "";
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.exams) || !Array.isArray(d.results)) throw 0;
    if (!confirm("Thay toàn bộ dữ liệu hiện tại bằng bản sao lưu này?")) return;
    useData(d); persist(); alert("Đã khôi phục.");
  } catch (e) { alert("File sao lưu không hợp lệ."); }
};

$("#wipe").onclick = () => {
  if (!confirm("Xoá TẤT CẢ đề, đáp án và điểm đang hiển thị? Không khôi phục được.")) return;
  useData({exams: [], results: []}); persist();
};

/* ===== Điều hướng ===== */
function showTab(t) {
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  document.querySelectorAll(".tab").forEach(s => s.classList.toggle("on", s.id === t));
  if (t !== "scan") stopCam();
  if (t === "exams") showExam(drafts[$("#code").value] !== undefined ? $("#code").value : undefined);
  if (t === "sheets") showSheets();
  if (t === "results") showResults();
  if (t === "scan") fillExamSelects();
  if (t === "analysis") showAnalysis();
  if (t === "admin") showAdmin();
  if (t === "home") showHome();
}
$("nav").onclick = ev => { const t = ev.target.closest("button")?.dataset.tab; if (t) showTab(t); };
