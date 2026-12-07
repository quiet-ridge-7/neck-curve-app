// app_smoke_test.mjs — 画面の試験(ヘッドレス Edge)。本物の映像・写真は使わない。
//   偽のカメラ = 絵で描いた横向きの人(?gum=neck)。 偽の切り分け = 暗い所を人とする(?seg=fake)
//   実行: node app_smoke_test.mjs     ポート: 8794(静的サーバ)、9349(Edge の遠隔操作)
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HTTP_PORT = 8794, CDP_PORT = 9349;
const BASE = "http://127.0.0.1:" + HTTP_PORT + "/";
const EDGE = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".task": "application/octet-stream" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (name, cond, detail = "") => { console.log((cond ? "OK " : "NG ") + name + (cond ? "" : "  <- " + detail)); if (!cond) failures.push(name); };

const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.join(ROOT, name === "/" ? "index.html" : name);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
  res.end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(HTTP_PORT, "127.0.0.1", r));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "neck_smoke_"));
const edge = spawn(EDGE, ["--headless=new", "--disable-gpu", "--no-first-run", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required",
  "--remote-debugging-port=" + CDP_PORT, "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
async function cleanup() {
  try { execSync("taskkill /PID " + edge.pid + " /T /F", { stdio: "ignore" }); } catch {}
  server.closeAllConnections?.(); server.close();
  await sleep(500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}

try {
  let targets = null;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch("http://127.0.0.1:" + CDP_PORT + "/json")).json(); } catch { await sleep(250); } }
  if (!targets) throw new Error("Edge に、つながりません");
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const pending = new Map(); const pageErrors = []; const hosts = new Set();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    if (d.method === "Network.requestWillBeSent") { try { const u = new URL(d.params.request.url); if (u.protocol === "http:" || u.protocol === "https:") hosts.add(u.host); } catch {} }
    if (d.method === "Runtime.exceptionThrown") pageErrors.push((d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).split("\n")[0]);
    // MediaPipe の情報・警告の記録(INFO: や I・W で始まる行)は、エラーではない
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error" && !(d.params.args[0] && /^(INFO:|[IW]\d{4} \d\d:\d\d:)/.test(String(d.params.args[0].value ?? "")))) pageErrors.push("console.error: " + d.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200));
    if (d.method === "Log.entryAdded" && d.params.entry.level === "error") pageErrors.push("log: " + d.params.entry.text.slice(0, 200));
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => { const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error("評価エラー: " + expression + " → " + JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text)); return r.result.result.value; };
  const waitFor = async (expression, what, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await ev(expression)) return true; } catch {} await sleep(100); } throw new Error("時間切れ: " + what); };
  await send("Runtime.enable"); await send("Page.enable"); await send("Network.enable"); await send("Log.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
  // 絵で描いた横向きの人: 画像の左向き(鼻が左)。首の後ろの線は、くぼみ 0.03U の弓なり
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__gum = [];
    if (location.search.includes("gum=neck")) navigator.mediaDevices.getUserMedia = (c) => {
      window.__gum.push(c.video.facingMode);
      const portrait = location.search.includes("portrait=1"), W = portrait ? 720 : 1280, H = portrait ? 1280 : 720, U = Math.min(W, H);
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const g = cv.getContext("2d");
      const y0 = Math.round(H / 2 - 0.05 * U), y1 = Math.round(H / 2 + 0.22 * U);
      const back = (y) => W / 2 + 0.14 * U - 0.03 * U * Math.sin(Math.PI * Math.max(0, Math.min(1, (y - y0) / (y1 - y0))));
      const draw = () => {
        g.fillStyle = "rgb(205,205,200)"; g.fillRect(0, 0, W, H);
        if (location.search.includes("empty=1")) return;
        g.fillStyle = "rgb(45,40,38)";
        g.beginPath(); g.ellipse(W / 2 - 0.03 * U, H / 2 - 0.17 * U, 0.15 * U, 0.19 * U, 0, 0, 2 * Math.PI); g.fill();
        g.beginPath(); g.moveTo(W / 2 - 0.1 * U, H / 2 - 0.1 * U); g.lineTo(back(y0), y0); for (let y = y0; y <= y1; y++) g.lineTo(back(y), y); g.lineTo(W / 2 + 0.3 * U, H); g.lineTo(W / 2 - 0.22 * U, H); g.lineTo(W / 2 - 0.1 * U, H / 2 + 0.2 * U); g.closePath(); g.fill();
      };
      draw(); setInterval(draw, 33);
      return Promise.resolve(cv.captureStream(30));
    };
    if (location.search.includes("seg=fake")) window.__SEG_FAKE__ = (canvas) => {
      const w = 256, h = 144, t = document.createElement("canvas"); t.width = w; t.height = h; const g = t.getContext("2d"); g.drawImage(canvas, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data, data = new Float32Array(w * h); for (let i = 0; i < data.length; i++) data[i] = d[i * 4] < 120 ? 1 : 0; return { data, w, h };
    };
    if (location.search.includes("gum=deny")) navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("deny"), { name: "NotAllowedError" }));
    window.__saved = []; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__saved.push(this.download); return; } return click.call(this); };
  ` });
  const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).textContent`);
  const st = () => ev("window.__neck()");
  const click = (id) => ev(`document.getElementById("${id}").click(); true`);
  const set = (id, v) => ev(`document.getElementById("${id}").value = "${v}"; true`);
  const hidden = (id) => ev(`document.getElementById("${id}").hidden`);
  const load = async (query = "") => { await send("Page.navigate", { url: BASE + query }); await sleep(200); await waitFor(`document.readyState === "complete" && !!window.__neck`, "読み込み").catch((e) => { throw new Error(e.message + (pageErrors.length ? " | 画面のエラー: " + pageErrors.join(" | ") : "")); }); };
  const ready = () => waitFor(`window.__neck().ready && document.getElementById("video").videoWidth > 0 && !document.getElementById("shoot").disabled`, "準備", 60000);
  const shoot = async (timer = "0") => { await set("timer", timer); await click("shoot"); await waitFor(`window.__neck().phase === "result"`, "結果", 40000); };
  const pixels = (want) => ev(`(() => { const c = document.getElementById("overlay"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - ${want[0]}) < 30 && Math.abs(d[i + 1] - ${want[1]}) < 30 && Math.abs(d[i + 2] - ${want[2]}) < 30) n++; return n; })()`);

  // ---- A. 本物の切り分けの部品 ----
  await load("?gum=neck");
  await ready();
  check("A1 本物の切り分けの部品(MediaPipe)が読み込めて、カメラが映る", /カメラが映っています\(1280 × 720\) \/ 切り分けの部品の準備ができました/.test(await text("#status")), await text("#status"));
  check("A2 「医療の判定ではありません」「首の骨の並びは分かりません」「写真は送信しません」が書かれている。版が出ている", /医療の判定ではありません/.test(await text("header")) && /首の骨の並びは分かりません/.test(await text("header")) && /写真は送信しません/.test(await text("header")) && /^版: N1-/.test(await text("#version")));
  await sleep(500);
  check("A3 映像の上に、横向きの人の形のガイド(点線)が出る", (await pixels([255, 255, 255])) === 0 ? (await ev(`(() => { const c = document.getElementById("overlay"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++; return n; })()`)) > 1500 : true);
  const lay = await ev(`(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(), v = r("view"), o = r("overlay"); return { same: [v.left, v.top, v.width, v.height].map(Math.round).join() === [o.left, o.top, o.width, o.height].map(Math.round).join(), w: v.width, h: v.height, vbox: r("video").width, mirror: document.getElementById("view").classList.contains("mirror") && document.getElementById("overlay").classList.contains("mirror") }; })()`);
  check("A4 映像は板に描き、ガイドの絵と同じ位置・大きさ。<video> は見えない小さな箱。前面カメラは鏡の向き", lay.same && lay.w > 400 && Math.abs(lay.w / lay.h - 16 / 9) < 0.02 && lay.vbox <= 2 && lay.mirror, JSON.stringify(lay));
  await set("facing", "right");
  await shoot("0");
  const real = (await st()).result;
  check("A5 本物の部品で撮影しても、エラーなく、結果の画面になる(絵の人なので、取れるかどうかは問わない)", (await st()).phase === "result" && !(await hidden("result")) && pageErrors.length === 0, pageErrors.join(" | "));
  console.log("   (参考: 絵の人を、本物の部品で測った結果: ok=" + real.ok + " 線が取れた割合=" + Math.round(real.found * 100) + "%" + (real.metrics ? " くぼみ=" + real.metrics.depthPct.toFixed(1) + "%" : "") + ")");

  // ---- B. 偽の切り分けで、流れと数字 ----
  await load("?gum=neck&seg=fake");
  await ready();
  check("B1 はじめは、顔の向き「左向き」、タイマー 5 秒。結果の欄と「撮り直す」は出ていない", (await ev(`document.getElementById("facing").value + document.getElementById("timer").value`)) === "left5" && (await hidden("result")) && (await hidden("again")) && (await hidden("cancel")));
  check("B2 前面カメラ(鏡)では、画面の向きと写真の向きが逆になる", (await st()).imageFacing === "right");
  await set("facing", "right");
  check("B3 画面で「右向き」を選ぶと、写真の中では左向き", (await st()).imageFacing === "left");
  await set("timer", "3");
  await click("shoot");
  await sleep(300);
  const cnt = { phase: (await st()).phase, num: await text("#count"), guide: await text("#guide"), cancel: await hidden("cancel"), dis: await ev(`["facing","timer","flip"].every((i) => document.getElementById(i).disabled)`) };
  check("B4 タイマー中は、大きな数字と案内が出て、「中止」が出る。設定は変えられない", cnt.phase === "count" && cnt.num === "3" && /あと 3 秒/.test(cnt.guide) && !cnt.cancel && cnt.dis, JSON.stringify(cnt));
  await click("cancel");
  await sleep(300);
  check("B5 「中止」で、撮らずに、映像に戻る", (await st()).phase === "live" && (await st()).result === null && (await hidden("count")));
  const t0 = Date.now();
  await shoot("3");
  const took = Date.now() - t0;
  const r = (await st()).result;
  check("B6 タイマー 3 秒の後に撮れて、首の後ろの線が取れる。くぼみは、絵のとおり(11.1% ± 2)、傾きは 0 ± 2 度", took >= 2900 && r.ok && Math.abs(r.metrics.depthPct - 11.1) < 2 && Math.abs(r.metrics.tiltDeg) < 2, took + " " + JSON.stringify(r.metrics && [r.metrics.depthPct, r.metrics.tiltDeg, r.found]));
  const shown = { depth: await text("#nDepth"), at: await text("#nAt"), tilt: await text("#nTilt"), found: await text("#nFound"), verdict: await text("#verdict"), again: await hidden("again"), shootH: await hidden("shoot") };
  check("B7 数字(くぼみ %、高さ、傾き、取れた割合)と文が出て、「撮り直す」に変わる", /^くぼみ \d+\.\d %$/.test(shown.depth) && /^上から \d+ %$/.test(shown.at) && /度$/.test(shown.tilt) && /%$/.test(shown.found) && /線が取れました/.test(shown.verdict) && !shown.again && shown.shootH, JSON.stringify(shown));
  const green = await pixels([61, 220, 132]), yellow = await pixels([255, 213, 79]);
  check("B8 写真の上に、緑の線と、黄色の深さの印が描かれる", green > 200 && yellow > 30, JSON.stringify([green, yellow]));
  const frozen = await ev(`document.getElementById("view").toDataURL().length`); await sleep(400);
  check("B9 結果の画面では、写真は止まっている", (await ev(`document.getElementById("view").toDataURL().length`)) === frozen);
  check("B10 「保存」を押すまで、何も保存しない", (await ev(`window.__saved.length`)) === 0);
  await click("save"); await sleep(800);
  const saved = await ev(`window.__saved`);
  check("B11 「保存」を押すと、日時の名前の PNG が 1つ", saved.length === 1 && /^neck_\d{8}_\d{6}\.png$/.test(saved[0]), JSON.stringify(saved));
  await click("again"); await sleep(400);
  check("B12 「撮り直す」で、映像とガイドに戻る。結果は消える", (await st()).phase === "live" && (await hidden("result")) && (await st()).result === null && !(await hidden("shoot")));

  // 向きを間違えた時、背面カメラ、人がいない、縦長
  await set("facing", "left");
  await shoot("0");
  const wrong = (await st()).result;
  check("B13 顔の向きを逆に選ぶと、線は、首の後ろではなく、前の側(写真の左半分)に引かれる(見て分かる。数字だけでは気づけない)", wrong.points.length > 10 && wrong.points.every((q) => q.x < 640) && r.points.every((q) => q.x > 640), JSON.stringify([wrong.points.slice(0, 3), r.points.slice(0, 3)]));
  await click("again");
  await click("flip");
  await waitFor(`window.__gum.length >= 2 && window.__neck().facingMode === "environment" && !document.getElementById("view").classList.contains("mirror")`, "背面へ切り替え", 10000);
  await ready();
  await set("facing", "left");
  await shoot("0");
  const rear = (await st()).result;
  check("B14 背面カメラ(鏡でない)では、画面の「左向き」がそのまま写真の向き。線が取れて、くぼみ 11.1% ± 2", (await st()).imageFacing === "left" && (await ev(`window.__gum[window.__gum.length - 1]`)) === "environment" && rear.ok && Math.abs(rear.metrics.depthPct - 11.1) < 2, JSON.stringify(rear.metrics && rear.metrics.depthPct));
  await load("?gum=neck&seg=fake&empty=1");
  await ready(); await shoot("0");
  check("B15 人がいない写真では、取れなかった理由の文が出て、数字は「—」。結果の枠は赤", !(await st()).result.ok && /取れませんでした/.test(await text("#verdict")) && (await text("#nDepth")) === "—" && /ng/.test(await ev(`document.getElementById("verdict").className`)), await text("#verdict"));
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await load("?gum=neck&seg=fake&portrait=1");
  await ready(); await set("facing", "right"); await sleep(400);
  const p = await ev(`(() => { const v = document.getElementById("view").getBoundingClientRect(), o = document.getElementById("overlay").getBoundingClientRect(), s = document.getElementById("shoot").getBoundingClientRect(); return { w: Math.round(v.width), h: Math.round(v.height), same: [v.left, v.top, v.width, v.height].map(Math.round).join() === [o.left, o.top, o.width, o.height].map(Math.round).join(), over: document.documentElement.scrollWidth, shootBottom: Math.round(s.bottom), vh: innerHeight }; })()`);
  check("C1 縦持ちのスマホ(390 × 844)に縦長の映像: 高さは画面の 68% 以内で、縦横比 9:16。ガイドの絵と一致。はみ出さない。「撮影する」は、最初の画面の中", p.h <= p.vh * 0.68 + 1 && Math.abs(p.w / p.h - 9 / 16) < 0.02 && p.same && p.over <= 390 && p.shootBottom < p.vh, JSON.stringify(p));
  await shoot("0");
  const pr = (await st()).result;
  check("C2 縦長の写真でも、線が取れて、くぼみ 11.1% ± 2.5", pr.ok && Math.abs(pr.metrics.depthPct - 11.1) < 2.5, JSON.stringify(pr.metrics && [pr.metrics.depthPct, pr.found]));
  await load("?gum=deny&seg=fake");
  await waitFor(`/許可されていません/.test(document.getElementById("status").textContent)`, "許可なしの文");
  check("C3 カメラが許可されない時は、理由が出て、撮影できない", await ev(`document.getElementById("shoot").disabled`));
  check("C4 外部への通信がない", [...hosts].every((h) => h === "127.0.0.1:" + HTTP_PORT), [...hosts].join(" "));
  check("C5 画面のエラーがない", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("試験が、最後まで進む", false, e.message);
} finally {
  await cleanup();
}
console.log(failures.length ? "\n失敗: " + failures.length : "\nすべて OK");
process.exit(failures.length ? 1 : 0);
