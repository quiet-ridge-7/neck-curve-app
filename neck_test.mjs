// neck_test.mjs — 首の後ろの線の取り出しと、曲がりの計算の試験(作り物の形。本物の写真は使わない)。  実行: node neck_test.mjs
import { NECK, guideShape, searchRegion, cropPlan, maskReader, backContour, smoothLine, curveMetrics, analyzeNeck, resultTexts, vertebraMarks } from "./neck.mjs";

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
  const line = [{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 50 }, { x: 0, y: 60 }], m = vertebraMarks(line);
  check("V1 7つで、C1 が上の端、C7 が下の端。点の間隔がそろっていなくても、長さで6等分", m.map((p) => p.label).join() === "C1,C2,C3,C4,C5,C6,C7" && m.every((p, i) => near(p.y, i * 10, 1e-9) && near(p.x, 0, 1e-9)), JSON.stringify(m));
  const slant = vertebraMarks([{ x: 0, y: 0 }, { x: 30, y: 40 }, { x: 0, y: 80 }]);
  const steps = slant.slice(1).map((p, i) => Math.hypot(p.x - slant[i].x, p.y - slant[i].y));
  check("V2 曲がった線では、線の上に置く(真ん中の C4 は、いちばん出た所)", near(slant[3].x, 30, 1e-9) && near(slant[3].y, 40, 1e-9) && steps.every((d) => near(d, 50 / 3, 1e-9)), JSON.stringify(steps));
  check("V3 点が足りない・長さがない時は、番号を出さない", vertebraMarks([]).length === 0 && vertebraMarks([{ x: 1, y: 1 }]).length === 0 && vertebraMarks([{ x: 1, y: 1 }, { x: 1, y: 1 }]).length === 0);
  const reg = { rows: Array.from({ length: 40 }, (_, i) => 100 + i * 5) }, straight = reg.rows.map((y) => ({ x: 300, y }));
  const good = analyzeNeck(straight, reg, 1280, 720, "left"), bad = analyzeNeck(straight.slice(0, 10), reg, 1280, 720, "left");
  check("V4 線が取れた時だけ、番号が付く。取れなかった時(ok でない)は、付けない", good.ok && good.marks.length === 7 && !bad.ok && bad.marks.length === 0, JSON.stringify([good.marks.length, bad.marks.length]));
}
console.log(failures.length ? "\n失敗: " + failures.length : "\nすべて OK");
process.exit(failures.length ? 1 : 0);
