// てのひら日和 ― 手の検出（MediaPipe）と、掌画像の切り出し・撮影品質の判定
import { palmFrame, warpPalm, luminanceOf, skinMask, ridgeMap, sharpnessOf, exposureOf } from './palmlines.mjs';

let pendingModel;
/** MediaPipe Hand Landmarker を読み込む（public/model に置いたファイルを使う） */
export function loadModel() {
  pendingModel ??= (async () => {
    const { FilesetResolver, HandLandmarker } = await import('./model/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks('./model/wasm');
    return HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: './model/hand_landmarker.task', delegate: 'CPU' },
      runningMode: 'IMAGE', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5,
    });
  })().catch((error) => {
    pendingModel = null;
    console.error(error);
    throw new Error('手の検出モデルを読み込めませんでした。通信状況を確かめて、もう一度お試しください。');
  });
  return pendingModel;
}

/** 動画・画像をキャンバスに写す（長辺 max 画素まで） */
export function snapshot(source, width, height, max = 1600) {
  const ratio = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const THRESHOLDS = {
  sharp: 9,          // ラプラシアン分散（正規化した掌画像）
  brightLow: 85, brightHigh: 225, clipped: 0.06,
  palmFill: 0.3,     // 掌の高さ ÷ 画像の短辺
  residual: 0.075,   // ランドマークのあてはめ誤差（掌が傾いている・指が閉じている）
};

/**
 * 1枚の画像を調べる。
 * 返り値: { ok, checks:{hand,size,angle,light,focus}, message, frame, landmarks, canvas, palm? }
 * full=true のときは掌画像と稜線マップまで計算する
 */
export function inspect(canvas, model, expectedHand, { full = false } = {}) {
  const result = model.detect(canvas);
  const checks = { hand: false, size: false, angle: false, light: false, focus: false };
  const out = { ok: false, checks, canvas };
  if (result.landmarks.length === 0) return { ...out, message: '手のひらを画面の中央に向けてください' };
  if (result.landmarks.length > 1) return { ...out, message: '片手だけを写してください' };
  const landmarks = result.landmarks[0];
  out.landmarks = landmarks;
  const W = canvas.width, H = canvas.height;
  const frame = palmFrame(landmarks, W, H);
  if (!frame) return { ...out, message: '手のひらを画面の中央に向けてください' };
  out.frame = frame;
  // 写っている手：掌をカメラに向けた左手は、正面から見ると親指が画像の左（人差し指→小指が右向き）
  const facing = frame.mirrored ? 'RIGHT' : 'LEFT';
  out.facing = facing;
  checks.hand = !expectedHand || facing === expectedHand;
  // 大きさ・はみ出し
  const fill = frame.palmHeight / Math.min(W, H);
  const keyPts = [0, 1, 2, 5, 9, 13, 17].map((i) => landmarks[i]);
  const insideFrame = keyPts.every((p) => p.x > 0.02 && p.x < 0.98 && p.y > 0.02 && p.y < 0.98);
  const edgeTooClose = [[1.02, 0.4], [-0.06, 0.45], [0.5, 1.02]].some(([u, v]) => {
    const [x, y] = frame.map(u, v);
    return x < 0 || y < 0 || x > W || y > H;
  });
  checks.size = fill >= THRESHOLDS.palmFill && insideFrame && !edgeTooClose;
  // 角度：手首が下、中指が上（±35°）、掌がカメラに正対
  const tilt = Math.atan2(landmarks[9].x * W - landmarks[0].x * W, landmarks[0].y * H - landmarks[9].y * H) * 180 / Math.PI;
  const ratio = frame.palmWidth / frame.palmHeight;
  checks.angle = Math.abs(tilt) <= 35 && frame.residual <= THRESHOLDS.residual && ratio > 0.62;
  out.tilt = tilt; out.fill = fill;

  // 明るさ・ピントは掌の部分だけで測る
  const image = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H);
  const palm = warpPalm(image, frame);
  const lum = luminanceOf(palm);
  const mask = skinMask(palm);
  const exp = exposureOf(lum, mask);
  const sharp = sharpnessOf(lum, mask);
  checks.light = exp.area > 0.18 && exp.mean >= THRESHOLDS.brightLow && exp.mean <= THRESHOLDS.brightHigh && exp.clipped <= THRESHOLDS.clipped;
  // 掌が小さく写っていると拡大でぼやけるので、ピントの判定にも大きさが効く
  checks.focus = sharp >= THRESHOLDS.sharp;
  out.quality = { brightness: Math.round(exp.mean), clipped: exp.clipped, sharpness: sharp, skin: exp.area, fill, residual: frame.residual };
  out.message = !checks.hand ? `${expectedHand === 'RIGHT' ? '右手' : '左手'}の手のひらをカメラに向けてください`
    : !checks.size ? (fill < THRESHOLDS.palmFill ? 'もう少し手を近づけてください' : '手首と指の付け根まで画面に入れてください')
    : !checks.angle ? (Math.abs(tilt) > 35 ? '指先を上に向けてください' : '手のひらをまっすぐカメラに向け、指を軽く開いてください')
    : !checks.light ? (exp.area <= 0.18 ? '手のひらが見えるよう、明るい場所で撮影してください' : exp.mean < THRESHOLDS.brightLow ? 'もう少し明るい場所へ' : '光が強すぎます。窓から少し離れてください')
    : !checks.focus ? 'ピントを合わせています。手を止めてください'
    : 'そのまま動かさないでください';
  out.ok = Object.values(checks).every(Boolean);
  if (full) {
    out.palm = { lum, mask, rgb: palm };
    out.ridge = ridgeMap(lum, mask);
    out.sharpness = sharp;
  }
  return out;
}

/** 掌画像（正規化座標）を表示用のキャンバスにする */
export function palmCanvas(palm, size = 240) {
  const { r, g, b, inside } = palm.rgb;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    img.data[o] = r[i]; img.data[o + 1] = g[i]; img.data[o + 2] = b[i]; img.data[o + 3] = inside[i] ? 255 : 0;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
