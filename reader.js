"use strict";
/* Đọc chữ viết tay trong phiếu ghi. Chỉ cần phân biệt A B C D Đ S, chữ số, dấu phẩy và dấu trừ:
   so hình nét viết với nhiều mẫu, giống mẫu nào nhất thì lấy chữ đó. */
const GW = 20, GH = 28;
// Nét mẫu trong khung rộng 0..1, cao 0..1. arc(tâm x, y, bán kính x, y, góc đầu, góc cuối) tính theo độ, chiều kim đồng hồ
const arc = (cx, cy, rx, ry, a0, a1) => Array.from({length:17}, (_, i) => {
  const t = (a0 + (a1 - a0) * i / 16) * Math.PI / 180;
  return [cx + rx*Math.cos(t), cy + ry*Math.sin(t)];
});
const dee = [[[.1,0],[.1,1]], [[.1,0],[.45,0], ...arc(.45,.5,.5,.5,-90,90), [.1,1]]];
const SHAPES = {
  A: [[[[0,1],[.5,0],[1,1]], [[.2,.65],[.8,.65]]], [[[0,1],[.35,.1],[.55,0],[.75,.15],[1,1]], [[.18,.6],[.85,.6]]]],
  B: [[[[0,0],[0,1]], [[0,0],[.55,0], ...arc(.55,.25,.32,.25,-90,90), [0,.5]], [[0,.5],[.62,.5], ...arc(.62,.75,.38,.25,-90,90), [0,1]]]],
  C: [[arc(.6,.5,.6,.5,315,45)], [arc(.55,.5,.55,.5,290,70)]],
  D: [dee, [[[.05,.02],[.05,1]], arc(.05,.5,.9,.5,-90,90)]],
  "Đ": [[...dee, [[0,.5],[.45,.5]]], [[[.25,0],[.25,1]], arc(.25,.5,.72,.5,-90,90), [[0,.48],[.55,.48]]]],
  S: [[[...arc(.5,.25,.45,.25,340,90), ...arc(.5,.75,.48,.25,270,520)]], [[[.9,.1],[.5,0],[.1,.2],[.3,.45],[.75,.55],[.95,.8],[.55,1],[.05,.9]]]],
  "0": [[arc(.5,.5,.42,.5,0,360)], [arc(.5,.5,.3,.5,0,360)]],
  "1": [[[[.2,.25],[.6,0],[.6,1]]], [[[.5,0],[.5,1]]], [[[.2,.22],[.55,0],[.55,1]], [[.2,1],[.9,1]]]],
  "2": [[[...arc(.5,.28,.45,.28,180,390), [0,1],[1,1]]]],
  "3": [[[...arc(.45,.25,.45,.25,200,450), ...arc(.45,.75,.52,.25,270,520)]], [[[.05,0],[.9,0],[.4,.42], ...arc(.45,.71,.5,.29,270,510)]]],
  "4": [[[[.72,1],[.72,0],[0,.7],[1,.7]]], [[[.3,0],[.05,.6],[1,.6]], [[.75,.25],[.75,1]]]],
  "5": [[[[.9,0],[.15,0],[.08,.46], ...arc(.45,.68,.5,.32,225,510)]]],
  "6": [[[[.75,0],[.35,.25],[.08,.65]], arc(.5,.72,.42,.28,180,540)]],
  "7": [[[[0,0],[1,0],[.35,1]]], [[[0,0],[1,0],[.4,1]], [[.25,.5],[.85,.5]]]],
  "8": [[arc(.5,.25,.36,.25,90,450), arc(.5,.74,.45,.26,270,630)]],
  "9": [[arc(.5,.29,.44,.29,0,360), [[.94,.29],[.88,.6],[.6,1]]], [[arc(.5,.29,.44,.29,0,360), [[.94,.29],[.94,1]]].flat()]]
};
// Đưa hình về khung chuẩn, làm nhoè nhẹ để chấp nhận nét lệch
function features(mask, w, h) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y*w+x]) { x0 = Math.min(x0,x); x1 = Math.max(x1,x); y0 = Math.min(y0,y); y1 = Math.max(y1,y); }
  if (x1 < 0) return null;
  const bw = x1-x0+1, bh = y1-y0+1, k = Math.min((GW-2)/bw, (GH-2)/bh);
  let g = new Float32Array(GW*GH);
  const ox = (GW - bw*k)/2, oy = (GH - bh*k)/2;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (mask[y*w+x])
    for (let v = (y-y0)*k+oy; v < (y-y0+1)*k+oy; v += .7) for (let u = (x-x0)*k+ox; u < (x-x0+1)*k+ox; u += .7) g[(v|0)*GW+(u|0)] = 1;
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(GW*GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x+dx, Y = y+dy;
        if (X >= 0 && Y >= 0 && X < GW && Y < GH) s += g[Y*GW+X] * (2-Math.abs(dx)) * (2-Math.abs(dy));
      }
      o[y*GW+x] = s/16;
    }
    g = o;
  }
  let mean = 0; for (const v of g) mean += v; mean /= g.length;
  let len = 0; for (let i = 0; i < g.length; i++) { g[i] -= mean; len += g[i]*g[i]; }
  len = Math.sqrt(len) || 1;
  for (let i = 0; i < g.length; i++) g[i] /= len;
  return g;
}
let templates = null;
function buildTemplates() {
  let seed = 7;
  const rnd = (a) => ((seed = (seed * 48271) % 2147483647) / 2147483647 * 2 - 1) * a;
  const W = 48, H = 60, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", {willReadFrequently:true});
  templates = {};
  for (const [ch, variants] of Object.entries(SHAPES)) {
    templates[ch] = [];
    for (const strokes of variants) for (let n = 0; n < 40; n++) {
      const wide = 22 + rnd(7), tall = 38 + rnd(5), shear = n ? rnd(.28) : 0, turn = n ? rnd(.14) : 0;
      x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
      x.strokeStyle = "#000"; x.lineCap = x.lineJoin = "round"; x.lineWidth = 4 + rnd(1.8);
      for (const line of strokes) {
        x.beginPath();
        line.forEach(([px, py], i) => {
          let u = (px - .5) * wide + (n ? rnd(.9) : 0), v = (py - .5) * tall + (n ? rnd(.9) : 0);
          u -= shear * v;
          const X = W/2 + u*Math.cos(turn) - v*Math.sin(turn), Y = H/2 + u*Math.sin(turn) + v*Math.cos(turn);
          i ? x.lineTo(X, Y) : x.moveTo(X, Y);
        });
        x.stroke();
      }
      const d = x.getImageData(0, 0, W, H).data, mask = new Uint8Array(W*H);
      for (let i = 0; i < W*H; i++) mask[i] = d[4*i] < 150 ? 1 : 0;
      templates[ch].push(features(mask, W, H));
    }
  }
}
// Lấy nét viết trong một ô (mm) của ảnh đã nắn thẳng, bỏ đường kẻ khung và chấm bẩn
function cellMask(flat, cell) {
  const inset = 0.7*S, X = Math.round(cell.x*S + inset), Y = Math.round(cell.y*S + inset);
  const w = Math.round(cell.w*S - 2*inset), h = Math.round(cell.h*S - 2*inset);
  const d = flat.getContext("2d", {willReadFrequently:true}).getImageData(X, Y, w, h).data;
  const g = Array.from({length:w*h}, (_, i) => (d[4*i]*77 + d[4*i+1]*150 + d[4*i+2]*29) >> 8);
  const paper = [...g].sort((a, b) => a - b)[Math.floor(w*h*0.85)];
  const mask = Uint8Array.from(g, v => v < paper*0.74 ? 1 : 0);
  // đường kẻ khung còn sót: hàng/cột gần mép tối gần hết
  const clearRow = y => { let n = 0; for (let x = 0; x < w; x++) n += mask[y*w+x]; if (n > w*0.65) for (let x = 0; x < w; x++) mask[y*w+x] = 0; };
  const clearCol = x => { let n = 0; for (let y = 0; y < h; y++) n += mask[y*w+x]; if (n > h*0.65) for (let y = 0; y < h; y++) mask[y*w+x] = 0; };
  const edgeY = Math.round(h*0.13), edgeX = Math.round(w*0.13);
  for (let i = 0; i < edgeY; i++) { clearRow(i); clearRow(h-1-i); }
  for (let i = 0; i < edgeX; i++) { clearCol(i); clearCol(w-1-i); }
  const seen = new Uint8Array(w*h);
  let total = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (let s = 0; s < w*h; s++) {
    if (!mask[s] || seen[s]) continue;
    const blob = [s]; seen[s] = 1;
    for (let k = 0; k < blob.length; k++) {
      const p = blob[k], px = p % w, py = (p - px) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const a = px+dx, b = py+dy, q = b*w+a;
        if (a >= 0 && b >= 0 && a < w && b < h && mask[q] && !seen[q]) { seen[q] = 1; blob.push(q); }
      }
    }
    if (blob.length < 6) { for (const p of blob) mask[p] = 0; continue; }
    total += blob.length;
    for (const p of blob) { const px = p % w, py = (p - px) / w; x0 = Math.min(x0,px); x1 = Math.max(x1,px); y0 = Math.min(y0,py); y1 = Math.max(y1,py); }
  }
  return {mask, w, h, total, bw: x1-x0+1, bh: y1-y0+1};
}
// allowed: các ký tự hợp lệ của ô. Trả về {ch, sure}
function readChar(flat, cell, allowed) {
  const m = cellMask(flat, cell);
  if (m.total < 10) return {ch:"", sure:true};
  const small = m.bh < cell.h*S*0.34;
  if (allowed.includes("-") && small) return m.bw >= m.bh*1.35 ? {ch:"-", sure:true} : {ch:",", sure:true};
  templates || buildTemplates();
  const f = features(m.mask, m.w, m.h);
  const scores = [...allowed].filter(c => templates[c]).map(c => {
    const best = templates[c].map(t => { let s = 0; for (let i = 0; i < f.length; i++) s += f[i]*t[i]; return s; }).sort((a, b) => b - a);
    return {c, s: (best[0] + best[1] + best[2]) / 3};
  }).sort((a, b) => b.s - a.s);
  return {ch: scores[0].c, sure: scores[0].s > 0.62 && scores[0].s - scores[1].s > 0.035};
}
function readWritten(flat, q) {
  const allowed = q.t === "mc" ? "ABCD" : q.t === "tf" ? "ĐS" : "0123456789-,";
  const r = q.cells.map(c => readChar(flat, c, allowed));
  return {text: r.map(x => x.ch || (q.t === "tf" ? "-" : "")).join(""), sure: r.every(x => x.sure)};
}
