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
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".task": "application/octet-stream", ".mp3": "audio/mpeg" };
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
        const P = (dx, dy) => [W / 2 + dx * U, H / 2 + dy * U];
        if (location.search.includes("front=1")) {
          g.beginPath(); g.ellipse(W / 2, H / 2 - 0.17 * U, 0.15 * U, 0.19 * U, 0, 0, 2 * Math.PI); g.fill();
          g.beginPath(); g.moveTo(...P(-0.08, -0.03)); for (const q of [[0.08, -0.03], [0.09, 0.12], [0.45, 0.24], [0.46, 0.6], [-0.46, 0.6], [-0.45, 0.24], [-0.09, 0.12]]) g.lineTo(...P(...q)); g.closePath(); g.fill();
          return;
        }
        const nose = location.search.includes("nose=1");
        g.beginPath(); g.ellipse(W / 2 - (nose ? 0 : 0.03 * U), H / 2 - 0.17 * U, (nose ? 0.17 : 0.15) * U, 0.19 * U, 0, 0, 2 * Math.PI); g.fill();
        if (nose) { g.beginPath(); g.moveTo(...P(-0.165, -0.2)); g.lineTo(...P(-0.225, -0.12)); g.lineTo(...P(-0.15, -0.09)); g.closePath(); g.fill(); }
        g.beginPath(); g.moveTo(W / 2 - 0.1 * U, H / 2 - 0.1 * U); g.lineTo(back(y0), y0); for (let y = y0; y <= y1; y++) g.lineTo(back(y), y); g.lineTo(W / 2 + 0.3 * U, H); g.lineTo(W / 2 - 0.22 * U, H); g.lineTo(W / 2 - 0.1 * U, H / 2 + 0.2 * U); g.closePath(); g.fill();
      };
      draw(); setInterval(draw, 33);
      return Promise.resolve(cv.captureStream(30));
    };
    if (location.search.includes("seg=fake")) window.__SEG_FAKE__ = (canvas) => {
      const w = 256, h = 144, t = document.createElement("canvas"); t.width = w; t.height = h; const g = t.getContext("2d"); g.drawImage(canvas, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data, data = new Float32Array(w * h); for (let i = 0; i < data.length; i++) data[i] = d[i * 4] < 120 ? 1 : 0; return { data, w, h };
    };
    if (location.search.includes("seg=fake")) window.__FACE_FAKE__ = { detectForVideo() {
      const t = window.__turn !== undefined ? window.__turn : new URLSearchParams(location.search).get("face");
      if (t === null) return { faceLandmarks: [] };
      const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.4 })); lm[234] = { x: 0.4, y: 0.4 }; lm[454] = { x: 0.6, y: 0.4 }; lm[1] = { x: 0.5 - 0.1 * Number(t), y: 0.4 };
      return { faceLandmarks: [lm] };
    } };
    if (location.search.includes("seg=fake")) window.__POSE_FAKE__ = () => {
      if (window.__nopose || location.search.includes("nopose=1")) return null;
      const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 1.4, visibility: 0.1 }));
      const set = (i, x, y, v) => { lm[i] = { x, y, visibility: v }; };
      // 耳と肩の高さは、C1(p3)〜C7(p9)が、絵の首の後ろの弓なり(y0〜y1)にちょうど重なる所
      const H = location.search.includes("portrait=1") ? 1280 : 720, U = 720, y0 = Math.round(H / 2 - 0.05 * U), y1 = Math.round(H / 2 + 0.22 * U), d = (y1 - y0) / 6, earY = (y0 - 2 * d) / H, shY = (y0 + 9 * d) / H;
      window.__levels = { earY, shY };
      set(0, 0.38, 0.30, 0.99); set(2, 0.41, 0.26, 0.97); set(5, 0.42, 0.26, 0.4); set(7, 0.50, earY, 0.92); set(8, 0.52, earY + 0.02, 0.2); set(9, 0.40, 0.37, 0.9); set(10, 0.41, 0.37, 0.4); set(11, 0.50, shY, 0.9); set(12, 0.55, shY, 0.3);
      if (location.search.includes("front=1")) { set(0, 0.50, 0.30, 0.99); set(2, 0.52, 0.26, 0.97); set(5, 0.48, 0.26, 0.97); set(9, 0.51, 0.37, 0.9); set(10, 0.49, 0.37, 0.9); set(7, 0.57, 0.29, 0.92); set(8, 0.43, 0.29, 0.92); }
      if (window.__side === "right") for (const q of lm) q.x = 1 - q.x;
      return lm;
    };
    if (location.search.includes("gum=deny")) navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("deny"), { name: "NotAllowedError" }));
    window.__saved = []; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__saved.push(this.download); return; } return click.call(this); };
  ` });
  // 声の読み上げは、言った言葉と時刻を記録する代用品に替える(本物の声は、ここでは聞こえない)
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__said = []; window.__voiceCancels = 0; window.__played = []; window.__paused = [];
    { const play = HTMLMediaElement.prototype.play, pause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.play = function () { if (!/\\.mp3/.test(this.src)) return play.call(this); window.__played.push({ src: this.src.split("/").pop(), muted: this.muted, t: performance.now() }); return window.__playFail ? Promise.reject(new DOMException("blocked", "NotAllowedError")) : play.call(this); };
      HTMLMediaElement.prototype.pause = function () { if (/\\.mp3/.test(this.src)) window.__paused.push({ src: this.src.split("/").pop(), muted: this.muted }); return pause.call(this); }; }
    { const start = AudioBufferSourceNode.prototype.start, stop = AudioBufferSourceNode.prototype.stop;   // 録音の声(0.15秒より長い)だけ記録。シャッターの雑音(0.12秒以下)は除く
      const nameOf = (s) => { const d = s.buffer ? s.buffer.duration : 0; return d > 2 ? "ready.mp3" : d > 0.33 ? "1.mp3" : d > 0.26 ? "3.mp3" : d > 0.15 ? "2.mp3" : null; };
      AudioBufferSourceNode.prototype.start = function (...a) { const n = nameOf(this); if (n) { if (window.__playFail) throw new Error("blocked"); window.__played.push({ src: n, muted: false, t: performance.now() }); } return start.apply(this, a); };
      AudioBufferSourceNode.prototype.stop = function (...a) { const n = nameOf(this); if (n) window.__paused.push({ src: n, muted: false }); return stop.apply(this, a); }; }
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speaking: false, pending: false, getVoices() { return [{ lang: "ja-JP" }, { lang: "en-US" }]; }, speak(u) { window.__said.push({ text: u.text, lang: u.lang, volume: u.volume, t: performance.now() }); if (window.__ttsError) setTimeout(() => u.onerror && u.onerror({ error: window.__ttsError }), 50); else { setTimeout(() => u.onstart && u.onstart({}), 50); setTimeout(() => u.onend && u.onend({}), 1500); } }, cancel() { window.__voiceCancels++; } } });
  ` });
  const said = () => ev(`window.__said.filter((x) => x.text.trim()).map((x) => x.text)`);
  const played = () => ev(`window.__played.filter((x) => !x.muted).map((x) => x.src.replace(".mp3", ""))`);
  const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).textContent`);
  const st = () => ev("window.__neck()");
  const click = (id) => ev(`document.getElementById("${id}").click(); true`);
  const set = (id, v) => ev(`document.getElementById("${id}").value = "${v}"; true`);
  const hidden = (id) => ev(`document.getElementById("${id}").hidden`);
  // 自動撮影は、指定がなければ切って試す(自動撮影の試験は E で、auto= を付けて行う)
  const load = async (query = "") => { if (!query.includes("auto=")) query += (query ? "&" : "?") + "auto=0"; await send("Page.navigate", { url: BASE + query }); await sleep(200); await waitFor(`document.readyState === "complete" && !!window.__neck`, "読み込み").catch((e) => { throw new Error(e.message + (pageErrors.length ? " | 画面のエラー: " + pageErrors.join(" | ") : "")); }); };
  // tap: 画面を1回さわる(これをするまで「撮影する」は押せない)。false なら、さわらずに、映像と部品の準備だけ待つ
  const tap = () => ev(`document.body.dispatchEvent(new MouseEvent("click", { bubbles: true })); true`);
  const ready = async (touch = true) => { if (touch) await tap(); await waitFor(`window.__neck().ready && document.getElementById("video").videoWidth > 0` + (touch ? ` && !document.getElementById("shoot").disabled` : ""), "準備", 60000); };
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

  await load("?gum=neck");
  await ready();
  await waitFor(`window.__neck().poseReady`, "姿勢の部品", 60000);
  await sleep(1500);
  await shoot("0");
  check("A6 本物の姿勢の部品が読み込めて、映像と写真で、エラーなく動く", pageErrors.length === 0 && /^姿勢の点: /.test(await text("#poseHead")), pageErrors.join(" | ") + (await text("#poseHead")));
  console.log("   (参考: 絵の人を、本物の姿勢の部品にかけた結果: " + (await text("#poseHead")) + ")");

  // ---- B. 偽の切り分けで、流れと数字 ----
  await load("?gum=neck&seg=fake");
  await ready();
  check("B1 はじめは、顔の向き「自動」、タイマー 5 秒。結果の欄と「撮り直す」は出ていない", (await ev(`document.getElementById("facing").value + document.getElementById("timer").value`)) === "auto5" && (await hidden("result")) && (await hidden("again")) && (await hidden("cancel")));
  await set("facing", "left");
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
  const blue = await ev(`(() => { const c = document.getElementById("overlay"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && Math.abs(d[i] - 64) < 30 && Math.abs(d[i + 1] - 196) < 30 && d[i + 2] > 225) n++; return n; })()`);
  check("B8b C1〜C7 の目安が、耳と肩の高さを11等分した p3〜p9 の輪郭に付く(水色)。画面に「目安です」の文", r.marks.map((p) => p.label).join() === "C1,C2,C3,C4,C5,C6,C7" && r.marks.every((p, i) => Math.abs(p.y - (324 + (194 * i) / 6)) < 0.5 && p.x > 690 && p.x < 760) && /左耳と左肩の高さから$/.test(await text("#nMarks")) && blue > 200 && /C1〜C7 は目安です/.test(await text("#result")), JSON.stringify([r.marks.length, blue]));
  {
    const ys = r.points.map((p) => p.y), c1 = r.marks[0], c7 = r.marks[6];
    const onLine = r.marks.every((m) => Math.abs(m.x - r.points.reduce((a, b) => (Math.abs(b.y - m.y) < Math.abs(a.y - m.y) ? b : a)).x) < 3);
    check("B8c 緑の線は、C1 から C7 の高さで、C1〜C7 と同じ線の上。範囲の欄に「C1〜C7 の高さ」", Math.abs(Math.min(...ys) - c1.y) < 4 && Math.abs(Math.max(...ys) - c7.y) < 4 && onLine && (await text("#nRange")) === "C1〜C7 の高さ(左耳と左肩から)", JSON.stringify([Math.min(...ys), Math.max(...ys), c1.y, c7.y, onLine, await text("#nRange")]));
  }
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
  // ---- D. 横顔の判定 ----
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
  const judged = (cond, what) => waitFor(`window.__neck().faceReady && window.__neck().profile && (${cond})`, what, 30000);
  await load("?gum=neck&seg=fake&nose=1");
  await ready();
  await judged(`window.__neck().profile.ok`, "横顔の判定 OK");
  await sleep(300);
  const d1 = await st();
  check("D1 横向きの絵(鼻つき)は、4項目とも ✓。写真の中では左向き。前面カメラ(鏡)なので「画面で右向き」と出る。案内も「横顔になっています」", d1.profile.ok && d1.profile.facing === "left" && d1.autoFacing === "left" && d1.profile.checks.every((c) => c.ok) && (await text("#judge")) === "横顔の判定: OK(画面で右向き)" && /横顔になっています/.test(await text("#guide")) && (await ev(`document.querySelectorAll("#checks li.ok").length`)) === 4, JSON.stringify(d1.profile) + await text("#judge"));
  check("D2 判定が OK の時は、ガイドの点線が緑になる", (await pixels([61, 220, 132])) > 500, String(await pixels([61, 220, 132])));
  check("D3 自動撮影を切っていれば、判定が OK でも、勝手には撮らない", d1.phase === "live" && d1.result === null);
  await shoot("0");
  const d4 = (await st()).result;
  check("D4 「自動」で撮ると、写真から向きが決まり、首の後ろ(写真の右側)の線が取れる。結果に「画面で右向き(自動)」と出る", d4.ok && d4.facing === "left" && d4.points.every((q) => q.x > 640) && Math.abs(d4.metrics.depthPct - 11.1) < 3 && /^画面で右向き\(自動: 鼻・目・口が耳より前。差 0\.\d\d\)$/.test(await text("#nFacing")) && (await hidden("judgeBox")), JSON.stringify(d4.metrics && d4.metrics.depthPct) + await text("#nFacing"));
  await click("again"); await click("flip");
  await waitFor(`window.__neck().facingMode === "environment" && !document.getElementById("view").classList.contains("mirror")`, "背面へ", 10000);
  await judged(`window.__neck().profile.ok`, "背面でも判定 OK");
  await sleep(300);
  check("D5 背面カメラ(鏡でない)では、同じ絵が「画面で左向き」", (await text("#judge")) === "横顔の判定: OK(画面で左向き)", await text("#judge"));
  await load("?gum=neck&seg=fake&front=1&face=0.05");
  await ready(); await judged(`true`, "正面の判定");
  await sleep(500);
  const d6 = (await st()).profile;
  check("D6 正面の絵は「まだ」。顔・鼻の形・体の項目が ✓ にならず、案内が出る", !d6.ok && ["face", "side", "body"].every((id) => !d6.checks.find((c) => c.id === id).ok) && (await text("#judge")) === "横顔の判定: まだ" && /真横を向いてください/.test(await text("#guide")), JSON.stringify(d6));
  await load("?gum=neck&seg=fake&nose=1&face=0.4");
  await ready(); await judged(`true`, "斜めの顔"); await sleep(500);
  const d7 = (await st()).profile;
  check("D7 輪郭が横でも、顔の点が斜め(鼻のずれ 0.4)なら「まだ」", !d7.ok && !d7.checks.find((c) => c.id === "face").ok && d7.checks.find((c) => c.id === "side").ok, JSON.stringify(d7));
  await load("?gum=neck&nose=1");
  await ready(); await judged(`true`, "本物の部品の判定(横)"); await sleep(800);
  const real1 = (await st()).profile;
  check("D8 本物の部品: 絵の人は、頭と肩・顔・体の3項目は合格。姿勢の部品は絵では体を見つけないので、向きは分からず「まだ」", ["person", "face", "body"].every((id) => real1.checks.find((c) => c.id === id).ok) && !real1.checks.find((c) => c.id === "side").ok && !real1.ok && real1.facing === null, JSON.stringify(real1));
  await load("?gum=neck&front=1");
  await ready(); await judged(`true`, "本物の部品の判定(正面)"); await sleep(800);
  const real2 = (await st()).profile;
  check("D9 本物の部品でも、正面の形の絵は「まだ」", !real2.ok, JSON.stringify(real2));
  console.log("   (参考: 本物の部品 横=" + real1.checks.map((c) => c.value).join(" | ") + " / 正面=" + real2.checks.map((c) => c.value).join(" | ") + ")");

  // ---- F. 姿勢の点の表示 ----
  await load("?gum=neck&seg=fake");
  await ready();
  await waitFor(`window.__neck().pose.length === 33`, "姿勢の点");
  await sleep(300);
  check("F1 映像の上に、姿勢の点(桃色)が出る。一覧に、顔と肩の9点の見え具合と、ほかの点の数", (await pixels([255, 64, 129])) > 150 && (await ev(`document.querySelectorAll("#poseList li").length`)) === 10 && /鼻 — 見え具合 99 %/.test(await text("#poseList")) && /右耳 — 見え具合 20 %/.test(await text("#poseList")), await text("#poseList"));
  await shoot("0");
  const f2 = await st();
  check("F2 撮った写真にも点が出る。首の線の測定は、前と同じ(くぼみ 11.1% ± 2)", f2.pose.length === 33 && (await pixels([255, 64, 129])) > 150 && f2.result.ok && Math.abs(f2.result.metrics.depthPct - 11.1) < 2);
  await click("again"); await sleep(300);
  await ev(`window.__nopose = true; true`); await sleep(600);
  check("F3 体が見つからない時は、そう書いて、点を出さない", /体が見つかりません/.test(await text("#poseHead")) && (await pixels([255, 64, 129])) === 0 && (await ev(`document.querySelectorAll("#poseList li").length`)) === 0);
  await ev(`window.__nopose = false; true`);
  await click("pose"); await sleep(600);
  check("F4 チェックを外すと、点と一覧が消える。向きは、点で決め続ける", (await pixels([255, 64, 129])) === 0 && (await hidden("poseBox")) && (await st()).profile.facing === "left");

  // ---- G. 顔の向きは、姿勢の点だけで決める ----
  await load("?gum=neck&seg=fake&nose=1");
  await ready();
  await ev(`window.__side = "right"; true`);
  await waitFor(`window.__neck().profile && window.__neck().profile.facing === "right"`, "点が右向き");
  await shoot("0");
  check("G1 絵の鼻が左でも、点が右向きなら、右向き(写真の中)として測る", (await st()).result.facing === "right" && /^画面で左向き\(自動/.test(await text("#nFacing")), await text("#nFacing"));
  await load("?gum=neck&seg=fake&nose=1&nopose=1&auto=default");
  await ready(); await judged(`true`, "点なし"); await sleep(2000);
  check("G2 点が無い時は、向きの項目が ✓ にならず、自動撮影もしない", (await st()).phase === "live" && !(await st()).profile.ok && (await st()).profile.facing === null);
  await shoot("0");
  check("G3 「自動」で撮っても、向きが分からなければ、測らない(線も番号も出さず、理由を出す)", !(await st()).result.ok && (await st()).result.points.length === 0 && /顔の向きが分からない/.test(await text("#verdict")) && (await text("#nFacing")) === "分かりません" && (await text("#nDepth")) === "—" && (await text("#nFound")) === "—", await text("#verdict"));
  await click("again");
  await set("facing", "right");
  await shoot("0");
  check("G4 向きを手で選べば、点が無くても測れる。C1〜C7 は、耳と肩の点が無いので出さず、理由を出す。緑の線は、ガイドの高さ", (await st()).result.ok && (await st()).result.facing === "left" && /指定/.test(await text("#nFacing")) && (await st()).result.marks.length === 0 && /耳と肩の点がありません/.test(await text("#nMarks")) && (await text("#nRange")) === "ガイドの高さ(耳と肩の点が無いため)", (await text("#nFacing")) + " " + (await text("#nMarks")) + " " + (await text("#nRange")));

  // ---- E. 自動撮影 ----
  // 最初に OK になった時刻と、撮れた時刻を、画面の中で記録する
  const watch = () => ev(`(() => { window.__t = { ok: 0, shot: 0, shots: 0 }; let prev = ""; clearInterval(window.__w); window.__w = setInterval(() => { const n = window.__neck(); if (n.profile?.ok && !window.__t.ok) window.__t.ok = performance.now(); if (n.phase === "result" && prev !== "result") { window.__t.shot = performance.now(); window.__t.shots++; } prev = n.phase; }, 20); return true; })()`);
  await load("?gum=neck&seg=fake&nose=1&face=0.1&auto=default");
  await ready(false); await judged(`true`, "準備(自動撮影)"); await sleep(1500);
  check("E1 はじめは「自動で撮る」にチェックが付いている。OK でない間は、撮らない", (await ev(`document.getElementById("auto").checked`)) && (await st()).phase === "live");
  // 開いてから一度も画面をさわっていない間は、OK が続いても、自動撮影を始めない(声と音が出せないため)
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__turn = null; true`);
  await sleep(2600);
  check("E0 画面を一度もさわっていない間は、OK が続いても、撮らず、声も出さず、「はじめる」を押すよう案内する", (await st()).phase === "live" && (await ev(`window.__neck().profile.ok`)) && (await ev(`window.__played.length + window.__said.length`)) === 0 && /最初に、画面の中の「はじめる」を押してください/.test(await text("#guide")), (await text("#guide")) + JSON.stringify(await ev(`window.__played`)));
  await ev(`window.__turn = 0.1; true`);
  await sleep(1500);   // OK でない判定が続いて、数え始めが消えるまで待つ
  check("E0b 最初は、大きな「はじめる」ボタンが見えて、「撮影する」はグレー(押せない)", await ev(`document.getElementById("shoot").disabled`) && (await ev(`window.__neck().tapped`)) === false && !(await hidden("start")) && (await text("#start")) === "はじめる" && (await ev(`(() => { const r = document.getElementById("start").getBoundingClientRect(), s = document.getElementById("stage").getBoundingClientRect(); return r.width >= 150 && r.height >= 50 && r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom && Math.abs((r.left + r.right) / 2 - (s.left + s.right) / 2) < 3; })()`)));
  await click("start");   // 「はじめる」を押した
  await waitFor(`!document.getElementById("shoot").disabled && window.__neck().buffers === 4`, "さわった後は、押せる・声が読み込まれる", 8000);
  await ev(`window.__played.length = 0; window.__said.length = 0; true`);
  check("E0c 「はじめる」を押すと、ボタンが消え、声(4つ)を読み込んで、「撮影する」が押せる", !(await ev(`document.getElementById("shoot").disabled`)) && (await hidden("start")));
  await sleep(300);
  await watch();
  await ev(`window.__turn = null; true`);   // 横を向いた(OK になる)
  await waitFor(`window.__neck().phase === "result"`, "自動で撮れる", 15000);
  const e2 = await ev(`window.__t`), er = (await st()).result;
  check("E2 OK が約 4.5秒(1秒 + 準備の声 3.5秒)続くと、自動で撮れる(4.4〜5.7秒)。首の後ろの線も取れる", e2.ok > 0 && e2.shot - e2.ok >= 4400 && e2.shot - e2.ok < 5700 && er.ok && er.facing === "left", JSON.stringify([e2.shot - e2.ok, er.ok]));
  const v2 = await ev(`window.__played.filter((x) => !x.muted)`);
  check("E9 声: OK の約 1秒後に、録音の声「撮影準備ができました。撮影します。」を 1回だけ鳴らす。その約 3.5秒後に撮る", v2.map((x) => x.src.replace(".mp3", "")).join("|") === "ready" && v2[0].t - e2.ok >= 900 && v2[0].t - e2.ok < 1500 && e2.shot - v2[0].t >= 3300 && e2.shot - v2[0].t < 3900, JSON.stringify([v2.map((x) => x.src + "@" + Math.round(x.t - e2.ok)), e2.shot - e2.ok]));
  check("E12 撮った時に、シャッター音を鳴らす(1回)", (await st()).shutters === 1, String((await st()).shutters));
  await sleep(2000);
  check("E3 撮った後は、結果の画面のまま(続けて撮らない)", (await ev(`window.__t.shots`)) === 1 && (await st()).phase === "result");
  await watch();
  await click("again");
  await waitFor(`window.__neck().phase === "result"`, "撮り直しの後も自動", 15000);
  const e4 = await ev(`window.__t`);
  check("E4 「撮り直す」の後も、すぐには撮らず、また 4.5秒続いてから撮る", e4.shot - e4.ok >= 4400, String(e4.shot - e4.ok));
  await ev(`window.__turn = 0.1; true`);
  await click("again"); await sleep(600);
  await watch();
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__paused.length = 0; true`);
  await ev(`window.__flick = setInterval(() => { window.__turn = null; setTimeout(() => { window.__turn = 0.1; }, 600); }, 1600); true`);   // OK が 0.6秒、途切れが 1.0秒(0.6秒より長い)
  await sleep(4000);
  check("E5 OK が 1秒続かない(0.6秒だけ OK で、1秒途切れる、をくり返す)と、撮らず、声も出さない", (await st()).phase === "live" && (await ev(`window.__t.ok > 0 && window.__t.shots === 0`)) && (await played()).length === 0, JSON.stringify(await played()));
  await ev(`clearInterval(window.__flick); window.__turn = 0.1; true`);
  await sleep(500);
  // 数えている途中で OK が途切れたら、声を止めて、撮らない(「いち」まで言わない)
  await watch();
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__paused.length = 0; window.__voiceCancels = 0; window.__turn = null; true`);
  await sleep(2000);
  await ev(`window.__turn = 0.1; true`);
  const cancelsBefore = await ev(`window.__voiceCancels`);
  await sleep(3500);
  check("E10 準備の声の途中で OK が途切れたら、撮らず、録音の声を止める(数え直し)", (await played()).join("|") === "ready" && (await ev(`window.__paused.some((x) => x.src === "ready.mp3" && !x.muted)`)) && (await st()).phase === "live" && (await ev(`window.__t.shots === 0`)) && (await ev(`window.__voiceCancels`)) > cancelsBefore, JSON.stringify([await played(), await ev(`window.__paused`), await ev(`window.__voiceCancels`), cancelsBefore]));
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__playFail = true; window.__turn = null; true`);
  await sleep(1800);
  check("E13 録音の声が鳴らせない時は、端末の読み上げで、同じ言葉を言う", (await said()).join("|") === "撮影準備ができました。撮影します。", JSON.stringify(await said()));
  await ev(`window.__turn = 0.1; window.__playFail = false; true`);
  await sleep(1500);   // OK でない判定が 3回を超えて続くまで待つ(数え直しになる)
  // 声の途中で、判定が 0.2秒だけ途切れても、数え直さず、声も止めない
  await watch();
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__paused.length = 0; window.__turn = null; true`);
  await sleep(2000);
  await ev(`window.__turn = 0.1; true`); await sleep(200); await ev(`window.__turn = null; true`);
  await waitFor(`window.__neck().phase === "result"`, "途切れても撮れる", 12000);
  const e14 = await ev(`window.__t`);
  check("E14 判定が 0.2秒だけ途切れても、数え直さず、声も止めず(1回だけ)、最初の OK から約 4.5秒で撮る", (await played()).join("|") === "ready" && !(await ev(`window.__paused.some((x) => x.src === "ready.mp3" && !x.muted)`)) && e14.shot - e14.ok >= 4400 && e14.shot - e14.ok < 5800, JSON.stringify([await played(), e14.shot - e14.ok]));
  await click("again"); await sleep(600);
  await ev(`window.__turn = 0.1; true`);
  await sleep(600);
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__paused.length = 0; true`);
  await ev(`window.__said.length = 0; window.__played.length = 0; window.__paused.length = 0; true`);
  await set("timer", "3"); await click("shoot");
  await watch(); const tStart = Date.now();
  await ev(`window.__turn = null; true`);
  await waitFor(`window.__neck().phase === "result"`, "タイマーで撮れる", 8000);
  check("E6 タイマーで撮っている間は、OK が続いても先に撮らず、タイマーの時刻に撮る", Date.now() - tStart >= 2500, String(Date.now() - tStart));
  const v6 = await ev(`window.__played.filter((x) => !x.muted)`);
  check("E11 タイマー(3秒)でも、残り 3・2・1 秒の録音の声が「3」「2」「1」の順に、約 1秒ごとに鳴る", v6.map((x) => x.src.replace(".mp3", "")).join("|") === "3|2|1" && v6.slice(1).every((x, i) => x.t - v6[i].t >= 800 && x.t - v6[i].t < 1300), JSON.stringify(v6.map((x) => x.src + "@" + Math.round(x.t - v6[0].t))));
  await load("?gum=neck&seg=fake&nose=1&auto=default");
  await ready();
  await ev(`document.getElementById("auto").click(); true`);
  await judged(`window.__neck().profile.ok`, "OK(自動を切る)"); await sleep(2000);
  check("E7 チェックを外すと、OK が続いても撮らない", (await st()).phase === "live" && !(await ev(`document.getElementById("auto").checked`)));
  await load("?gum=neck&seg=fake&front=1&auto=default");
  await ready(); await judged(`true`, "正面(自動)"); await sleep(2500);
  check("E8 正面の絵では、自動で撮らない", (await st()).phase === "live");

  // ---- V. 声の準備とテストボタン ----
  await load("?gum=neck&seg=fake&nose=1");
  await ev(`document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); true`);
  check("V1 画面に触れた瞬間(pointerdown)では、声の準備はしない", (await ev(`window.__said.length + window.__played.length`)) === 0);
  await ev(`document.body.dispatchEvent(new MouseEvent("click", { bubbles: true })); true`);
  const unlock = await ev(`({ said: window.__said, played: window.__played })`);
  check("V2 指を離した時(click)に、4つの録音の声を、音を消して一度だけ再生して準備し、読み上げも無音で準備する", unlock.played.length === 4 && unlock.played.every((x) => x.muted) && unlock.played.map((x) => x.src).sort().join() === "1.mp3,2.mp3,3.mp3,ready.mp3" && unlock.said.length === 1 && unlock.said[0].volume === 0, JSON.stringify(unlock));
  await ev(`document.body.dispatchEvent(new MouseEvent("click", { bubbles: true })); document.body.dispatchEvent(new Event("touchend", { bubbles: true })); true`);
  check("V3 2回目以降は、準備をやり直さない", (await ev(`window.__said.length + window.__played.length`)) === 5);
  await waitFor(`window.__neck().buffers === 4`, "声の読み込み", 8000);
  await ev(`window.__said.length = 0; window.__played.length = 0; document.getElementById("voiceTest").click(); true`);
  await waitFor(`/録音の声: 再生が始まりました/.test(document.getElementById("voiceInfo").textContent)`, "声のテスト(録音の声の始まり)", 8000);
  await waitFor(`/読み上げに [0-9.]+ 秒かかりました/.test(document.getElementById("voiceInfo").textContent)`, "声のテスト(終わり)", 15000);
  const vi = await text("#voiceInfo");
  check("V4 準備の直後に押しても止められず、「声のテスト」は、録音の声を再生して(長さが出る)、続けて端末の読み上げも試し(声の数、始まったか、かかった時間)、2行で出す", /録音の声: 再生が始まりました\(長さ 3\.[0-9] 秒\)/.test(vi) && /端末の読み上げ: 声 全2個\(日本語 1個\)/.test(vi) && /聞こえなければ/.test(vi) && vi.split("\n").length === 2, vi);
  await ev(`window.__ttsError = "not-allowed"; window.__playFail = false; document.getElementById("voiceTest").click(); true`);
  await waitFor(`/エラー: not-allowed/.test(document.getElementById("voiceInfo").textContent)`, "声のテスト(読み上げのエラー)", 15000);
  check("V5 読み上げがエラーになった時は、その理由を画面に出す", /エラー: not-allowed/.test(await text("#voiceInfo")), await text("#voiceInfo"));
  await ev(`window.__ttsError = null; window.__playFail = true; document.getElementById("voiceTest").click(); true`);
  await waitFor(`/録音の声: 再生できません\\(NotAllowedError\\)/.test(document.getElementById("voiceInfo").textContent)`, "声のテスト(録音の声のエラー)", 8000);
  check("V6 録音の声が再生できない時は、その理由と、すること(タップ)を画面に出す", /再生できません\(NotAllowedError\)。画面をタップ/.test(await text("#voiceInfo")), await text("#voiceInfo"));
  await ev(`window.__playFail = false; true`);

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
