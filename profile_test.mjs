// profile_test.mjs — 横顔の判定の試験(作り物の形。本物の顔は使わない)。  実行: node profile_test.mjs
import { PROFILE, silhouette, profileFeatures, faceTurn, judgeProfile, judgeFromMask, AUTO, stepHold } from "./profile.mjs";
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
const judge = (p, turn = null, ready = true) => judgeFromMask(p.mask, p.W, p.H, turn, ready);
const show = (r) => JSON.stringify({ ok: r.ok, facing: r.facing, c: r.checks.map((c) => c.id + ":" + c.ok + " " + c.value) });

for (const [W, H] of [[1280, 720], [720, 1280], [640, 480]]) {
  for (const dir of ["left", "right"]) {
    const r = judge(person("side", { W, H, dir }));
    check(`P1 ${W}×${H} ${dir}: 横向きの形は、4つとも合格で、向きが ${dir}`, r.ok && r.facing === dir && r.message === "横顔になっています", show(r));
  }
  const f = judge(person("front", { W, H }));
  check(`P2 ${W}×${H}: 正面の形(左右対称、肩が広い)は、不合格。鼻と体の項目が NG`, !f.ok && !f.checks[2].ok && !f.checks[3].ok && f.facing === null, show(f));
}
{
  const r = judge(person("round"));
  check("P3 鼻の出っ張りが無い形は、「横顔の形」が NG(向きは分からない)", !r.ok && !r.checks[2].ok && r.facing === null && /鼻の形/.test(r.message), show(r));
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
  check("P9 輪郭が短すぎる時は、特徴を出さない", profileFeatures({ rows: [], step: 3 }, 720) === null && judgeProfile(null, null).ok === false && PROFILE.faceTurn === 0.7);
  const p = person("side"), s = silhouette((x, y) => { const pl = cropPlan(p.W, p.H); const u = (x - pl.src.x + pl.pad.x) / pl.canvas.w, v = (y - pl.src.y) / pl.canvas.h; return x < pl.src.x || x >= pl.src.x + pl.src.w ? null : p.mask.data[Math.min(143, Math.floor(v * 144)) * 256 + Math.floor(u * 256)]; }, cropPlan(p.W, p.H), p.W, p.H);
  check("P10 輪郭は、頭の上(画面の高さの約 14%)から、下の端まで続く", s.rows.length > 100 && Math.abs(s.rows[0].y - 101) < 12 && s.rows[s.rows.length - 1].y > 700, JSON.stringify([s.rows.length, s.rows[0], s.rows[s.rows.length - 1]]));
}
// ---- 自動撮影の数え方 ----
{
  const ok = { ok: true, facing: "left" }, ng = { ok: false, facing: null };
  const run = (list) => list.reduce((h, [t, j]) => stepHold(h, j, t), null);
  check("A1 OK が 1秒続くと撮る(0.2秒ごとの判定で、5回目まではまだ、6回目で撮る)", AUTO.holdMs === 1000 && !run([[0, ok], [200, ok], [400, ok], [600, ok], [800, ok]]).fire && run([[0, ok], [200, ok], [400, ok], [600, ok], [800, ok], [1000, ok]]).fire);
  check("A2 途中で1回でも OK でないと、数え直し", !run([[0, ok], [400, ok], [600, ng], [800, ok], [1600, ok]]).fire && run([[0, ok], [600, ng], [800, ok], [1800, ok]]).fire && run([[0, ok], [200, ng]]) === null);
  check("A3 向きが変わると、数え直し", !run([[0, ok], [800, { ok: true, facing: "right" }], [1200, { ok: true, facing: "right" }]]).fire && stepHold(null, null, 0) === null);
}
console.log(failures.length ? "\n失敗: " + failures.length : "\nすべて OK");
process.exit(failures.length ? 1 : 0);
