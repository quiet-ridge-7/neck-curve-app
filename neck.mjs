// neck.mjs — 横向きの写真から、首の後ろの線を取り出して、曲がりを数字にする。画面は使わない(試験できる)。
//   座標は、写真の画素(左右反転していない、カメラが見たとおりの向き)。
//   facing: 写真の中で、顔が向いている向き。"left"(鼻が画像の左)なら、首の後ろは右側。"right" はその逆。
//   形と範囲は、"left" の向きで決めて、"right" は、左右を入れ替える。 長さの単位 U = 写真の短い辺。

// ★ すべて仮の値。実際の写真を見て、調整する
export const NECK = {
  top: -0.05, bottom: 0.22,        // 首の後ろの線を探す高さ(画面の真ん中から、U の何倍か)
  startX: 0.0, endX: 0.42,         // 横の探し方: 画面の真ん中(首の中)から、後ろ側へ、ここまで
  cropTop: -0.42, cropBottom: 0.5, // 切り分けの部品に渡す範囲(頭の上から肩まで)
  minFound: 0.7,                   // 線の点が取れた高さの割合の下限
  jump: 0.03,                      // 上下に隣り合う点が、これ(U の何倍か)より横に飛んだら、ガタガタ
  maxJumps: 0.12,                  // ガタガタの割合の上限
  edgeMin: 6,                      // 明るさの境目とみなす、最小の強さ(0〜255 の差)
};

export const frontSign = (facing) => (facing === "left" ? -1 : 1);   // 顔の向き(前)の、x の向き

// "left" の向きで決めた x を、facing に合わせる
const mirrorX = (x, W, facing) => (facing === "left" ? x : W - x);

// 画面に重ねる、横向きの人の形のガイド。 head: だ円。 lines: 折れ線(鼻、首の後ろ、首の前、背中、胸)
export function guideShape(W, H, facing) {
  const U = Math.min(W, H), cx = W / 2, cy = H / 2;
  const P = (dx, dy) => ({ x: mirrorX(cx + dx * U, W, facing), y: cy + dy * U });
  const head = P(-0.03, -0.17);
  return {
    head: { x: head.x, y: head.y, rx: 0.17 * U, ry: 0.2 * U },
    lines: [
      [P(-0.195, -0.2), P(-0.24, -0.13), P(-0.19, -0.1)],          // 鼻
      [P(0.11, -0.09), P(0.095, 0.03), P(0.12, 0.2)],               // 首の後ろ
      [P(-0.11, 0.0), P(-0.085, 0.08), P(-0.085, 0.2)],             // 首の前
      [P(0.12, 0.2), P(0.24, 0.29), P(0.3, 0.46)],                  // 背中
      [P(-0.085, 0.2), P(-0.19, 0.27), P(-0.22, 0.44)],             // 胸
    ],
  };
}

// 首の後ろの線を探す範囲。 rows: 高さ(画素)の並び。 from → to: 横に探す向き
export function searchRegion(W, H, facing, opt = NECK) {
  const U = Math.min(W, H), cy = H / 2;
  const y0 = Math.max(0, Math.round(cy + opt.top * U)), y1 = Math.min(H - 1, Math.round(cy + opt.bottom * U)), step = Math.max(2, Math.round(U / 220));
  const rows = [];
  for (let y = y0; y <= y1; y += step) rows.push(y);
  const clampX = (x) => Math.max(0, Math.min(W - 1, Math.round(x)));
  return { rows, step, y0, y1, from: clampX(mirrorX(W / 2 + opt.startX * U, W, facing)), to: clampX(mirrorX(W / 2 + opt.endX * U, W, facing)) };
}

// 切り分けの部品(横長 16:9)に渡す形。 src: 写真から切り出す四角。 canvas: 渡す画像の大きさ。 pad: 切り出した物を置く位置(余りは黒)
export function cropPlan(W, H, opt = NECK) {
  const U = Math.min(W, H), cy = H / 2;
  const y = Math.max(0, Math.round(cy + opt.cropTop * U)), h = Math.min(H, Math.round(cy + opt.cropBottom * U)) - y;
  const cw = Math.round((h * 16) / 9), w = Math.min(W, cw), x = Math.round((W - w) / 2);
  return { src: { x, y, w, h }, canvas: { w: Math.max(cw, w), h }, pad: { x: Math.round((Math.max(cw, w) - w) / 2), y: 0 } };
}

// 切り分けの結果 mask({ data, w, h }。切り出した画像に対応)を、写真の座標で読む関数にする。
//   部品が「背景」を 1 で返す版にも対応: ガイドの頭の中が背景で、上の両すみが人なら、反対にする
export function maskReader(mask, plan, W, H, facing) {
  const raw = (x, y) => {
    const u = (x - plan.src.x + plan.pad.x) / plan.canvas.w, v = (y - plan.src.y + plan.pad.y) / plan.canvas.h;
    if (x < plan.src.x || x >= plan.src.x + plan.src.w || y < plan.src.y || y >= plan.src.y + plan.src.h) return null;
    return mask.data[Math.min(mask.h - 1, Math.max(0, Math.floor(v * mask.h))) * mask.w + Math.min(mask.w - 1, Math.max(0, Math.floor(u * mask.w)))];
  };
  const head = guideShape(W, H, facing).head, s = plan.src;
  const inHead = raw(head.x, head.y), corners = [raw(s.x + 2, s.y + 2), raw(s.x + s.w - 3, s.y + 2)];
  const invert = inHead !== null && inHead < 0.5 && corners.every((c) => c !== null && c >= 0.5);
  return (x, y) => { const p = raw(x, y); return p === null ? null : invert ? 1 - p : p; };
}

// 明るさの画像 gray({ data, w, h }。写真と同じ大きさ)で、x のまわり ±r の中の、いちばん強い左右の境目。弱ければ x のまま
function snapToEdge(gray, x, y, r, opt) {
  if (!gray) return x;
  let best = x, score = opt.edgeMin;
  const at = (i) => gray.data[y * gray.w + i];
  for (let i = Math.max(2, Math.round(x - r)); i <= Math.min(gray.w - 3, Math.round(x + r)); i++) {
    const g = Math.abs(at(i + 2) + at(i + 1) - at(i - 1) - at(i - 2)) / 2 - (Math.abs(i - x) / Math.max(1, r)) * 3;   // 切り分けの位置に近い方を、少し優先する
    if (g > score) { score = g; best = i + 0.0; }
  }
  return best;
}

// 首の後ろの線の点を、高さごとに探す: 首の中(人)から後ろへ見て、背景に変わる最初の所。次に、明るさの境目に合わせる
export function backContour(read, region, W, H, { gray = null, maskStep = 4 } = {}, opt = NECK) {
  const dir = Math.sign(region.to - region.from) || 1, points = [];
  for (const y of region.rows) {
    const start = read(region.from, y);
    if (start === null || start < 0.5) continue;                     // 首の中に人がいない高さは、使わない
    let found = null;
    for (let x = region.from; dir > 0 ? x <= region.to : x >= region.to; x += dir) {
      const a = read(x, y), b = read(x + 2 * dir, y);
      if (a !== null && a < 0.5 && (b === null || b < 0.5)) { found = x - dir * 0.5; break; }
    }
    if (found !== null) points.push({ x: snapToEdge(gray, found, y, maskStep * 1.5, opt), y });
  }
  return points;
}

const median = (v) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// とびはねを消して(中央値)、なめらかにする(移動平均)。
//   見る範囲は、いつも前後同じ数にする(片側だけを見ると、斜めの線が、端で曲がってしまう)。両端の1点は、となりの2点の傾きから延ばす
export function smoothLine(points, k = 3) {
  const n = points.length;
  const around = (list, i, half) => { const h = Math.min(half, i, n - 1 - i); return list.slice(i - h, i + h + 1).map((q) => q.x); };
  const med = points.map((p, i) => ({ y: p.y, x: median(around(points, i, k)) }));
  if (n >= 5) {   // 端の1点は、そのままだと、とびはねが残るので、となりから延ばす
    med[0].x = 2 * med[1].x - med[2].x;
    med[n - 1].x = 2 * med[n - 2].x - med[n - 3].x;
  }
  return med.map((p, i) => { const v = around(med, i, 2); return { y: p.y, x: v.reduce((a, x) => a + x, 0) / v.length }; });
}

// 曲がりの数字。 線の上の端と下の端を結んだ直線(弦)から、いちばん離れた所を測る
//   depthPct: 弦の長さに対する %(+ = 前へくぼんでいる、− = 後ろへふくらんでいる)  at: その高さ(上から %)
//   tiltDeg: 弦の傾き(度。+ = 上の端が、下の端より前)
export function curveMetrics(points, facing) {
  if (points.length < 6) return null;
  const f = frontSign(facing), k = Math.max(1, Math.min(3, Math.floor(points.length / 8)));
  const avg = (list) => ({ x: list.reduce((a, p) => a + p.x, 0) / list.length, y: list.reduce((a, p) => a + p.y, 0) / list.length });
  const T = avg(points.slice(0, k)), B = avg(points.slice(-k)), L = Math.hypot(B.x - T.x, B.y - T.y);
  if (!(L > 10)) return null;
  const u = { x: (B.x - T.x) / L, y: (B.y - T.y) / L }, n = { x: f * u.y, y: -f * u.x };   // n: 弦に直角で、前を向く
  let best = { d: 0, s: L / 2 };
  for (const p of points) {
    const d = (p.x - T.x) * n.x + (p.y - T.y) * n.y, s = (p.x - T.x) * u.x + (p.y - T.y) * u.y;
    if (Math.abs(d) > Math.abs(best.d)) best = { d, s };
  }
  return {
    top: T, bottom: B, length: L,
    depthPct: (best.d / L) * 100, at: Math.max(0, Math.min(100, (best.s / L) * 100)),
    deepest: { x: T.x + u.x * best.s + n.x * best.d, y: T.y + u.y * best.s + n.y * best.d, footX: T.x + u.x * best.s, footY: T.y + u.y * best.s },
    tiltDeg: (Math.atan2(f * (T.x - B.x), B.y - T.y) * 180) / Math.PI,
  };
}

// ---- C1〜C7 の目安 ★ 骨の位置を測った物ではない ----
// 手前の耳の高さ(p1)と、手前の肩の高さ(p12)の間を11等分し、p3 を C1、p9 を C7 にする。横は、首の後ろの輪郭
// 手前 = 写真で左向きなら本人の左、右向きなら本人の右。 landmarks: 姿勢の部品の点(x, y は 0〜1)
export function earShoulder(landmarks, W, H, facing) {
  const [e, s, name] = facing === "left" ? [7, 11, "左"] : [8, 12, "右"];
  const at = (p) => (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 ? { x: p.x * W, y: p.y * H } : null);
  const ear = at(landmarks?.[e]), shoulder = at(landmarks?.[s]);
  return ear && shoulder && shoulder.y > ear.y ? { ear, shoulder, name } : null;
}
export const markLevels = (es) => Array.from({ length: 12 }, (_, i) => ({ p: i + 1, y: es.ear.y + ((es.shoulder.y - es.ear.y) * i) / 11 }));

// 輪郭の線(上から下)の、高さ y の x。その高さの近くに点が無ければ null
function xAt(line, y, near) {
  const i = line.findIndex((p) => p.y >= y);
  if (i < 0) return line.length && y - line[line.length - 1].y <= near ? line[line.length - 1].x : null;
  if (i === 0 || line[i].y === y) return line[i].y - y <= near ? line[i].x : null;
  const a = line[i - 1], b = line[i];
  return b.y - a.y <= 2 * near ? a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y) : null;
}

// 高さ y0〜y1 で、耳と肩を結んだ線の上(首の中)から後ろへ見て、首の後ろの輪郭を取る。rows: 探した高さ
function contourAlong(read, es, y0, y1, W, H, facing, how, opt) {
  const U = Math.min(W, H), step = Math.max(2, Math.round(U / 220)), back = -frontSign(facing);
  const clampX = (x) => Math.max(0, Math.min(W - 1, Math.round(x)));
  const raw = [], rows = [];
  for (let y = Math.max(0, Math.round(y0)); y <= Math.min(H - 1, y1); y += step) {
    const t = (y - es.ear.y) / (es.shoulder.y - es.ear.y), from = clampX(es.ear.x + (es.shoulder.x - es.ear.x) * t);
    rows.push(y);
    raw.push(...backContour(read, { rows: [y], from, to: clampX(from + back * (opt.endX * U)) }, W, H, how, opt));
  }
  return { raw, rows, step };
}

// 緑の線(曲がりの測定)を、C1〜C7 と同じ線で取る: 高さは C1(p3)から C7(p9)まで。region は analyzeNeck に渡す
export function markContour(read, es, W, H, facing, how = {}, opt = NECK) {
  const levels = markLevels(es), { raw, rows, step } = contourAlong(read, es, levels[2].y, levels[8].y, W, H, facing, how, opt);
  return { raw, region: { rows, step, y0: rows[0] ?? Math.round(levels[2].y), y1: rows[rows.length - 1] ?? Math.round(levels[8].y) } };
}

// C1〜C7 の点を、線(緑の線。上から下)の上に置く。線が無い高さの番号は、出さない(でっち上げない)
export function marksOnLine(line, es, W, H) {
  const step = Math.max(2, Math.round(Math.min(W, H) / 220));
  return markLevels(es).slice(2, 9).map((l, k) => ({ label: "C" + (k + 1), y: l.y, x: xAt(line, l.y, 2 * step) })).filter((m) => m.x !== null);
}

// C1〜C7 の点(緑の線と同じ線の上)
export function vertebraMarks(read, es, W, H, facing, how = {}, opt = NECK) {
  return marksOnLine(smoothLine(markContour(read, es, W, H, facing, how, opt).raw), es, W, H);
}

// 全体: 点が足りない・ガタガタの時は ok = false(理由つき)。 points はなめらかにした線
export function analyzeNeck(rawPoints, region, W, H, facing, opt = NECK) {
  const U = Math.min(W, H), found = region.rows.length ? rawPoints.length / region.rows.length : 0;
  let jumps = 0;
  for (let i = 1; i < rawPoints.length; i++) if (Math.abs(rawPoints[i].x - rawPoints[i - 1].x) > opt.jump * U) jumps++;
  const jumpRate = rawPoints.length > 1 ? jumps / (rawPoints.length - 1) : 0;
  const points = smoothLine(rawPoints), m = curveMetrics(points, facing);
  const reason = !m || found < opt.minFound ? "few" : jumpRate > opt.maxJumps ? "rough" : null;
  return { ok: !reason, reason, found, jumpRate, points, metrics: m };
}

export const REASON_TEXT = {
  facing: "顔の向きが分からないので、測りませんでした。「撮り直す」を押して、真横を向くか、「画面の中の顔の向き」を手で選んで撮ってください",
  few: "首の後ろの線が、取れませんでした。ガイドの形に、横向きで合わせて、撮り直してください。顔の向きの選び方も、確かめてください",
  rough: "線がガタガタです。髪が首にかかっていないか、背景が服や髪と似ていないかを、確かめて、撮り直してください",
};

export function resultTexts(r) {
  if (!r) return { verdict: "撮影していません", depth: "—", at: "—", tilt: "—", found: "—" };
  const m = r.metrics, show = r.ok && m;
  return {
    verdict: show ? "首の後ろの線が取れました。写真の線が、実際の首に沿っているかを、確かめてください" : REASON_TEXT[r.reason],
    depth: show ? (m.depthPct >= 0 ? "くぼみ " + m.depthPct.toFixed(1) : "ふくらみ " + (-m.depthPct).toFixed(1)) + " %" : "—",
    at: show ? "上から " + Math.round(m.at) + " %" : "—",
    tilt: show ? (m.tiltDeg >= 0 ? "+" : "") + m.tiltDeg.toFixed(1) + " 度" : "—",
    found: r.reason === "facing" ? "—" : Math.round(r.found * 100) + " %",
  };
}
