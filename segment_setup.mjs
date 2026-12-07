// segment_setup.mjs — MediaPipe の「人と背景を切り分ける部品」の準備(静止画用)。
// 返り値は (canvas) => { data, w, h } | null。data は、画素ごとの確からしさ(0〜1)。
import { ImageSegmenter, FilesetResolver } from "./lib/mediapipe/vision_bundle.mjs";

const WASM_DIR = "./lib/mediapipe/wasm";
const MODEL_PATH = "./models/selfie_segmenter/selfie_segmenter_landscape.tflite";

export async function createSegmenter() {
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
  const response = await fetch(MODEL_PATH);
  if (!response.ok) throw new Error("モデルが読めません(" + response.status + ")");
  const segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: new Uint8Array(await response.arrayBuffer()) },
    runningMode: "IMAGE",
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
  return (canvas) => {
    let out = null;
    segmenter.segment(canvas, (result) => {
      const masks = result.confidenceMasks, mask = masks?.[masks.length - 1];
      if (mask) out = { data: Float32Array.from(mask.getAsFloat32Array()), w: mask.width, h: mask.height };
    });
    return out;
  };
}
