"use strict";
/* Đọc đáp án từ file. Mọi việc chạy trên máy người dùng, file không được tải đi đâu. */
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/build/";
const MAX_FILE = 500 * 1024 * 1024;

// Đọc một mục trong file zip (docx, xlsx) mà không nạp cả file vào bộ nhớ
async function openZip(file) {
  const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  const tailAt = Math.max(0, file.size - 66000), tail = await view(tailAt, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("File bị hỏng hoặc không đúng định dạng.");
  const size = tail.getUint32(end+12, true), off = tail.getUint32(end+16, true);
  const dir = await view(off, off+size), files = {};
  for (let p = 0; p + 46 <= size;) {
    const n = dir.getUint16(p+28, true), m = dir.getUint16(p+30, true), k = dir.getUint16(p+32, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p+46, n));
    files[name] = {method: dir.getUint16(p+10, true), len: dir.getUint32(p+20, true), at: dir.getUint32(p+42, true)};
    p += 46+n+m+k;
  }
  return {
    names: Object.keys(files),
    async xml(name) {
      const f = files[name];
      if (!f) return null;
      const h = await view(f.at, f.at+30);
      const start = f.at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      let blob = file.slice(start, start + f.len);
      if (f.method === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      return new DOMParser().parseFromString(await blob.text(), "application/xml");
    }
  };
}
const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
// Mỗi hàm đọc trả về các "hàng"; mỗi hàng là danh sách ô chữ
async function readDocx(file) {
  const doc = await (await openZip(file)).xml("word/document.xml");
  if (!doc) throw new Error("Không phải file Word .docx.");
  const text = p => tags(p, "*").map(e => e.localName === "t" ? e.textContent : e.localName === "tab" || e.localName === "br" ? " " : "").join("");
  const rows = [];
  const walk = node => {
    for (const c of node.children) {
      if (c.localName === "p") rows.push([text(c)]);
      else if (c.localName === "tr") rows.push([...c.children].filter(x => x.localName === "tc").map(tc => tags(tc, "p").map(text).join(" ").trim()));
      else walk(c);
    }
  };
  walk(tags(doc, "body")[0]);
  return rows;
}
async function readXlsx(file) {
  const zip = await openZip(file);
  const ss = await zip.xml("xl/sharedStrings.xml");
  const strings = ss ? tags(ss, "si").map(si => tags(si, "t").map(t => t.textContent).join("")) : [];
  const rows = [];
  for (const name of zip.names.filter(n => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()) {
    for (const row of tags(await zip.xml(name), "row")) {
      const cells = [];
      for (const c of tags(row, "c")) {
        const col = [...(c.getAttribute("r") || "A").replace(/\d/g, "")].reduce((a, ch) => a*26 + ch.charCodeAt(0) - 64, 0) - 1;
        const v = tags(c, "v")[0]?.textContent ?? tags(c, "t")[0]?.textContent ?? "";
        cells[col] = c.getAttribute("t") === "s" ? strings[+v] ?? "" : v;
      }
      rows.push(Array.from(cells, x => x ?? ""));
    }
  }
  return rows;
}
const HEADING = /(BẢNG|PHẦN)?\s*ĐÁP\s*ÁN|HƯỚNG\s*DẪN\s*CHẤM/i;
// tiêu đề "ĐÁP ÁN" đứng một mình một ô (không phải nhãn hàng trong bảng)
const isHeading = r => { const c = r.filter(x => String(x).trim()); const t = String(c[0] || "").normalize("NFC"); return c.length === 1 && t.length < 80 && HEADING.test(t) && !/PHẦN\s+[IVX\d]/i.test(t); };
async function readPdf(file, progress) {
  let lib;
  try { lib = await import(PDFJS + "pdf.min.mjs"); }
  catch (e) { throw new Error("Không tải được thư viện đọc PDF. Kiểm tra mạng rồi thử lại."); }
  lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([`import "${PDFJS}pdf.worker.min.mjs";`], {type:"text/javascript"}));
  const url = URL.createObjectURL(file);
  try {
    const pdf = await lib.getDocument({url}).promise;
    let rows = [];
    // đọc từ trang cuối lên, dừng khi gặp tiêu đề đáp án
    for (let n = pdf.numPages; n >= 1; n--) {
      progress(`Đang đọc trang ${n}/${pdf.numPages}…`);
      const items = (await (await pdf.getPage(n)).getTextContent()).items.filter(i => i.str.trim());
      items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
      const lines = [];
      for (const it of items) {
        const l = lines[lines.length-1];
        if (l && Math.abs(l.y - it.transform[5]) < 3) l.items.push(it);
        else lines.push({y: it.transform[5], items: [it]});
      }
      const pageRows = lines.map(l => {
        const cells = []; let right = -1e9;
        for (const it of l.items.sort((a, b) => a.transform[4] - b.transform[4])) {
          const x = it.transform[4];
          if (x - right > 6) cells.push(it.str.trim()); else cells[cells.length-1] += (x - right > 1 ? " " : "") + it.str.trim();
          right = x + it.width;
        }
        return cells;
      });
      rows = pageRows.concat(rows);
      if (pageRows.some(isHeading)) break;
    }
    if (!rows.length) throw new Error("PDF này là ảnh chụp/scan, không có chữ để đọc. Hãy dùng file Word, Excel hoặc dán đáp án.");
    return rows;
  } finally { URL.revokeObjectURL(url); }
}

/* Rút đáp án từ các hàng. Trả về {mãĐề|"": [đáp án theo thứ tự]} và cảnh báo */
const isNum = c => /^(?:CÂU\s*)?\d{1,3}[.:]?$/.test(c);
const cellAnswer = c => {
  const t = c.replace(/\s+/g, "").replace(/\.$/, "");
  if (/^[A-D]$/.test(t) || /^-?\d+([.,]\d+)?$/.test(t) && t.length <= 6 || /^[ĐS]{4}$/.test(t) || /^TL(:\d+([.,]\d+)?)?$/.test(t)) return t;
  return null;
};
const cleanTF = s => s
  .replace(/\bĐÚNG\b|(?<![\p{L}])ĐÚNG(?![\p{L}])/gu, "Đ").replace(/(?<![\p{L}])SAI(?![\p{L}])/gu, "S")
  .replace(/(?<![\p{L}])A\s*[).\-:]\s*([ĐS])[\s,;]*B\s*[).\-:]\s*([ĐS])[\s,;]*C\s*[).\-:]\s*([ĐS])[\s,;]*D\s*[).\-:]\s*([ĐS])(?![\p{L}])/gu, "$1$2$3$4");

function extractCode(rows) {
  const out = []; // {n, a}
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], next = rows[i+1];
    // bảng Đúng/Sai theo hàng: Câu 1 | Đ | S | Đ | S
    if (isNum(r[0] || "") && r.length >= 5 && r.slice(1, 5).every(c => /^[ĐS]$/.test(c))) {
      out.push({n: +r[0].replace(/\D/g, ""), a: r.slice(1, 5).join("")}); continue;
    }
    // bảng dọc có cột "Đáp án": Câu | Đáp án | Giải thích
    const col = r.indexOf("ĐÁP ÁN");
    if (col > 0 && /^(CÂU( HỎI)?|STT)$/.test(r[0])) {
      while (isNum(rows[i+1]?.[0] || "")) {
        const row = rows[++i], v = (row[col] || "").replace(/\s+/g, "");
        // chấp nhận đáp án kèm đơn vị, ví dụ "540 mg"
        const a = cellAnswer(v) || v.match(/^-?\d+(?:[.,]\d+)?/)?.[0];
        if (a && a.length <= 6) out.push({n: +row[0].replace(/\D/g, ""), a});
      }
      continue;
    }
    const nums = r.map((c, k) => isNum(c) ? k : -1).filter(k => k >= 0);
    // bảng Đúng/Sai: hàng số câu, bên dưới là các hàng a, b, c, d
    if (nums.length >= 1 && [1,2,3,4].every(d => /^[ABCD]\s*[).]?$/.test(rows[i+d]?.[0] || "") && nums.every(k => /^[ĐS]$/.test(rows[i+d][k] || "")))) {
      for (const k of nums) out.push({n: +r[k].replace(/\D/g, ""), a: [1,2,3,4].map(d => rows[i+d][k]).join("")});
      i += 4; continue;
    }
    // bảng ngang: hàng số câu, hàng đáp án
    if (nums.length >= 2 && next && nums.filter(k => cellAnswer(next[k] || "")).length >= nums.length * 0.8) {
      for (const k of nums) { const a = cellAnswer(next[k] || ""); if (a) out.push({n: +r[k].replace(/\D/g, ""), a}); }
      i++; continue;
    }
    // dạng trong dòng: "1.A 2.B", "Câu 1: -2,5", "1 | A | 2 | B"
    const line = r.join("  ");
    const re = /(?<![\p{L}\d,.\-])(?:CÂU\s*)?(\d{1,3})(?:\s*[.):\-–]?\s*([ĐS]{4}|TL(?::\d+(?:[.,]\d+)?)?|[A-D])(?![\p{L}\d])|(?:\s*[.):–]\s*|\s+)(-?\d+(?:[.,]\d+)?)(?![\p{L}\d]|[.):]))/gu;
    const found = [...line.matchAll(re)];
    const used = found.reduce((a, m) => a + m[0].length, 0);
    const rest = line.replace(/CHỌN|ĐÁP ÁN/g, "").replace(/[\s|;,.]/g, "").length;
    // bỏ qua dòng chủ yếu là nội dung câu hỏi
    if (found.length && used >= rest * 0.6) for (const m of found) {
      const a = m[2] || m[3];
      if (a.length <= 6 || a.startsWith("TL")) out.push({n: +m[1], a});
    }
  }
  // số câu lặp lại nghĩa là bắt đầu phần mới (PHẦN I, II, III)
  const parts = []; let seen = new Map();
  for (const e of out) {
    if (!seen.size || seen.has(e.n)) parts.push(seen = new Map());
    seen.set(e.n, e.a);
  }
  const qs = [], warns = [];
  parts.forEach((p, i) => {
    const ns = [...p.keys()].sort((a, b) => a - b);
    for (let n = ns[0]; n < ns[ns.length-1]; n++) if (!p.has(n)) warns.push(`Phần ${i+1}: thiếu câu ${n}`);
    ns.forEach(n => qs.push(p.get(n)));
  });
  return {qs, warns};
}
// Chia theo "PHẦN I, II, ..." để biết dạng câu, điểm mỗi câu và đếm câu tự luận
const PART = /^PHẦN\s+([IVX]+|\d+)(?![\p{L}\d])/u;
const num = s => +s.replace(",", ".");
function extractParts(rows, raw, points) {
  const starts = rows.map((r, i) => PART.test(raw[i]) && r.filter(Boolean).length === 1 ? i : -1).filter(i => i >= 0);
  if (!starts.length) return extractCode(rows);
  const qs = [], warns = [];
  starts.forEach((s, k) => {
    const end = starts[k+1] ?? rows.length, head = raw[s], block = rows.slice(s+1, end);
    const type = /TỰ LUẬN/.test(head) ? "es" : /TRẢ LỜI NGẮN/.test(head) ? "sh" : /ĐÚNG/.test(head) ? "tf" : "mc";
    const each = head.match(/MỖI CÂU\s*(\d+(?:[.,]\d+)?)\s*ĐIỂM/);
    if (each && type !== "tf") points[type] = num(each[1]);
    if (type === "tf") {
      const full = raw.slice(s, end).join(" ").match(/4 Ý\s*=\s*(\d+(?:[.,]\d+)?)/);
      if (full) points.tf = num(full[1]);
    }
    if (type === "es") {
      let count = new Set(block.map(r => (r[0] || "").match(/^CÂU\s*(\d+)/)?.[1]).filter(Boolean)).size;
      const sum = head.match(/\(\s*(\d+(?:[.,]\d+)?)\s*ĐIỂM/);
      if (!count && sum && each) count = Math.round(num(sum[1]) / num(each[1]));
      if (!count) warns.push("Không đếm được số câu tự luận, hãy thêm TL vào cuối");
      for (let i = 0; i < count; i++) qs.push("TL");
    } else {
      const x = extractCode(block);
      if (!x.qs.length) warns.push(`Không đọc được ${head.split(/[.:(]/)[0].toLowerCase()}`);
      qs.push(...x.qs); warns.push(...x.warns.map(w => w.replace(/^Phần \d+/, head.split(/[.:(]/)[0])));
    }
  });
  return {qs, warns};
}
function extractKeys(rawRows) {
  const upper = rawRows.map(r => r.map(c => String(c).normalize("NFC").toUpperCase().trim()));
  let rows = upper.map(r => r.map(c => cleanTF(c).trim()));
  // giữ bản chưa rút gọn để đọc tiêu đề từng phần ("đúng sai" không bị đổi thành "Đ S")
  let raw = upper.map(r => r.filter(Boolean).join(" "));
  let at = -1;
  rows.forEach((r, i) => { if (isHeading(r)) at = i; });
  if (at >= 0) {
    // nhiều tiêu đề liền nhau (mỗi mã đề một bảng): lấy từ tiêu đề đầu của cụm cuối
    for (let i = at-1; i >= 0 && i >= rows.length * 0.5; i--) if (isHeading(rows[i])) at = i;
    // mỗi mã đề một tiêu đề "Đáp án – mã đề ...": bắt đầu từ tiêu đề đầu tiên
    const first = rows.findIndex(r => isHeading(r) && /MÃ\s*ĐỀ/.test(r.join(" ")));
    if (first >= 0) at = Math.min(at, first);
    rows = rows.slice(at); raw = raw.slice(at);
  }
  const result = {}, warns = [], points = {};
  const add = (code, from, to) => {
    const x = extractParts(rows.slice(from, to), raw.slice(from, to), points);
    if (x.qs.length) { result[code] = x.qs; warns.push(...x.warns.map(w => (code ? `Mã ${code}: ` : "") + w)); }
  };
  // bảng nhiều mã đề: Câu | 101 | 102 | ...
  const head = rows.findIndex(r => r.length >= 2 && /^(CÂU|CÂU HỎI|MÃ ĐỀ|CÂU\s*\/\s*MÃ ĐỀ)$/.test(r[0]) && r.slice(1).every(c => /^\d{3}$/.test(c)));
  if (head >= 0) {
    const codes = rows[head].slice(1), lists = codes.map(() => []);
    for (const r of rows.slice(head+1)) if (isNum(r[0] || "")) codes.forEach((c, k) => { const a = cellAnswer(r[k+1] || ""); if (a) lists[k].push(a); });
    codes.forEach((c, k) => { if (lists[k].length) result[c] = lists[k]; });
    return {result, warns, points};
  }
  // các khối "Mã đề 101 ..."
  const marks = [];
  rows.forEach((r, i) => { const m = r.join(" ").match(/MÃ\s*ĐỀ(?:\s*THI)?\s*[:\-]?\s*(\d{3})/); if (m) marks.push({i, code: m[1]}); });
  if (marks.length > 1) marks.forEach((m, k) => add(m.code, m.i+1, marks[k+1]?.i));
  else {
    add(marks[0]?.code || "", 0);
    if (!Object.keys(result).length) { // file chỉ có đáp án, không đánh số
      const p = parseKey(rows.map(r => r.join(" ")).filter(t => !HEADING.test(t) && !/MÃ\s*ĐỀ/.test(t)).join("\n"));
      if (p.qs.length && !p.errors.length) result[marks[0]?.code || ""] = p.qs.map(q => q.t === "es" ? "TL" + (q.p != null ? ":" + q.p : "") : q.a);
    }
  }
  return {result, warns, points};
}

async function importKeyFile(file) {
  const say = (t, cls="muted") => { $("#fileMsg").textContent = t; $("#fileMsg").className = cls; };
  const examId = curId;
  if (file.size > MAX_FILE) return say("File lớn hơn 500 MB.", "err");
  say(`Đang đọc ${file.name}…`);
  try {
    const ext = file.name.split(".").pop().toLowerCase();
    let rows;
    if (ext === "docx") rows = await readDocx(file);
    else if (ext === "xlsx") rows = await readXlsx(file);
    else if (ext === "pdf") rows = await readPdf(file, say);
    else if (ext === "txt" || ext === "csv") {
      if (file.size > 5e6) throw new Error("File chữ quá lớn để là file đáp án.");
      rows = (await file.text()).split(/\r?\n/).map(l => ext === "csv" ? l.split(/[;\t]|,(?=\s*(?:[A-DĐS]|\d{1,3}\b|CÂU))/i).map(c => c.replace(/^"|"$/g, "")) : l.split("\t"));
    } else throw new Error("Chỉ đọc được .docx, .xlsx, .pdf, .txt, .csv.");
    if (curId !== examId) return;
    const {result, warns, points} = extractKeys(rows);
    const codes = Object.keys(result);
    if (!codes.length) throw new Error("Không tìm thấy đáp án trong file. Đặt tiêu đề ĐÁP ÁN trước bảng đáp án rồi thử lại.");
    const pointText = Object.entries(points).map(([t, v]) => `${TYPE_NAME[t]} ${v}`).join(", ");
    if (pointText) { Object.assign(cur().points, points); persist(); }
    let first = null;
    for (const c of codes) {
      const code = c || $("#code").value.trim() || "101";
      drafts[code] = result[c].map((a, i) => `${i+1}. ${a}`).join("\n");
      first = first || code;
    }
    showExam(first);
    say(`Đã đọc ${codes.map(c => `${result[c].length} câu${c ? " (mã " + c + ")" : ""}`).join(", ")}. Hãy kiểm tra rồi bấm "Lưu đáp án mã đề này".` + (pointText ? ` Đã đặt điểm mỗi câu theo file: ${pointText}.` : "") + (warns.length ? " Chú ý: " + warns.slice(0, 6).join("; ") : ""), warns.length ? "warn" : "ok");
  } catch (e) { say(e.message || "Không đọc được file.", "err"); }
}
$("#keyFile").onchange = ev => { const f = ev.target.files[0]; ev.target.value = ""; if (f) importKeyFile(f); };
for (const type of ["dragover","dragleave","drop"]) $("#drop").addEventListener(type, ev => {
  ev.preventDefault();
  $("#drop").classList.toggle("over", type === "dragover");
  if (type === "drop" && ev.dataTransfer.files[0]) importKeyFile(ev.dataTransfer.files[0]);
});
