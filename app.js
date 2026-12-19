// app.js — カメラ、ガイド、タイマー撮影、切り分け、結果の表示。計算は neck.mjs。
import { guideShape, searchRegion, cropPlan, maskReader, backContour, markContour, marksOnLine, analyzeNeck, resultTexts, frontSign, earShoulder } from "./neck.mjs";
import { createSegmenter } from "./segment_setup.mjs";
import { judgeFromMask, faceTurn, stepHold, AUTO, COUNT, autoTotalMs, readyCall } from "./profile.mjs";
import { createFaceLandmarker } from "./face_setup.mjs";
import { createPose } from "./pose_setup.mjs";
import { posePoints, poseSummary } from "./pose.mjs";

export const VERSION = "N1-18";
const JUDGE_MS = 200;   // 横顔の判定をする間隔
const $ = (id) => document.getElementById(id);
const video = $("video"), view = $("view"), vctx = view.getContext("2d"), overlay = $("overlay"), octx = overlay.getContext("2d");
const photo = document.createElement("canvas"), pctx = photo.getContext("2d", { willReadFrequently: true });
const crop = document.createElement("canvas"), cctx = crop.getContext("2d", { willReadFrequently: true });
// phase: live(映像)→ count(タイマー)→ busy(線を探す)→ result(結果)
const state = { phase: "live", segment: null, segText: "切り分けの部品を準備しています", camera: "カメラを準備しています", facingMode: "user", stream: null, camToken: 0, countEnd: 0, lastBeep: 0, result: null, region: null, face: null, profile: null, autoFacing: null, judgeAt: 0, hold: null, pose: null, poseRaw: null, posePoints: [], poseError: false };
let audio = null;

const setText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
const showStatus = () => setText("status", state.camera + " / " + state.segText);
// 画面で選んだ向き → 写真の中の向き(前面カメラは、画面では左右反転して見せるので、逆になる)
const mirrored = () => state.facingMode === "user";
const flipSide = (f) => (f === "left" ? "right" : "left");
const toScreen = (f) => (mirrored() ? flipSide(f) : f);   // 写真の向き ⇔ 画面の向き(同じ入れ替え)
// 「自動」の時は、横顔の判定で分かった向き。まだ分からない時は、画面で左向きとする
const imageFacing = () => { const f = $("facing").value; return f !== "auto" ? toScreen(f) : state.autoFacing || toScreen("left"); };

// ---- カメラ ----
async function startCamera() {
  const token = ++state.camToken;
  state.stream?.getTracks().forEach((t) => t.stop()); state.stream = null;
  if (!navigator.mediaDevices?.getUserMedia) return cameraError({ name: "NotSupportedError" });
  const slow = setTimeout(() => { state.camera = "カメラの許可の確認が出ていたら、「許可」を選んでください"; showStatus(); }, 6000);
  try {
    let stream;
    const ask = (video) => navigator.mediaDevices.getUserMedia({ video, audio: false });
    try { stream = await ask({ facingMode: state.facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }); }
    catch (e) { if (e.name !== "OverconstrainedError") throw e; stream = await ask({ facingMode: state.facingMode }); }
    if (token !== state.camToken) { stream.getTracks().forEach((t) => t.stop()); return; }
    state.stream = stream; video.srcObject = stream;
    video.play().catch(() => {});
    view.classList.toggle("mirror", mirrored()); overlay.classList.toggle("mirror", mirrored());
  } catch (e) { cameraError(e); } finally { clearTimeout(slow); }
}
function cameraError(e) {
  state.camera = { NotAllowedError: "カメラが許可されていません。アドレス欄のカメラの印から、許可してください", NotFoundError: "カメラが見つかりません", NotReadableError: "カメラが使えません。ほかのアプリがカメラを使っていないか確かめてください", NotSupportedError: "このブラウザーでは、カメラが使えません" }[e.name] || "カメラが使えません(" + e.name + ")";
  showStatus(); setText("guide", state.camera);
}
async function loadSegmenter() {
  try { state.segment = window.__SEG_FAKE__ || (await createSegmenter()); state.segText = "切り分けの部品の準備ができました"; }
  catch (e) { console.error(e); state.segText = "切り分けの部品の準備に失敗しました"; }
  showStatus();
}
async function loadFace() {
  try { state.face = window.__FACE_FAKE__ || (await createFaceLandmarker()); }
  catch (e) { console.error(e); state.segText += " / 顔の部品の準備に失敗しました"; showStatus(); }
}

async function loadPose() {
  try { state.pose = window.__POSE_FAKE__ || (await createPose()); }
  catch (e) { console.error(e); state.poseError = true; }
  showPose();
}

// ---- 姿勢の点(顔の向きを決めるのに使う。表示は、チェックがある時だけ) ----
function runPose(source, W, H) {
  try { state.poseRaw = state.pose ? state.pose(source) : null; }
  catch (e) { console.error(e); state.poseRaw = null; }
  state.posePoints = posePoints(state.poseRaw, W, H);
}
const poseInput = () => ({ landmarks: state.poseRaw, ready: !!state.pose });
function showPose() {
  $("poseBox").hidden = !$("pose").checked;
  const s = state.pose ? poseSummary(state.posePoints) : { head: state.poseError ? "姿勢の部品の準備に失敗しました" : "姿勢の部品を準備しています", rows: [] };
  setText("poseHead", s.head);
  const list = $("poseList");
  while (list.children.length > s.rows.length) list.lastChild.remove();
  s.rows.forEach((row, i) => {
    const li = list.children[i] || list.appendChild(document.createElement("li"));
    if (li.textContent !== row.text) li.textContent = row.text;
    li.className = row.ok ? "ok" : "";
  });
}
// 塗った点 = 見え具合が高い。輪だけ = 低い(部品の推定)。flip は drawResult と同じ
function drawPose(ctx, k, flip) {
  if (!$("pose").checked) return;
  ctx.save();
  ctx.font = "bold " + (11 * k).toFixed(1) + "px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const p of state.posePoints) {
    if (!p.shown) continue;
    ctx.fillStyle = ctx.strokeStyle = "#ff4081"; ctx.lineWidth = 1.5 * k;
    ctx.beginPath(); ctx.arc(p.x, p.y, 4 * k, 0, 2 * Math.PI);
    if (p.sure) ctx.fill(); else ctx.stroke();
    if (!p.label) continue;
    ctx.save(); ctx.translate(p.x, p.y + (p.name.startsWith("右") ? 12 : -12) * k); if (flip) ctx.scale(-1, 1);
    ctx.lineWidth = 3 * k; ctx.strokeStyle = "rgba(0,0,0,0.75)"; ctx.strokeText(p.label, 0, 0); ctx.fillStyle = "#fff"; ctx.fillText(p.label, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

// ---- 横顔の判定(映像の間、0.2秒ごと) ----
// 写真や映像から、切り分けに渡す画像を作って、切り分ける
function maskOf(source, W, H) {
  const plan = cropPlan(W, H);
  if (crop.width !== plan.canvas.w || crop.height !== plan.canvas.h) { crop.width = plan.canvas.w; crop.height = plan.canvas.h; }
  cctx.fillStyle = "#000"; cctx.fillRect(0, 0, crop.width, crop.height);
  cctx.drawImage(source, plan.src.x, plan.src.y, plan.src.w, plan.src.h, plan.pad.x, plan.pad.y, plan.src.w, plan.src.h);
  return { plan, mask: state.segment(crop) };
}
function judgeNow(now, W, H) {
  state.judgeAt = now;
  runPose(view, W, H); showPose();
  try {
    const { mask } = maskOf(video, W, H);
    const turn = state.face ? faceTurn(state.face.detectForVideo(video, now)?.faceLandmarks?.[0]) : null;
    state.profile = judgeFromMask(mask, W, H, poseInput(), turn, !!state.face);
    if (state.profile.facing) state.autoFacing = state.profile.facing;
  } catch (e) { console.error(e); state.profile = null; }
  // 自動撮影: 映像を見ている時だけ(タイマー中は、タイマーに任せる)。OK が 1秒続いたら、声で 3・2・1 と数えて撮る
  const before = state.hold;
  state.hold = state.phase === "live" && $("auto").checked && state.tapped ? stepHold(before, state.profile, now, { ...AUTO, holdMs: autoTotalMs() }) : null;
  if (!state.hold || (before && state.hold.since !== before.since)) { if (state.ready) stopVoice(); state.ready = false; }   // 数え直し: 声を止める
  if (state.hold && !state.hold.gap && !state.ready && readyCall(state.hold.held)) { state.ready = true; state.readyAt = now; speakReady(); }   // OK が 1秒続いた
  showChecks();
  if (state.hold?.fire && state.ready && now - state.readyAt >= COUNT.readyMs) { state.hold = null; capture(); }   // 声を言い終わる時間をおいて、撮る
  state.judgeMs = performance.now() - now;
  setText("version", "版: " + VERSION + "(判定 " + Math.round(state.judgeMs) + " ms)");
}
function showChecks() {
  const p = state.profile;
  const left = state.hold ? " そのまま " + Math.max(0, (autoTotalMs() - state.hold.held) / 1000).toFixed(1) + " 秒" : "";
  setText("judge", !p ? "横顔の判定: —" : p.ok ? "横顔の判定: OK(" + (toScreen(p.facing) === "left" ? "画面で左向き" : "画面で右向き") + ")" + left : "横顔の判定: まだ");
  $("judge").className = "judge" + (p?.ok ? " ok" : "");
  const list = $("checks");
  (p?.checks || []).forEach((c, i) => {
    const li = list.children[i] || list.appendChild(document.createElement("li"));
    const t = (c.ok ? "✓ " : "・ ") + c.label + " — " + c.value;
    if (li.textContent !== t) li.textContent = t;
    li.className = c.ok ? "ok" : "";
  });
  if (!p) list.textContent = "";
}

// ---- 音(横を向くと画面が見えないので、残りの秒と、撮影を、音で知らせる) ----
function beep(freq, sec) {
  if (!audio) return;
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.frequency.value = freq; gain.gain.value = 0.2;
  osc.connect(gain).connect(audio.destination);
  osc.start(); osc.stop(audio.currentTime + sec);
}

// 声: 数字を「さん・に・いち」と読み上げる(端末の音声読み上げ)。使えない端末では、今までの音
const WORDS = { 3: "さん", 2: "に", 1: "いち" };
const READY = "撮影準備ができました。撮影します。";   // 録音(voice/ready.mp3)と同じ言葉。録音が鳴らせない時の、端末の読み上げ用
// 声: あらかじめ録音した音声(voice/*.mp3)を鳴らす。鳴らせない時は、端末の読み上げ、それも無ければ短い音
const CLIPS = { ready: "voice/ready.mp3", 3: "voice/3.mp3", 2: "voice/2.mp3", 1: "voice/1.mp3" };
const buffers = {};   // 録音の声を、読み込んで開いた物(Web Audio で鳴らす。iPhone でも、「カシャ」と同じように鳴る)
let live = [], buffersStarted = false;
const decode = (ab) => new Promise((ok, ng) => { const p = audio.decodeAudioData(ab, ok, ng); p?.then?.(ok, ng); });
function loadBuffers() {   // さわった時に、4つの声を読み込む。全部終わる(失敗も含む)と、「撮影する」が押せる
  if (buffersStarted) return;
  buffersStarted = true;
  if (!audio) { state.voiceSettled = true; return; }
  Promise.allSettled(Object.entries(CLIPS).map(([name, url]) => fetch(url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }).then(decode).then((b) => { buffers[name] = b; }))).then(() => { state.voiceSettled = true; });
}
function stopSources() { for (const s of live) try { s.stop(); } catch {} live = []; }
function playBuffer(name) {   // 鳴らせたら、その音の元を返す。鳴らせなければ false
  const b = buffers[name];
  if (!b || !audio || audio.state !== "running") return false;
  try {
    stopSources();
    const src = audio.createBufferSource(); src.buffer = b; src.connect(audio.destination);
    src.onended = () => { live = live.filter((x) => x !== src); };
    src.start(); live.push(src);
    return src;
  } catch { return false; }
}
const players = {};
const clipPlayer = (name) => players[name] || (players[name] = Object.assign(new Audio(CLIPS[name]), { preload: "auto" }));
// 声を始める。準備の再生(音を消した再生)の途中でも、本番の声を優先する(準備の終わりの処理で止めない)
function startClip(a) { a._priming = false; a.muted = false; a.currentTime = 0; return a.play(); }
function playClip(name, fallback) {
  if (playBuffer(name)) return;
  try {
    for (const [k, p] of Object.entries(players)) if (k !== String(name) && !p.paused) p.pause();   // 別の声が鳴っていたら止める
    const r = startClip(clipPlayer(name)); if (r?.catch) r.catch(() => fallback());
  } catch { fallback(); }
}
const speakReady = () => playClip("ready", () => speak(READY, 1.2));
function speak(text, rate, fallback = [880, 0.12]) {
  const tts = window.speechSynthesis;
  if (!tts || typeof SpeechSynthesisUtterance === "undefined") return beep(...fallback);
  try {
    if (tts.speaking || tts.pending) tts.cancel();   // 前の言葉が残っている時だけ止める(毎回止めると、iPhone で声が出ないことがある)
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ja-JP"; u.rate = rate; u.volume = 1;
    tts.speak(u);
  } catch (e) { console.warn(e); beep(...fallback); }
}
const say = (n) => playClip(n, () => speak(WORDS[n], 1.1));

// シャッター音(「カシャ」): 「カ」= 高い雑音の短い破裂 + 低い「コトッ」(ミラー)。70ミリ秒後に「シャ」= 帯の雑音 + 小さい「コトッ」(幕)
function shutter() {
  state.shutters = (state.shutters || 0) + 1;
  if (!audio) return;
  const sr = audio.sampleRate, t0 = audio.currentTime;
  const burst = (at, len, type, freq, q, vol) => {
    const buf = audio.createBuffer(1, Math.ceil(sr * len), sr), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-6 * i) / d.length);
    const src = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
    src.buffer = buf; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
    src.connect(f).connect(g).connect(audio.destination); src.start(t0 + at);
  };
  const thud = (at, f0, vol) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.setValueAtTime(f0, t0 + at); o.frequency.exponentialRampToValueAtTime(f0 * 0.4, t0 + at + 0.05);
    g.gain.setValueAtTime(vol, t0 + at); g.gain.exponentialRampToValueAtTime(0.001, t0 + at + 0.06);
    o.connect(g).connect(audio.destination); o.start(t0 + at); o.stop(t0 + at + 0.07);
  };
  burst(0, 0.04, "highpass", 2500, 0.7, 1); thud(0, 220, 0.6);
  burst(0.07, 0.11, "bandpass", 6000, 0.7, 0.8); thud(0.075, 140, 0.35);
}
function stopVoice() {
  stopSources();
  for (const p of Object.values(players)) try { p.pause(); } catch {}
  try { window.speechSynthesis?.cancel(); } catch {}
}

// 音の準備は、画面を一度さわった時にする(さわる前は、ブラウザーが音を止めるため)
let voiceReady = false, clipsReady = false;
function readyAudio(e) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!audio && Ctx) audio = new Ctx();
  audio?.resume?.();
  if (e?.type === "pointerdown") return;   // 触れた瞬間では、iPhone は声を許さない。指を離した時(touchend / click)に準備する
  state.tapped = true; loadBuffers();   // 指を離す操作があった = 声と音を出してよい(これが無いと、自動撮影は始めない)
  if (!voiceReady && window.speechSynthesis && typeof SpeechSynthesisUtterance !== "undefined") {   // 声も、さわった時に一度、無音で準備する(iPhone は、さわった後でないと声が出ない)
    voiceReady = true;
    try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; window.speechSynthesis.speak(u); } catch {}
  }
  if (!clipsReady) {   // 録音の声も、指を離した時に、音を消して一度だけ再生して準備する(iPhone は、音ごとに、さわった後の再生が要る)
    clipsReady = true;
    for (const name of Object.keys(CLIPS)) {
      const a = clipPlayer(name); a.muted = true; a._priming = true;
      let r; try { r = a.play(); } catch { r = Promise.reject(); }   // さわった時の処理の中で、すぐ再生する(iPhone の決まり)
      Promise.resolve(r).then(() => { if (a._priming) { a.pause(); a.currentTime = 0; } a._priming = false; a.muted = false; }, () => { a._priming = false; a.muted = false; });   // 本番の声が始まっていたら、止めない
    }
  }
}

// ---- ガイドを描く ----
function drawGuide() {
  const W = overlay.width, H = overlay.height, g = guideShape(W, H, imageFacing()), k = W / Math.max(1, overlay.clientWidth);
  octx.clearRect(0, 0, W, H);
  octx.strokeStyle = state.profile?.ok ? "rgba(61,220,132,0.95)" : "rgba(255,255,255,0.8)"; octx.lineWidth = 2.5 * k; octx.setLineDash([10 * k, 8 * k]);
  octx.beginPath(); octx.ellipse(g.head.x, g.head.y, g.head.rx, g.head.ry, 0, 0, 2 * Math.PI); octx.stroke();
  for (const line of g.lines) { octx.beginPath(); line.forEach((p, i) => (i ? octx.lineTo(p.x, p.y) : octx.moveTo(p.x, p.y))); octx.stroke(); }
  octx.setLineDash([]);
  drawPose(octx, k, mirrored());
}

// ---- 撮った写真の上に、結果の線を描く ----
// flip: 左右反転して見せる板に描く時は true(文字が裏返らないように、文字だけ先に反転しておく)
function drawResult(ctx, r, k, flip = false) {
  if (!r?.points.length) return;
  ctx.strokeStyle = r.ok ? "#3ddc84" : "#ff8a65"; ctx.lineWidth = 3 * k; ctx.beginPath();
  r.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  const m = r.metrics;
  if (!r.ok || !m) return;
  ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 * k; ctx.setLineDash([6 * k, 5 * k]); ctx.beginPath(); ctx.moveTo(m.top.x, m.top.y); ctx.lineTo(m.bottom.x, m.bottom.y); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = "#ffd54f"; ctx.lineWidth = 3 * k; ctx.beginPath(); ctx.moveTo(m.deepest.footX, m.deepest.footY); ctx.lineTo(m.deepest.x, m.deepest.y); ctx.stroke();
  ctx.fillStyle = "#ffd54f"; ctx.beginPath(); ctx.arc(m.deepest.x, m.deepest.y, 4 * k, 0, 2 * Math.PI); ctx.fill();
}
// C1〜C7 の目安: 線の上に点、首の後ろ側(体の外)に番号
function drawMarks(ctx, r, k, flip) {
  if (!r.marks?.length) return;
  const back = -frontSign(r.facing), side = flip ? -back : back;
  const gap = r.marks.length > 1 ? Math.abs(r.marks[1].y - r.marks[0].y) : 20 * k;
  const size = Math.min(13 * k, gap * 0.9);   // となりの番号と重ならない大きさ
  ctx.font = "bold " + size.toFixed(1) + "px sans-serif"; ctx.textBaseline = "middle"; ctx.textAlign = side > 0 ? "left" : "right";
  for (const p of r.marks) {
    ctx.fillStyle = "#40c4ff"; ctx.beginPath(); ctx.arc(p.x, p.y, Math.min(4 * k, gap * 0.25), 0, 2 * Math.PI); ctx.fill();
    ctx.save(); ctx.translate(p.x + back * 10 * k, p.y); if (flip) ctx.scale(-1, 1);
    ctx.lineWidth = 3 * k; ctx.strokeStyle = "rgba(0,0,0,0.75)"; ctx.strokeText(p.label, 0, 0); ctx.fillText(p.label, 0, 0);
    ctx.restore();
  }
}

// ---- 撮影と、線の取り出し ----
function updateButtons() {
  const p = state.phase;
  $("start").hidden = !!state.tapped;   // 「はじめる」: 最初の1回だけ。押すと(画面をさわると)消える
  $("shoot").hidden = p !== "live";
  $("shoot").disabled = !state.segment || !video.videoWidth || !state.tapped || !state.voiceSettled;   // 最初は、画面を1回さわって、声の準備ができるまで、グレー
  $("cancel").hidden = p !== "count";
  $("again").hidden = p !== "result";
  for (const id of ["facing", "timer", "flip", "auto", "pose"]) $(id).disabled = p !== "live";
  $("result").hidden = p !== "result";
  $("judgeBox").hidden = p !== "live" && p !== "count";
  $("count").hidden = p !== "count";
}
function startShoot() {
  if (state.phase !== "live" || !state.segment || !video.videoWidth) return;
  readyAudio();
  const sec = Number($("timer").value);
  if (!sec) return capture();
  state.phase = "count"; state.countEnd = performance.now() + sec * 1000; state.lastBeep = 0; updateButtons();
}
function capture() {
  const W = video.videoWidth, H = video.videoHeight;
  photo.width = W; photo.height = H; pctx.drawImage(video, 0, 0, W, H);
  state.phase = "busy"; shutter(); updateButtons();
  setText("guide", "撮れました。首の後ろの線を探しています");
  vctx.drawImage(photo, 0, 0); octx.clearRect(0, 0, W, H);
  setTimeout(analyze, 30);
}
function analyze() {
  const W = photo.width, H = photo.height, chosen = $("facing").value;
  let r, region = null, facing = imageFacing(), how = "指定";
  runPose(photo, W, H); showPose();   // 撮った写真そのものの点
  try {
    const { plan, mask } = maskOf(photo, W, H);
    if (chosen === "auto") {   // 向きは、撮った写真の、鼻・目・口と耳の位置で決める。分からなければ、測らない
      const j = judgeFromMask(mask, W, H, poseInput(), null);
      facing = j.facing;
      if (!facing) throw Object.assign(new Error("顔の向きが分からない"), { reason: j.features ? "facing" : "few" });   // 人がいない時は「線が取れない」
      how = "自動: 鼻・目・口が耳より前。差 " + Math.abs(j.gap).toFixed(2);
    }
    const rgba = pctx.getImageData(0, 0, W, H).data, data = new Uint8ClampedArray(W * H);
    for (let i = 0; i < data.length; i++) data[i] = 0.3 * rgba[i * 4] + 0.59 * rgba[i * 4 + 1] + 0.11 * rgba[i * 4 + 2];
    const read = mask ? maskReader(mask, plan, W, H, facing) : null, how2 = mask ? { gray: { data, w: W, h: H }, maskStep: plan.canvas.w / mask.w + 2 } : null;
    const es = earShoulder(state.poseRaw, W, H, facing);   // C1〜C7 は、手前の耳と肩の高さから
    // 緑の線は、C1〜C7 と同じ線(C1〜C7 の高さ)。耳と肩の点が無い時だけ、ガイドの高さ
    const along = es && read ? markContour(read, es, W, H, facing, how2) : null;
    region = along ? along.region : searchRegion(W, H, facing);
    const raw = along ? along.raw : read ? backContour(read, region, W, H, how2) : [];
    r = analyzeNeck(raw, region, W, H, facing);
    r.rangeText = along ? "C1〜C7 の高さ(" + es.name + "耳と" + es.name + "肩から)" : "ガイドの高さ(耳と肩の点が無いため)";
    r.marks = along ? marksOnLine(r.points, es, W, H) : [];   // 緑の線の上に置く
    r.markText = !es ? "出せません(手前の耳と肩の点がありません)" : r.marks.length === 7 ? es.name + "耳と" + es.name + "肩の高さから" : es.name + "耳と" + es.name + "肩の高さから。輪郭が取れず " + r.marks.length + " 個だけ";
  } catch (e) {
    if (!e.reason) console.error(e);
    r = { ok: false, reason: e.reason || "few", found: 0, points: [], metrics: null, marks: [] };
  }
  r.facing = facing; r.facingText = facing ? (toScreen(facing) === "left" ? "画面で左向き" : "画面で右向き") + "(" + how + ")" : "分かりません";
  state.result = r; state.region = region; state.phase = "result";
  vctx.drawImage(photo, 0, 0);
  octx.clearRect(0, 0, W, H);
  drawResult(octx, r, W / Math.max(1, overlay.clientWidth), mirrored());
  drawMarks(octx, r, W / Math.max(1, overlay.clientWidth), mirrored());
  drawPose(octx, W / Math.max(1, overlay.clientWidth), mirrored());
  const t = resultTexts(r);
  setText("verdict", t.verdict); $("verdict").className = "verdict " + (r.ok ? "ok" : "ng");
  setText("nDepth", t.depth); setText("nAt", t.at); setText("nTilt", t.tilt); setText("nFound", t.found); setText("nFacing", r.facingText); setText("nMarks", r.markText || "—"); setText("nRange", r.rangeText || "—");
  setText("guide", r.ok ? "写真の上の緑の線が、首の後ろに沿っているか確かめてください" : "うまく取れませんでした。下の説明を見て、撮り直してください");
  updateButtons();
}
function backToLive(why = "") {
  state.phase = "live"; state.result = null; state.profile = null; state.hold = null; state.said = null; state.ready = false; stopVoice(); state.poseRaw = null; state.posePoints = []; showChecks(); showPose(); updateButtons();
  if (why) setText("guide", why);
}
function savePhoto() {
  if (state.phase !== "result") return;
  const out = document.createElement("canvas");
  out.width = photo.width; out.height = photo.height;
  const ctx = out.getContext("2d");
  ctx.drawImage(photo, 0, 0);
  drawResult(ctx, state.result, photo.width / 600);
  drawMarks(ctx, state.result, photo.width / 600, false);
  drawPose(ctx, photo.width / 600, false);
  if (state.result?.marks?.length) {   // 保存した写真だけを見ても、分かるように
    const size = Math.max(12, Math.round(photo.width / 45)), text = "C1〜C7 は目安です(骨の位置ではありません)";
    ctx.font = size + "px sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    ctx.lineWidth = size / 4; ctx.strokeStyle = "rgba(0,0,0,0.8)"; ctx.strokeText(text, size / 2, photo.height - size / 2);
    ctx.fillStyle = "#fff"; ctx.fillText(text, size / 2, photo.height - size / 2);
  }
  out.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a"), d = new Date(), p = (n) => String(n).padStart(2, "0");
    a.href = URL.createObjectURL(blob);
    a.download = "neck_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + ".png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }, "image/png");
}

// ---- 毎コマ ----
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  if (state.phase === "busy" || state.phase === "result") return;
  const W = video.videoWidth, H = video.videoHeight;
  if (!W || !H || video.readyState < 2) return;
  if (view.width !== W || view.height !== H) {
    view.width = overlay.width = W; view.height = overlay.height = H;
    state.camera = "カメラが映っています(" + W + " × " + H + ")"; showStatus();
  }
  vctx.drawImage(video, 0, 0, W, H);
  if (state.segment && now - state.judgeAt >= JUDGE_MS) judgeNow(now, W, H);
  if (state.phase === "busy") return;   // 自動で撮った時は、写真の上に映像やガイドを描かない
  drawGuide();
  updateButtons();
  if (state.phase === "count") {
    const left = Math.ceil((state.countEnd - now) / 1000);
    if (left <= 0) return capture();
    setText("count", String(left));
    if (left !== state.lastBeep) { state.lastBeep = left; if (left <= 3) say(left); else beep(660, 0.12); }
    setText("guide", "あと " + left + " 秒\n" + (state.profile?.ok ? "横顔になっています。じっとしてください" : state.profile?.message || "カメラに真横を向けてください"));
  } else setText("guide", !state.segment ? "切り分けの部品を準備しています" : !state.tapped ? "最初に、画面の中の「はじめる」を押してください(声と音を出す準備です。それまで「撮影する」は押せません)" : state.profile?.ok ? ($("auto").checked ? "横顔になっています。そのまま動かないでください(自動で撮ります)" : "横顔になっています。「撮影する」を押してください") : state.profile?.message || "カメラに真横を向けて、点線の形に合わせてください");
}

// ---- つなぎ ----
$("shoot").addEventListener("click", startShoot);
$("auto").checked = new URLSearchParams(location.search).get("auto") !== "0";   // ?auto=0 は、自動撮影を切って始める
$("auto").addEventListener("change", () => { state.hold = null; showChecks(); });
for (const type of ["pointerdown", "touchend", "click"]) document.addEventListener(type, readyAudio);
// 声のテスト: 押すと、録音の声と、端末の読み上げを、順に試す。始まったか・長さ・エラーを画面に出す(聞こえない時の切り分け用)
function testSpeech(report) {
  const tts = window.speechSynthesis;
  if (!tts || typeof SpeechSynthesisUtterance === "undefined") return report("端末の読み上げ: 使えません");
  const voices = tts.getVoices?.() || [], head = "端末の読み上げ: 声 全" + voices.length + "個(日本語 " + voices.filter((v) => /^ja/i.test(v.lang)).length + "個)。";
  const u = new SpeechSynthesisUtterance(READY), t0 = performance.now(), sec = () => (performance.now() - t0) / 1000;
  let started = null;
  u.lang = "ja-JP"; u.rate = 1.2; u.volume = 1;
  u.onstart = () => { started = sec(); report(head + "読み上げが始まりました(" + started.toFixed(1) + "秒後)。聞こえていますか"); };
  u.onend = () => report(head + (started === null ? "読み上げは、音が出ないまま終わりました。" : "読み上げに " + (sec() - started).toFixed(1) + " 秒かかりました。") + "聞こえなければ、マナーモードと音量を確かめてください");
  u.onerror = (e) => report(head + "エラー: " + e.error);
  report(head + "読み上げを依頼しました…");
  try { if (tts.speaking || tts.pending) tts.cancel(); tts.speak(u); } catch (e) { report(head + "エラー: " + e.message); }
  setTimeout(() => { if (started === null && /依頼しました/.test($("voiceInfo").textContent)) report(head + "3秒たっても始まりません。マナーモードと音量を確かめて、もう一度押してください"); }, 3000);
}
$("voiceTest").addEventListener("click", () => {
  readyAudio();
  const lines = ["録音の声: 再生を依頼しました…", ""], show = () => setText("voiceInfo", lines.join("\n").trim());
  const a = clipPlayer("ready"), ac = new AbortController(), once = { once: true, signal: ac.signal };
  let nextDone = false;
  const next = () => { if (nextDone) return; nextDone = true; ac.abort(); testSpeech((t) => { lines[1] = t; show(); }); };
  a.addEventListener("playing", () => { lines[0] = "録音の声: 再生が始まりました(長さ " + a.duration.toFixed(1) + " 秒)。聞こえていますか"; show(); }, once);
  a.addEventListener("ended", () => { lines[0] += "。終わりました"; show(); next(); }, once);
  a.addEventListener("error", () => { lines[0] = "録音の声: ファイルを読み込めません"; show(); next(); }, once);
  show();
  const src = playBuffer("ready");
  if (src) {
    lines[0] = "録音の声: 再生が始まりました(長さ " + buffers.ready.duration.toFixed(1) + " 秒)。聞こえていますか"; show();
    src.addEventListener("ended", () => { lines[0] += "。終わりました"; show(); next(); });
    return;
  }
  try { const r = startClip(a); r?.catch?.((e) => { lines[0] = "録音の声: 再生できません(" + e.name + ")。画面をタップしてから、もう一度押してください"; show(); next(); }); }
  catch (e) { lines[0] = "録音の声: エラー " + e.message; show(); next(); }
});
$("pose").addEventListener("change", showPose);
$("cancel").addEventListener("click", () => backToLive("中止しました"));
$("again").addEventListener("click", () => backToLive());
$("save").addEventListener("click", savePhoto);
$("flip").addEventListener("click", () => { state.facingMode = state.facingMode === "user" ? "environment" : "user"; state.autoFacing = null; state.profile = null; state.hold = null; state.poseRaw = null; state.posePoints = []; showChecks(); showPose(); startCamera(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && state.phase === "count") backToLive("画面が隠れたので、中止しました"); });
window.__neck = () => ({
  poseReady: !!state.pose, buffers: Object.keys(buffers).length, tapped: !!state.tapped, pose: state.posePoints.map((p) => ({ i: p.i, name: p.name, x: p.x, y: p.y, v: p.v, shown: p.shown })),
  phase: state.phase, shutters: state.shutters || 0, ready: !!state.segment, faceReady: !!state.face, autoFacing: state.autoFacing,
  profile: state.profile && { ok: state.profile.ok, facing: state.profile.facing, checks: state.profile.checks.map((c) => ({ id: c.id, ok: c.ok, value: c.value })) }, facingMode: state.facingMode, imageFacing: imageFacing(),
  result: state.result && JSON.parse(JSON.stringify(state.result)), region: state.region && { y0: state.region.y0, y1: state.region.y1, from: state.region.from, to: state.region.to },
});
$("version").textContent = "版: " + VERSION;   // 判定が始まると、1回の判定にかかる時間も出す(遅い端末の確認用)
showStatus(); updateButtons();
requestAnimationFrame(loop);
startCamera();
showPose();
loadSegmenter().then(loadFace).then(loadPose);
