// pose_test.mjs — pose.mjs の試験。 node pose_test.mjs
import { POSE_NAMES, POSE_MAIN, posePoints, poseSummary } from "./pose.mjs";
const failures = [];
const check = (name, ok, info = "") => { console.log((ok ? "OK " : "NG ") + name + (ok ? "" : "  <- " + info)); if (!ok) failures.push(name); };
const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 1.4, visibility: 0.1 }));
lm[0] = { x: 0.4, y: 0.3, visibility: 0.99 }; lm[7] = { x: 0.5, y: 0.3, visibility: 0.9 }; lm[8] = { x: 0.52, y: 0.3, visibility: 0.2 }; lm[13] = { x: 0.6, y: 0.8, visibility: 0.8 }; lm[14] = { x: 0.6, y: 0.8, visibility: 0.1 };
const p = posePoints(lm, 1000, 500), s = poseSummary(p);
check("P1 33点。名前は 0=鼻、7=左耳、8=右耳、11=左肩、12=右肩。位置は画素にする", p.length === 33 && POSE_NAMES.length === 33 && [0, 7, 8, 11, 12].map((i) => p[i].name).join() === "鼻,左耳,右耳,左肩,右肩" && p[0].x === 400 && p[0].y === 150);
check("P2 顔と肩は、画面内なら見え具合が低くても描く(塗らない)。ほかは、見えている時だけ。画面の外は描かない", p[8].shown && !p[8].sure && p[13].shown && !p[14].shown && !p[11].shown, JSON.stringify([p[8].shown, p[13].shown, p[14].shown, p[11].shown]));
check("P3 一覧は、顔と肩の9点と、ほかの点の数。画面の外は、そう書く", s.rows.length === POSE_MAIN.length + 1 && s.rows[0].text === "鼻 — 見え具合 99 %" && s.rows[0].ok && s.rows.some((r) => r.text === "左肩 — 画面の外") && s.rows.at(-1).text.endsWith(": 1 個"), JSON.stringify(s.rows));
check("P4 体が見つからない時", posePoints(null, 10, 10).length === 0 && /見つかりません/.test(poseSummary([]).head));
console.log(failures.length ? "\n失敗: " + failures.length : "\nすべて OK");
process.exit(failures.length ? 1 : 0);
