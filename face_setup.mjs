// face_setup.mjs — MediaPipe(顔の点を見つける部品)の準備。app.js からは createFaceLandmarker() を呼ぶだけ。
import { FaceLandmarker, FilesetResolver } from "./lib/mediapipe/vision_bundle.mjs";

const WASM_DIR = "./lib/mediapipe/wasm";
const MODEL_PATH = "./models/face_landmarker.task";

export async function createFaceLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
  // モデルは中身(バイト列)で渡す(日本語を含むフォルダでも開けるように)
  const response = await fetch(MODEL_PATH);
  if (!response.ok) throw new Error("モデルが読めません(" + response.status + ")");
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: new Uint8Array(await response.arrayBuffer()) },
    runningMode: "VIDEO",
    numFaces: 1,
  });
}
