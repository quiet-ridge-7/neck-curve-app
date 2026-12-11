// neck_test.mjs — 首の後ろの線の取り出しと、曲がりの計算の試験(作り物の形。本物の写真は使わない)。  実行: node neck_test.mjs
import { NECK, guideShape, searchRegion, cropPlan, maskReader, backContour, markContour, smoothLine, curveMetrics, analyzeNeck, resultTexts, vertebraMarks, earShoulder, markLevels } from "./neck.mjs";

const failures = [];
const check = (name, cond, detail = "") => { console.log((cond ? "OK " : "NG ") + name + (cond ? "" : "  <- " + detail)); if (!cond) failures.push(name); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
let seed = 5;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// 作り物の横向きの人(facing "left" で作り、"right" は左右を入れ替える)。 depth: くぼみ(画素)  tilt: 後ろの線の傾き(度。+ は上が前)
function scene({ W = 1280, H = 720, facing = "left", depth = 0, tilt = 0, noise = 0, invert = false, empty = false, maskW = 256, maskH = 144 }) {
  const U = Math.min(W, H), region = searchRegion(W, H, facing), plan = cropPlan(W, H);
  const y0 = region.y0, y1 = region.y1, slope = Math.tan((tilt * Math.PI) / 180);
  const jit = new Map();
  const backX = (y) => {
    const yy = Math.max(y0, Math.min(y1, y));
    if (noise && !jit.has(y)) jit.set(y, (rnd() - 0.5) * 2 * noise);
    return W / 2 + 0.14 * U - depth * Math.sin((Math.PI * (yy - y0)) / (y1 - y0)) - slope * (y1 - yy) + (jit.get(y) || 0);
  };
  const head = guideShape(W, H, "left").head;
  const person = (x, y) => {
    if (empty) return false;
    const cx = facing === "left" ? x : W - x;   // "left" の座標
    if (((cx - head.x) / head.rx) ** 2 + ((y - head.y) / head.ry) ** 2 <= 1 && y < y0) return true;
    return y >= y0 - 0.1 * U && cx >= W / 2 - 0.1 * U && cx <= backX(y);
  };
  const data = new Float32Array(maskW * maskH);
  for (let j = 0; j < maskH; j++) for (let i = 0; i < maskW; i++) {
    const x = ((i + 0.5) * plan.canvas.w) / maskW - plan.pad.x + plan.src.x, y = ((j + 0.5) * plan.canvas.h) / maskH - plan.pad.y + plan.src.y;
    const p = person(x, y) ? 1 : 0;
    data[j * maskW + i] = invert ? 1 - p : p;
  }
  const gray = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) gray[y * W + x] = person(x + 0.5, y) ? 40 : 200;
  return { W, H, facing, region, plan, mask: { data, w: maskW, h: maskH }, gray: { data: gray, w: W, h: H }, truth: (y) => (facing === "left" ? backX(y) : W - backX(y)) };
}
const extract = (s, useGray = true) => {
  const raw = backContour(maskReader(s.mask, s.plan, s.W, s.H, s.facing), s.region, s.W, s.H, { gray: useGray ? s.gray : null, maskStep: s.plan.canvas.w / s.mask.w + 2 });
  return { raw, res: analyzeNeck(raw, s.region, s.W, s.H, s.facing) };
};
const err = (s, pts) => pts.reduce((a, p) => a + Math.abs(p.x - s.truth(p.y)), 0) / pts.length;

{
  const g = guideShape(1280, 720, "left"), h = guideShape(1280, 720, "right");
  check("N1 ガイドの形: 左向きは、頭が真ん中より少し左で、鼻が左。右向きは、左右を入れ替えた形", g.head.x < 640 && near(h.head.x, 1280 - g.head.x, 1e-9) && g.lines[0][1].x < g.head.x - g.head.rx && near(h.lines[0][1].x, 1280 - g.lines[0][1].x, 1e-9));
  const l = searchRegion(1280, 720, "left"), r = searchRegion(1280, 720, "right");
  check("N2 探す範囲: 左向きは、真ん中から右(後ろ)へ。右向きは、左へ。高さは首のあたり", l.from === 640 && l.to > 900 && r.from === 640 && r.to < 380 && l.y0 === 324 && l.y1 === 518 && l.rows.length > 50, JSON.stringify({ l: [l.from, l.to, l.y0, l.y1], r: [r.from, r.to] }));
  for (const [W, H] of [[1280, 720], [720, 1280], [640, 480]]) {
    const p = cropPlan(W, H), s = p.src;
    check(`N3 ${W}×${H}: 切り分けに渡す画像は 16:9。切り出しは写真の中で、探す範囲を含む`, near(p.canvas.w / p.canvas.h, 16 / 9, 0.01) && s.x >= 0 && s.y >= 0 && s.x + s.w <= W && s.y + s.h <= H && s.y <= searchRegion(W, H, "left").y0 && s.y + s.h >= searchRegion(W, H, "left").y1 && p.pad.x + s.w <= p.canvas.w, JSON.stringify(p));
  }
}
for (const facing of ["left", "right"]) {
  for (const [W, H] of [[1280, 720], [720, 1280]]) {
    const depth = 0.03 * Math.min(W, H), s = scene({ W, H, facing, depth }), { res } = extract(s);
    const L = s.region.y1 - s.region.y0, want = (depth / L) * 100;
    check(`N4 ${facing} ${W}×${H}: くぼみのある首の線が取れる。線の位置の誤差は平均 3画素以内、くぼみの深さは ${want.toFixed(1)}% ± 1.5、真ん中あたり、傾きは 0 ± 1度`, res.ok && err(s, res.points) < 3 && near(res.metrics.depthPct, want, 1.5) && near(res.metrics.at, 50, 15) && near(res.metrics.tiltDeg, 0, 1), JSON.stringify({ e: err(s, res.points), m: res.metrics && [res.metrics.depthPct, res.metrics.at, res.metrics.tiltDeg], f: res.found }));
  }
  const t = scene({ facing, tilt: 10 }), tr = extract(t).res;
  check(`N5 ${facing}: 上が前に 10度かたむいた、まっすぐな線は、傾き +10 ± 1度、くぼみは 1% 未満`, tr.ok && near(tr.metrics.tiltDeg, 10, 1) && Math.abs(tr.metrics.depthPct) < 1, JSON.stringify(tr.metrics && [tr.metrics.tiltDeg, tr.metrics.depthPct]));
  const b = scene({ facing, depth: -20 }), br = extract(b).res;
  check(`N6 ${facing}: 後ろへふくらんだ線は、マイナス(ふくらみ)`, br.ok && br.metrics.depthPct < -7 && /ふくらみ/.test(resultTexts(br).depth), resultTexts(br).depth);
}
{
  const s = scene({ depth: 20 });
  const withGray = extract(s, true).res, noGray = extract(s, false).res;
  check("N7 明るさの境目に合わせると、切り分けだけより、位置の誤差が小さい", err(s, withGray.points) < err(s, noGray.points), JSON.stringify([err(s, withGray.points), err(s, noGray.points)]));
  const inv = extract(scene({ depth: 20, invert: true })).res;
  check("N8 部品が、背景を 1 で返しても、同じ線が取れる(ガイドの頭と、すみの値で、判断する)", inv.ok && near(inv.metrics.depthPct, withGray.metrics.depthPct, 0.5), JSON.stringify(inv.metrics && inv.metrics.depthPct));
  const none = extract(scene({ empty: true })).res;
  check("N9 人がいない時は、ok でない(線が取れない)。数字は —", !none.ok && none.reason === "few" && resultTexts(none).depth === "—" && /取れませんでした/.test(resultTexts(none).verdict), JSON.stringify([none.reason, none.found]));
  const rough = scene({ depth: 10, noise: 40, maskW: 1280, maskH: 720 }), rr = extract(rough, false).res;
  check("N10 境目がガタガタ(上下で大きく飛ぶ)の時は、ok でない(ガタガタ)", !rr.ok && rr.reason === "rough", JSON.stringify([rr.reason, rr.jumpRate, rr.found]));
  const wrong = extract(scene({ depth: 20, facing: "left" }));
  const mis = scene({ depth: 20, facing: "left" });
  const misRes = analyzeNeck(backContour(maskReader(mis.mask, mis.plan, mis.W, mis.H, "right"), searchRegion(mis.W, mis.H, "right"), mis.W, mis.H, {}), searchRegion(mis.W, mis.H, "right"), mis.W, mis.H, "right");
  check("N11 顔の向きの選び方が逆だと、後ろではなく、首の前の線(まっすぐ)を測ってしまう(くぼみがほぼ 0)。だから、向きの確認が大事", wrong.res.ok && misRes.metrics && Math.abs(misRes.metrics.depthPct) < 2, JSON.stringify(misRes.metrics && misRes.metrics.depthPct));
  const spike = [...Array(20)].map((_, i) => ({ x: 100 + (i === 10 ? 60 : 0), y: i * 3 }));
  check("N12 1点だけのとびはねは、なめらかにする時に消える", smoothLine(spike).every((p) => near(p.x, 100, 1e-9)));
  check("N13 点が 6つ未満なら、数字は出さない", curveMetrics([{ x: 0, y: 0 }, { x: 0, y: 30 }], "left") === null && resultTexts(null).verdict === "撮影していません" && NECK.minFound === 0.7);
  const t = resultTexts(withGray);
  check("N14 数字の文字: くぼみは %、高さは上から %、傾きは度", /^くぼみ \d+\.\d %$/.test(t.depth) && /^上から \d+ %$/.test(t.at) && /^[+-]\d+\.\d 度$/.test(t.tilt) && /^\d+ %$/.test(t.found), JSON.stringify(t));
}
// ---- C1〜C7 の目安 ----
{
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
  lm[7] = { x: 0.50, y: 0.25 }; lm[11] = { x: 0.52, y: 0.75 }; lm[8] = { x: 0.40, y: 0.30 }; lm[12] = { x: 0.40, y: 0.80 };
  const L = earShoulder(lm, 1000, 660, "left"), R = earShoulder(lm, 1000, 660, "right");
  check("V1 手前の耳と肩: 左向きは本人の左、右向きは本人の右", L.name === "左" && L.ear.x === 500 && L.shoulder.x === 520 && R.name === "右" && R.ear.x === 400, JSON.stringify([L, R]));
  const es = { ear: { x: 500, y: 100 }, shoulder: { x: 500, y: 430 } }, p = markLevels(es);
  check("V2 耳(p1)から肩(p12)までを11等分: 30 ずつ", p.length === 12 && p[0].y === 100 && p[11].y === 430 && p.every((q, i) => q.p === i + 1 && near(q.y, 100 + 30 * i, 1e-9)));
  // 左向きの人: 首の中は x = 440〜背中の線。背中の線は斜め
  const backAt = (y) => 580 + 0.2 * (y - 100), read = (x, y) => (x >= 440 && x <= backAt(y) ? 1 : 0);
  const m = vertebraMarks(read, es, 1000, 660, "left");
  check("V3 p3 が C1、p9 が C7。横は首の後ろの輪郭の上", m.map((q) => q.label).join() === "C1,C2,C3,C4,C5,C6,C7" && near(m[0].y, 160, 1e-9) && near(m[6].y, 340, 1e-9) && m.every((q) => near(q.x, backAt(q.y), 2)), JSON.stringify(m));
  const mirror = vertebraMarks((x, y) => read(1000 - x, y), es, 1000, 660, "right");
  check("V4 右向きでは、左側の輪郭に置く", mirror.length === 7 && mirror.every((q) => near(q.x, 1000 - backAt(q.y), 2)), JSON.stringify(mirror));
  const along = markContour(read, es, 1000, 660, "left"), res = analyzeNeck(along.raw, along.region, 1000, 660, "left");
  check("V6 緑の線は、C1(p3)から C7(p9)の高さで、C1〜C7 と同じ輪郭の上に取る", res.ok && near(along.region.y0, 160, 1) && near(along.region.y1, 340, 3) && res.points.every((q) => q.y >= 160 && q.y <= 340 && near(q.x, backAt(q.y), 2)) && m.every((q) => near(q.x, res.points.reduce((a, b) => (Math.abs(b.y - q.y) < Math.abs(a.y - q.y) ? b : a)).x, 2)), JSON.stringify([along.region.y0, along.region.y1, res.found]));
  const half = vertebraMarks((x, y) => (y < 250 ? read(x, y) : 0), es, 1000, 660, "left");
  check("V5 輪郭が取れない高さの番号は、出さない(でっち上げない)", half.map((q) => q.label).join() === "C1,C2,C3,C4", JSON.stringify(half.map((q) => q.label)));
  const bad = lm.map((q) => ({ ...q })); bad[11] = { x: 0.5, y: 1.2 };
  const upside = lm.map((q) => ({ ...q })); upside[11] = { x: 0.5, y: 0.1 };
  check("V6 点が無い、肩が画面の外、肩が耳より上、の時は出さない", earShoulder(null, 100, 100, "left") === null && earShoulder(bad, 100, 100, "left") === null && earShoulder(upside, 100, 100, "left") === null);
}
console.log(failures.length ? "\n失敗: " + failures.length : "\nすべて OK");
process.exit(failures.length ? 1 : 0);
