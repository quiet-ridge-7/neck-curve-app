// profile.mjs — 横顔の判定。画面は使わない(試験できる)。
//   使う手がかりは2つ: (1) 人の切り分けから作る輪郭の形  (2) 顔の点(正面や斜めの顔が見つかれば、まだ横ではない)
//   座標は写真の画素(左右反転していない向き)。facing: "left" = 鼻が画像の左。
import { maskReader, cropPlan } from "./neck.mjs";

// ★ すべて仮の値。実際の人で、画面の数字を見て、調整する
export const PROFILE = {
  faceTurn: 0.7,      // 顔の点が見つかる時: 鼻のずれ(顔の半分の幅を 1)がこれ以上なら、横向きとみなす(正面は 0)
  bump: 0.035,        // 鼻の出っ張りの強さ(頭の幅を 1)の下限
  bumpRatio: 1.6,     // 出っ張りの強い側が、反対側の何倍以上か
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

const median3 = (v, i) => { const a = v[Math.max(0, i - 1)], b = v[i], c = v[Math.min(v.length - 1, i + 1)]; return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)); };

// 輪郭から、頭の大きさ、肩の幅の割合、左右の出っ張り(鼻など)の強さ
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
  // 出っ張り: その高さの端が、少し上と少し下の端を結んだ所より、どれだけ外へ出ているか(丸い後ろ頭は小さく、鼻は大きい)
  const bumpOf = (out) => {
    const v = out.map((_, i) => median3(out, i)), k = Math.max(2, Math.round((0.12 * headH) / step));
    let best = 0;
    for (const i of within(top + 0.3 * headH, top + 0.9 * headH)) {
      if (i - k < 0 || i + k >= v.length) continue;
      best = Math.max(best, v[i] - (v[i - k] + v[i + k]) / 2);
    }
    return best / headW;
  };
  return { top, headW, headH, neckY: rows[iNeck].y, headWk: headW / U, headHk: headH / U, shoulderRatio, bumpLeft: bumpOf(rows.map((q) => -q.l)), bumpRight: bumpOf(rows.map((q) => q.r)) };
}

// 顔の点から、鼻のずれ(−1〜1 くらい。マイナス = 鼻が画像の左)。顔が無ければ null
export function faceTurn(lm) {
  if (!lm?.[1] || !lm[234] || !lm[454]) return null;
  const half = Math.abs(lm[454].x - lm[234].x) / 2;
  return half > 1e-4 ? (lm[1].x - (lm[234].x + lm[454].x) / 2) / half : null;
}

// 判定。 turn: faceTurn の値(顔が見つからなければ null)。 faceReady: 顔の部品の準備ができているか
export function judgeProfile(f, turn, faceReady = true, opt = PROFILE) {
  const person = !!f && f.headWk >= opt.minHeadW && f.headHk >= opt.minHeadH;
  const big = f ? Math.max(f.bumpLeft, f.bumpRight) : 0, small = f ? Math.min(f.bumpLeft, f.bumpRight) : 0;
  const nose = person && big >= opt.bump && big >= opt.bumpRatio * small;
  const facing = nose ? (f.bumpLeft > f.bumpRight ? "left" : "right") : null;
  const face = faceReady && (turn === null || Math.abs(turn) >= opt.faceTurn);
  const body = person && f.shoulderRatio <= opt.shoulder;
  const checks = [
    { id: "person", label: "頭と肩が映っている", ok: person, value: f ? "頭の幅 " + f.headWk.toFixed(2) + " / 高さ " + f.headHk.toFixed(2) : "—", advice: "頭と肩が、点線の中に映るようにしてください" },
    { id: "face", label: "顔が正面を向いていない", ok: face, value: !faceReady ? "顔の部品を準備中" : turn === null ? "顔の点なし" : "鼻のずれ " + Math.abs(turn).toFixed(2) + "(" + opt.faceTurn + " 以上)", advice: faceReady ? "顔が、まだ正面か斜めです。もっと真横を向いてください" : "顔の部品を準備しています" },
    { id: "nose", label: "横顔の形(鼻が片側に出ている)", ok: nose, value: person ? "出っ張り 左 " + f.bumpLeft.toFixed(3) + " / 右 " + f.bumpRight.toFixed(3) : "—", advice: "鼻の形が分かるように、真横を向いてください。背景は無地にしてください" },
    { id: "body", label: "体も横向き(肩の幅がせまい)", ok: body, value: person ? "肩 ÷ 頭 " + f.shoulderRatio.toFixed(2) + "(" + opt.shoulder + " 以下)" : "—", advice: "肩も、いっしょに横へ向けてください" },
  ];
  const ng = checks.find((c) => !c.ok);
  return { ok: !ng, facing, checks, message: ng ? ng.advice : "横顔になっています" };
}

// 写真と切り分けの結果から、まとめて判定する
export function judgeFromMask(mask, W, H, turn, faceReady = true) {
  const plan = cropPlan(W, H);
  const f = mask ? profileFeatures(silhouette(maskReader(mask, plan, W, H, "left"), plan, W, H), Math.min(W, H)) : null;
  return { ...judgeProfile(f, turn, faceReady), features: f };
}

// ---- 自動撮影: 横顔の判定の OK が、途切れずに続いたら撮る ----
export const AUTO = { holdMs: 1000 };

// 判定のたびに呼ぶ。hold: 前の結果(なければ null)。OK でない判定や、向きが変わった時は、数え直し。
//   戻り値: null、または { since, facing, held(続いた ms), fire(撮る) }
export function stepHold(hold, judgement, now, opt = AUTO) {
  if (!judgement?.ok) return null;
  const since = hold && hold.facing === judgement.facing ? hold.since : now;
  return { since, facing: judgement.facing, held: now - since, fire: now - since >= opt.holdMs };
}
