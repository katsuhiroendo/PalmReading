import { SIZE, palmGeometry } from "./trace.mjs";

export const luminance = (r, g, b) => 0.213 * r + 0.715 * g + 0.072 * b;

export function balancePalmContrast(gray, sortedSamples) {
  const low = sortedSamples[Math.floor(sortedSamples.length * 0.10)];
  const high = sortedSamples[Math.floor(sortedSamples.length * 0.90)];
  const span = high - low;
  if (span < 10 || span >= 44) return gray;
  const midpoint = (low + high) / 2;
  const gain = Math.min(1.45, 44 / span);
  return gray.map(value => Math.max(0, Math.min(255, midpoint + (value - midpoint) * gain)));
}

let pendingModel;
export function loadModel() {
  pendingModel ??= (async () => {
    const { FilesetResolver, HandLandmarker } = await import("./model/vision_bundle.mjs");
    const files = await FilesetResolver.forVisionTasks("./model/wasm");
    return HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "./model/hand_landmarker.task", delegate: "CPU" },
      runningMode: "IMAGE", numHands: 2,
    });
  })().catch(error => {
    pendingModel = null;
    console.error(error);
    throw new Error("手の検出モデルを読み込めません。セットアップ後にもう一度お試しください。");
  });
  return pendingModel;
}

export function snapshot(source, width, height) {
  const ratio = Math.min(1, 1600 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function inspect(canvas, model, expectedHand, detailOf) {
  const result = model.detect(canvas);
  if (result.landmarks.length !== 1) {
    throw new Error(result.landmarks.length ? "片手だけを枠内に入れてください。" :
      "手を認識できませんでした。指先から手首まで入れてください。");
  }
  const landmarks = result.landmarks[0];
  const geometry = palmGeometry(landmarks, canvas.width, canvas.height);
  if (expectedHand && geometry.facingHand !== expectedHand) {
    throw new Error(`撮影欄は${expectedHand === "RIGHT" ? "右手" : "左手"}です。手を替え、手のひらをカメラに向けてください。`);
  }
  if (geometry.palmWidth < 105 || geometry.palmHeight < 105) {
    throw new Error("手が小さく写っています。ピントが合う範囲で近づけてください。");
  }
  const anchors = detailOf ? [0, 5, 9, 13, 17] : [0, 4, 8, 12, 16, 20];
  if (anchors.some(index => {
    const {x, y} = landmarks[index];
    return x < 0.012 || x > 0.988 || y < 0.012 || y > 0.988;
  })) throw new Error(detailOf ? "指の付け根から手首まで、掌全体を画面に収めてください。" :
    "すべての指先と手首が写るように撮影してください。");
  if (detailOf) {
    const corners = [[0.03, 0.05], [0.97, 0.05], [0.03, 0.94], [0.97, 0.94]];
    if (corners.some(([x, y]) => {
      const [px, py] = geometry.map(x, y);
      return px < 2 || px > canvas.width - 3 || py < 2 || py > canvas.height - 3;
    })) throw new Error("掌の両端と手首が入るよう、少し手を離してください。");
    const areaRatio = (size, image) => size.palmWidth * size.palmHeight / (image.width * image.height);
    if (areaRatio(geometry, canvas) < areaRatio(detailOf.geometry, detailOf.canvas) * 1.20) {
      throw new Error("先ほどより掌が大きく写るよう、ピントが合う範囲で近づけてください。");
    }
  }
  const image = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  const sample = (x, y) => {
    const index = (y * canvas.width + x) * 4;
    return luminance(image.data[index], image.data[index + 1], image.data[index + 2]);
  };
  const gray = new Float32Array(SIZE * SIZE);
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const [x, y] = geometry.map(col / (SIZE - 1), row / (SIZE - 1));
      const ix = Math.max(0, Math.min(canvas.width - 2, Math.floor(x)));
      const iy = Math.max(0, Math.min(canvas.height - 2, Math.floor(y)));
      const fx = Math.max(0, Math.min(1, x - ix));
      const fy = Math.max(0, Math.min(1, y - iy));
      gray[row * SIZE + col] = (1 - fy) * ((1 - fx) * sample(ix, iy) + fx * sample(ix + 1, iy)) +
        fy * ((1 - fx) * sample(ix, iy + 1) + fx * sample(ix + 1, iy + 1));
    }
  }
  let total = 0;
  let clipped = 0;
  const samples = [];
  for (let y = 32; y < 95; y++) {
    for (let x = 34; x < 87; x++) {
      const value = gray[y * SIZE + x];
      total += value;
      clipped += Number(value <= 10 || value >= 246);
      samples.push(value);
    }
  }
  if (total / samples.length < 28 || clipped / samples.length > 0.24) {
    throw new Error("掌の線が見えるよう、正面からやわらかい光を当ててください。");
  }
  return { canvas, geometry, gray: balancePalmContrast(gray, samples.sort((a, b) => a - b)), landmarks };
}
