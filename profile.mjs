// profile.mjs — 横顔の判定。画面は使わない(試験できる)。
//   使う手がかり: (1) 人の切り分けから作る輪郭(頭と肩の大きさ)  (2) 顔の点(正面や斜めの顔が見つかれば、まだ横ではない)
//   顔の向き(左右)は、姿勢の部品の点だけで決める: 鼻・目・口が、耳より どちら側にあるか
//   座標は写真の画素(左右反転していない向き)。facing: "left" = 鼻が画像の左。
import { maskReader, cropPlan } from "./neck.mjs";

// ★ すべて仮の値。実際の人で、画面の数字を見て、調整する
export const PROFILE = {
  faceTurn: 0.7,      // 顔の点が見つかる時: 鼻のずれ(顔の半分の幅を 1)がこれ以上なら、横向きとみなす(正面は 0)
  sideGap: 0.1,       // 鼻・目・口の平均と、耳の平均の、横の差(頭の幅を 1)の下限
  shoulder: 2.1,      // 肩のあたりの幅 ÷ 頭の幅 の上限(正面だと大きい)
  minHeadW: 0.15,     // 頭の幅(写真の短い辺を 1)の下限
  minHeadH: 0.22,     // 頭の高さ(上から首のくびれまで)の下限
};

// 輪郭: 頭の上から下へ、高さごとに、人の左の端 l と右の端 r。中央のあたりの1人だけを、上から順にたどる
export function silhouette(read, plan, W, H) {
  const U = Math.min(W, H), step = Math.max(2, Math.round(U / 240)), s = plan.src;
  const person = (x, y) => { const p = read(x, y); return p !== null && p >= 0.5; };
  const x0 = Math.max(s.x, Math.round(W / 2 - 0.3 * U)), x1 = Math.min(s.x + s.w - 1, Math.round(W / 2 + 0.3 * U));
  const rows = [];
  let seed = null;
  for (let y = s.y; y < s.y + s.h; y += step) {
    let x = null;
    if (seed === null) {   // 頭の上を探す: 中央の範囲で、いちばん幅の広い人の部分
      let best = 0, from = null;
      for (let i = x0; i <= x1 + 1; i++) {
        if (i <= x1 && person(i, y)) { if (from === null) from = i; }
        else if (from !== null) { if (i - from > best) { best = i - from; x = Math.round((from + i - 1) / 2); } from = null; }
      }
      if (x === null) continue;
    } else {
      for (let d = 0; d <= 0.06 * U && x === null; d++) x = person(seed - d, y) ? seed - d : person(seed + d, y) ? seed + d : null;
      if (x === null) break;
    }
    let l = x, r = x;
    while (l - 1 >= s.x && person(l - 1, y)) l--;
    while (r + 1 < s.x + s.w && person(r + 1, y)) r++;
    rows.push({ y, l, r });
    seed = Math.round((l + r) / 2);
  }
  return { rows, step };
}

// 輪郭から、頭の大きさと、肩の幅の割合
export function profileFeatures({ rows, step }, U) {
  if (rows.length < 10) return null;
  const top = rows[0].y, width = rows.map((q) => q.r - q.l);
  const within = (a, b) => rows.map((_, i) => i).filter((i) => rows[i].y >= a && rows[i].y <= b);
  const head = within(top, top + 0.35 * U);
  const iMax = head.reduce((m, i) => (width[i] > width[m] ? i : m), head[0]);
  const below = within(rows[iMax].y + 0.03 * U, rows[iMax].y + 0.38 * U);
  if (!below.length) return null;
  const iNeck = below.reduce((m, i) => (width[i] < width[m] ? i : m), below[0]);
  const headW = width[iMax], headH = rows[iNeck].y - top;
  const sh = within(rows[iNeck].y, rows[iNeck].y + 0.3 * U);
  const shoulderRatio = Math.max(...sh.map((i) => width[i])) / headW;
  return { top, headW, headH, neckY: rows[iNeck].y, headWk: headW / U, headHk: headH / U, shoulderRatio };
}

// 顔の向き。 landmarks: 姿勢の部品の点(x は 0〜1)。 headW: 輪郭の頭の幅(画素)
//   鼻(0)・目(2,5)・口(9,10)の平均が、耳(7,8)の平均より左なら "left"、右なら "right"。差が小さければ null
const FRONT_IDS = [0, 2, 5, 9, 10], EAR_IDS = [7, 8];
export function poseFacing(landmarks, W, headW, opt = PROFILE) {
  const none = { facing: null, gap: null };
  if (!(headW > 0) || [...FRONT_IDS, ...EAR_IDS].some((i) => !landmarks?.[i])) return none;
  if ([0, ...EAR_IDS].some((i) => landmarks[i].x < 0 || landmarks[i].x > 1)) return none;   // 鼻か耳が画面の外
  const mean = (ids) => ids.reduce((a, i) => a + landmarks[i].x, 0) / ids.length;
  const gap = ((mean(FRONT_IDS) - mean(EAR_IDS)) * W) / headW;
  return { facing: Math.abs(gap) >= opt.sideGap ? (gap < 0 ? "left" : "right") : null, gap };
}

// 顔の点から、鼻のずれ(−1〜1 くらい。マイナス = 鼻が画像の左)。顔が無ければ null
export function faceTurn(lm) {
  if (!lm?.[1] || !lm[234] || !lm[454]) return null;
  const half = Math.abs(lm[454].x - lm[234].x) / 2;
  return half > 1e-4 ? (lm[1].x - (lm[234].x + lm[454].x) / 2) / half : null;
}

// 判定。 side: poseFacing の結果に ready(姿勢の部品の準備)を足した物
// turn: faceTurn の値(顔が見つからなければ null)。 faceReady: 顔の部品の準備ができているか
export function judgeProfile(f, side, turn, faceReady = true, opt = PROFILE) {
  const person = !!f && f.headWk >= opt.minHeadW && f.headHk >= opt.minHeadH;
  const facing = person && side?.facing ? side.facing : null;
  const gap = side?.gap ?? null;
  const face = faceReady && (turn === null || Math.abs(turn) >= opt.faceTurn);
  const body = person && f.shoulderRatio <= opt.shoulder;
  const checks = [
    { id: "person", label: "頭と肩が映っている", ok: person, value: f ? "頭の幅 " + f.headWk.toFixed(2) + " / 高さ " + f.headHk.toFixed(2) : "—", advice: "頭と肩が、点線の中に映るようにしてください" },
    { id: "face", label: "顔が正面を向いていない", ok: face, value: !faceReady ? "顔の部品を準備中" : turn === null ? "顔の点なし" : "鼻のずれ " + Math.abs(turn).toFixed(2) + "(" + opt.faceTurn + " 以上)", advice: faceReady ? "顔が、まだ正面か斜めです。もっと真横を向いてください" : "顔の部品を準備しています" },
    { id: "side", label: "顔の向きが分かる(鼻・目・口が、耳より片側)", ok: !!facing,
      value: !side?.ready ? "姿勢の部品を準備中" : gap === null ? "鼻や耳の点なし" : "差 " + Math.abs(gap).toFixed(2) + "(" + opt.sideGap + " 以上)",
      advice: !side?.ready ? "姿勢の部品を準備しています" : "鼻と耳が映るように、真横を向いてください" },
    { id: "body", label: "体も横向き(肩の幅がせまい)", ok: body, value: person ? "肩 ÷ 頭 " + f.shoulderRatio.toFixed(2) + "(" + opt.shoulder + " 以下)" : "—", advice: "肩も、いっしょに横へ向けてください" },
  ];
  const ng = checks.find((c) => !c.ok);
  return { ok: !ng, facing, checks, message: ng ? ng.advice : "横顔になっています" };
}

// 写真と切り分けの結果から、まとめて判定する
//   pose: { landmarks, ready }
export function judgeFromMask(mask, W, H, pose, turn, faceReady = true) {
  const plan = cropPlan(W, H);
  const f = mask ? profileFeatures(silhouette(maskReader(mask, plan, W, H, "left"), plan, W, H), Math.min(W, H)) : null;
  const side = { ...poseFacing(pose?.landmarks, W, f?.headW), ready: !!pose?.ready };
  return { ...judgeProfile(f, side, turn, faceReady), gap: side.gap, features: f };
}

// ---- 自動撮影: 横顔の判定の OK が、途切れずに続いたら撮る ----
export const AUTO = { holdMs: 1000, missMax: 3, stallMs: 2500 };   // missMax: 続けて OK でなくても、数え直さない判定の回数(0.2秒ごとなら約0.6秒)。stallMs: 判定の間がこれより空いたら(画面が隠れた等)、数え直す
// 自動撮影の流れ: OK が holdMs 続く → 声で「撮影準備ができました。撮影します。」(readyMs の間) → 撮る(シャッター音)
export const COUNT = { readyMs: 3500 };   // 録音の「撮影準備ができました。撮影します。」は約 3.2秒
export const autoTotalMs = () => AUTO.holdMs + COUNT.readyMs;
// 「撮影準備ができました」と言う時か(OK が holdMs 続いた時)
export const readyCall = (heldMs) => heldMs >= AUTO.holdMs;

// 判定のたびに呼ぶ。hold: 前の結果(なければ null)。
//   OK でない判定が、続けて missMax 回までなら、数え直さない(一瞬の途切れで、声が止まらないように。その間は撮らない)。
//   それより多く途切れた時、向きが変わった時、判定の間が stallMs より空いた時は、数え直し。
//   (時間でなく回数で数えるのは、判定が遅い端末で、1回の途切れが長い時間になって、いつまでも撮れなくならないようにするため)
//   戻り値: null、または { since(数え始め), last(前の判定の時刻), miss(続けて OK でない回数), facing, held(続いた ms), fire(撮る), gap(途切れ中) }
export function stepHold(hold, judgement, now, opt = AUTO) {
  const missMax = opt.missMax ?? AUTO.missMax, stall = opt.stallMs ?? AUTO.stallMs;
  const live = !!hold && now - hold.last <= stall;
  if (!judgement?.ok) return live && hold.miss < missMax ? { ...hold, last: now, miss: hold.miss + 1, held: now - hold.since, fire: false, gap: true } : null;
  const since = live && hold.facing === judgement.facing ? hold.since : now;
  return { since, last: now, miss: 0, facing: judgement.facing, held: now - since, fire: now - since >= opt.holdMs, gap: false };
}
