// pose.mjs — 姿勢の部品が返す点を、画面に出す形にする。画面は使わない(試験できる)。
//   顔の向きの判定は profile.mjs の poseFacing。C1〜C7 の目安(neck.mjs)は、耳と肩の点を使う。曲がりの測定には使わない。
export const POSE_NAMES = [
  "鼻", "左目(内)", "左目", "左目(外)", "右目(内)", "右目", "右目(外)", "左耳", "右耳", "口の左", "口の右",
  "左肩", "右肩", "左ひじ", "右ひじ", "左手首", "右手首", "左小指", "右小指", "左人差し指", "右人差し指", "左親指", "右親指",
  "左腰", "右腰", "左ひざ", "右ひざ", "左足首", "右足首", "左かかと", "右かかと", "左つま先", "右つま先",
];
export const POSE_MAIN = [0, 2, 5, 7, 8, 9, 10, 11, 12];   // 一覧に出す点(顔と肩)
const LABELED = [0, 7, 8, 11, 12];                         // 画面に名前も書く点
export const POSE_SURE = 0.5;                              // 見え具合がこれ以上なら、塗った点

// 左右は、本人から見た左右。 shown: 画面に描くか(顔と肩は画面内なら描く。ほかは、見えている時だけ)
export function posePoints(landmarks, W, H) {
  if (!landmarks?.length) return [];
  return landmarks.slice(0, POSE_NAMES.length).map((p, i) => {
    const v = p.visibility ?? 0, inside = p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1, sure = v >= POSE_SURE;
    return { i, name: POSE_NAMES[i], x: p.x * W, y: p.y * H, v, inside, sure, shown: inside && (sure || POSE_MAIN.includes(i)), label: LABELED.includes(i) ? POSE_NAMES[i] : "" };
  });
}

export function poseSummary(points) {
  if (!points.length) return { head: "姿勢の点: 体が見つかりません", rows: [] };
  const rows = POSE_MAIN.filter((i) => points[i]).map((i) => {
    const p = points[i];
    return { ok: p.inside && p.sure, text: p.name + " — " + (p.inside ? "見え具合 " + Math.round(p.v * 100) + " %" : "画面の外") };
  });
  rows.push({ ok: false, text: "ほかに見えている点(腕・腰など): " + points.filter((p) => !POSE_MAIN.includes(p.i) && p.shown).length + " 個" });
  return { head: "姿勢の点: 体が見つかりました(左右は、本人の左右)", rows };
}
