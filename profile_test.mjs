// profile_test.mjs — 横顔の判定の試験(作り物の形。本物の顔は使わない)。  実行: node profile_test.mjs
import { PROFILE, silhouette, profileFeatures, faceTurn, judgeProfile, judgeFromMask, poseFacing, AUTO, COUNT, autoTotalMs, readyCall, stepHold } from "./profile.mjs";
import { cropPlan } from "./neck.mjs";

const failures = [];
const check = (name, cond, detail = "") => { console.log((cond ? "OK " : "NG ") + name + (cond ? "" : "  <- " + detail)); if (!cond) failures.push(name); };

// 作り物の人。 kind: "side"(横向き。鼻が dir の側)/ "front"(正面)/ "round"(鼻の無い横向き)/ "none"
function person(kind, { W = 1280, H = 720, dir = "left", maskW = 256, maskH = 144, clutter = false } = {}) {
  const U = Math.min(W, H), plan = cropPlan(W, H);
  const poly = (pts, x, y) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const inside = (x, y) => {
    if (kind === "none") return false;
    const dx = ((kind !== "front" && dir === "right" ? W - x : x) - W / 2) / U, dy = (y - H / 2) / U;   // 左向きで作る
    if (clutter && x < W / 2 - 0.55 * U) return true;                                             // 離れた所の物
    const headRx = kind === "front" ? 0.15 : 0.17;
    if ((dx / headRx) ** 2 + ((dy + 0.17) / 0.19) ** 2 <= 1) return true;
    if (kind === "front") return poly([[-0.08, -0.03], [0.08, -0.03], [0.09, 0.12], [0.45, 0.24], [0.46, 0.6], [-0.46, 0.6], [-0.45, 0.24], [-0.09, 0.12]], dx, dy);
    if (kind === "side" && poly([[-0.165, -0.2], [-0.225, -0.12], [-0.15, -0.09]], dx, dy)) return true;   // 鼻
    return poly([[-0.1, -0.1], [0.13, -0.05], [0.11, 0.06], [0.13, 0.2], [0.3, 0.6], [-0.22, 0.6], [-0.1, 0.18]], dx, dy);
  };
  const data = new Float32Array(maskW * maskH);
  for (let j = 0; j < maskH; j++) for (let i = 0; i < maskW; i++) {
    const x = ((i + 0.5) * plan.canvas.w) / maskW - plan.pad.x + plan.src.x, y = ((j + 0.5) * plan.canvas.h) / maskH - plan.pad.y + plan.src.y;
    data[j * maskW + i] = inside(x, y) ? 1 : 0;
  }
  return { mask: { data, w: maskW, h: maskH }, W, H };
}
// 作り物の姿勢の点。 dir: 顔の向き("left" / "right" / "front")
function face(dir) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
  const xs = dir === "front" ? { 0: 0.5, 2: 0.52, 5: 0.48, 9: 0.51, 10: 0.49, 7: 0.57, 8: 0.43 } : { 0: 0.38, 2: 0.41, 5: 0.42, 9: 0.40, 10: 0.41, 7: 0.50, 8: 0.52 };
  for (const [i, x] of Object.entries(xs)) lm[i] = { x: dir === "right" ? 1 - x : x, y: 0.3 };
  return lm;
}
const judge = (p, turn = null, ready = true, lm = face("left")) => judgeFromMask(p.mask, p.W, p.H, { landmarks: lm, ready: true }, turn, ready);
const show = (r) => JSON.stringify({ ok: r.ok, facing: r.facing, c: r.checks.map((c) => c.id + ":" + c.ok + " " + c.value) });

for (const [W, H] of [[1280, 720], [720, 1280], [640, 480]]) {
  for (const dir of ["left", "right"]) {
    const r = judge(person("side", { W, H, dir }), null, true, face(dir));
    check(`P1 ${W}×${H} ${dir}: 横向きの形は、4つとも合格で、向きが ${dir}`, r.ok && r.facing === dir && r.message === "横顔になっています", show(r));
  }
  const f = judge(person("front", { W, H }), null, true, face("front"));
  check(`P2 ${W}×${H}: 正面の形と点(耳が鼻の両側、肩が広い)は、不合格。向きと体の項目が NG`, !f.ok && !f.checks[2].ok && !f.checks[3].ok && f.facing === null, show(f));
}
{
  const r = judge(person("side"), null, true, null);
  check("P3 姿勢の点が無い時は、向きの項目が NG(向きは分からない)。輪郭の鼻では決めない", !r.ok && !r.checks[2].ok && r.facing === null && /鼻と耳/.test(r.message) && /点なし/.test(r.checks[2].value), show(r));
  const o = judge(person("side", { dir: "left" }), null, true, face("right"));
  check("P3b 輪郭の鼻が左でも、点が右向きなら、右向き(向きは点だけで決める)", o.ok && o.facing === "right", show(o));
  const w = judgeFromMask(person("side").mask, 1280, 720, { landmarks: null, ready: false }, null);
  check("P3c 姿勢の部品の準備中は、合格にしない", !w.ok && /姿勢の部品を準備しています/.test(w.message), show(w));
  const L = poseFacing(face("left"), 1000, 200), R = poseFacing(face("right"), 1000, 200), F = poseFacing(face("front"), 1000, 200);
  check("P3d 鼻・目・口の平均 − 耳の平均 ÷ 頭の幅: 左向きはマイナス、右向きはプラス、正面は 0", L.facing === "left" && Math.abs(L.gap + 0.53) < 1e-9 && R.facing === "right" && Math.abs(R.gap - 0.53) < 1e-9 && F.facing === null && Math.abs(F.gap) < 1e-9, JSON.stringify([L, R, F]));
  const out = face("left"); out[0] = { x: -0.1, y: 0.3 };
  check("P3e 差が頭の幅の 0.1 未満、鼻が画面の外、頭の幅が無い時は、分からない", poseFacing(face("left"), 1000, 1200).facing === null && poseFacing(face("left"), 1000, 1000).facing === "left" && poseFacing(out, 1000, 200).facing === null && poseFacing(face("left"), 1000, undefined).facing === null);
  const n = judge(person("none"));
  check("P4 人がいない時は、「頭と肩が映っている」が NG", !n.ok && !n.checks[0].ok && /点線の中/.test(n.message), show(n));
  const front = judge(person("side"), 0.1), turned = judge(person("side"), -0.5), side = judge(person("side"), -0.85);
  check("P5 顔の点が正面や斜め(鼻のずれ 0.7 未満)なら、輪郭が横でも不合格。0.7 以上なら合格", !front.ok && !turned.ok && side.ok && !turned.checks[1].ok && /真横/.test(turned.message), show(turned));
  const loading = judge(person("side"), null, false);
  check("P6 顔の部品の準備中は、合格にしない", !loading.ok && /準備しています/.test(loading.message), show(loading));
  const c = judge(person("side", { clutter: true }));
  check("P7 離れた所に別の物があっても、中央の人だけをたどる", c.ok && c.facing === "left", show(c));
  const lm = []; lm[1] = { x: 0.40 }; lm[234] = { x: 0.40 }; lm[454] = { x: 0.60 };
  const lm0 = []; lm0[1] = { x: 0.5 }; lm0[234] = { x: 0.4 }; lm0[454] = { x: 0.6 };
  check("P8 鼻のずれ: 正面は 0、鼻が画像の左の端なら −1。点が無ければ null", Math.abs(faceTurn(lm0)) < 1e-9 && Math.abs(faceTurn(lm) + 1) < 1e-9 && faceTurn(null) === null && faceTurn([]) === null);
  check("P9 輪郭が短すぎる時は、特徴を出さない", profileFeatures({ rows: [], step: 3 }, 720) === null && judgeProfile(null, null, null).ok === false && PROFILE.faceTurn === 0.7);
  const p = person("side"), s = silhouette((x, y) => { const pl = cropPlan(p.W, p.H); const u = (x - pl.src.x + pl.pad.x) / pl.canvas.w, v = (y - pl.src.y) / pl.canvas.h; return x < pl.src.x || x >= pl.src.x + pl.src.w ? null : p.mask.data[Math.min(143, Math.floor(v * 144)) * 256 + Math.floor(u * 256)]; }, cropPlan(p.W, p.H), p.W, p.H);
  check("P10 輪郭は、頭の上(画面の高さの約 14%)から、下の端まで続く", s.rows.length > 100 && Math.abs(s.rows[0].y - 101) < 12 && s.rows[s.rows.length - 1].y > 700, JSON.stringify([s.rows.length, s.rows[0], s.rows[s.rows.length - 1]]));
}
// ---- 自動撮影の数え方 ----
{
  const ok = { ok: true, facing: "left" }, ng = { ok: false, facing: null };
  const run = (list) => list.reduce((h, [t, j]) => stepHold(h, j, t), null);
  check("A1 OK が 1秒続くと撮る(0.2秒ごとの判定で、5回目まではまだ、6回目で撮る)", AUTO.holdMs === 1000 && !run([[0, ok], [200, ok], [400, ok], [600, ok], [800, ok]]).fire && run([[0, ok], [200, ok], [400, ok], [600, ok], [800, ok], [1000, ok]]).fire);
  check("A2 OK でない判定が、続けて3回までなら、数え直さない(その間は撮らない)。4回続くと数え直し", AUTO.missMax === 3 && run([[0, ok], [400, ok], [600, ng], [800, ok], [1000, ok]]).fire && !run([[0, ok], [200, ok], [400, ng], [600, ng]]).fire && [[400, ng], [600, ng], [800, ng]].every((_, n) => run([[0, ok], [200, ok], ...[[400, ng], [600, ng], [800, ng]].slice(0, n + 1)]) !== null) && run([[0, ok], [200, ok], [400, ng], [600, ng], [800, ng], [1000, ng]]) === null && !run([[0, ok], [200, ok], [400, ng], [600, ng], [800, ng], [1000, ng], [1200, ok], [1400, ok]]).fire && run([[0, ok], [200, ng]]) !== null && run([[0, ok], [200, ng]]).miss === 1);
  check("A4 声は、OK が 1秒続いたら「撮影準備ができました」と言う(その前は言わない)", !readyCall(0) && !readyCall(999) && readyCall(1000) && readyCall(2500));
  const seq = (to) => Array.from({ length: to / 200 + 1 }, (_, i) => [i * 200, ok]);
  const runT = (list) => list.reduce((h, [t, j]) => stepHold(h, j, t, { ...AUTO, holdMs: autoTotalMs() }), null);
  check("A5 撮るのは、準備の声の後(1秒 + 3.5秒 = 4.5秒)。その手前では撮らない", COUNT.readyMs === 3500 && autoTotalMs() === 4500 && [0, 1000, 2000, 3000, 4200, 4400].every((t) => !runT(seq(t)).fire) && runT(seq(4600)).fire);
  const slow = (ms, to) => Array.from({ length: Math.floor(to / ms) + 1 }, (_, i) => [i * ms, ok]);
  const gap = [...seq(1800), [2000, ng], [2200, ng], ...seq(4600).filter(([t]) => t >= 2400)], r6 = runT(gap);
  check("A6 声の途中の短い途切れ(0.4秒)では、数え直さず、同じ時刻(最初の OK から 4.5秒)に撮る", r6.fire && r6.since === 0 && !runT(gap.filter(([t]) => t <= 4400)).fire);
  check("A7 判定が遅い端末(0.7秒ごと)でも、OK が続けば、同じように撮れる(途切れなしなら、間の長さで数え直さない)", runT(slow(700, 4200)).fire === false && runT(slow(700, 4900)).fire && runT(slow(700, 4900)).since === 0 && runT(slow(1200, 4800)).since === 0 && runT(slow(1200, 4800)).fire);
  check("A8 判定の間が 2.5秒より空いたら(画面が隠れた等)、数え直す。1回の途切れのあとが遅い端末でも、3回までなら続く", runT([[0, ok], [3000, ok]]).since === 3000 && runT([[0, ok], [3000, ng]]) === null && runT([[0, ok], [700, ng], [1400, ok]]).since === 0);
  check("A3 向きが変わると、数え直し", !run([[0, ok], [800, { ok: true, facing: "right" }], [1200, { ok: true, facing: "right" }]]).fire && stepHold(null, null, 0) === null);
}
console.log(failures.length ? "\n失敗: " + failures.length : "\nすべて OK");
process.exit(failures.length ? 1 : 0);
