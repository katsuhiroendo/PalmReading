// てのひら日和 ― 手の検出（MediaPipe）と、掌画像の切り出し・撮影品質の判定
import { palmFrame, warpPalm, luminanceOf, skinMask, ridgeMap, sharpnessOf, exposureOf, creaseRidge, S } from './palmlines.mjs';
import { captureChecks } from './missions.mjs';

/** 掌の明るさの傾き：親指側→小指側（gradU）、指の付け根→手首（gradV）。平均に対する比 */
function lightGradient(lum, mask) {
  const sum = [0, 0, 0, 0], cnt = [0, 0, 0, 0];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    if (!mask[i]) continue;
    const side = x < S / 2 ? 0 : 1, half = y < S / 2 ? 2 : 3;
    sum[side] += lum[i]; cnt[side]++; sum[half] += lum[i]; cnt[half]++;
  }
  const m = (k) => (cnt[k] ? sum[k] / cnt[k] : 0);
  const all = (sum[0] + sum[1]) / Math.max(1, cnt[0] + cnt[1]) || 1;
  return { gradU: (m(1) - m(0)) / all, gradV: (m(3) - m(2)) / all };
}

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

/** 画像のまわりに灰色の余白を足す（手首や親指のつけ根が画面のふちで切れていると、手の検出に失敗しやすいため） */
function padCanvas(canvas, pad) {
  const px = Math.round(canvas.width * pad), py = Math.round(canvas.height * pad);
  const c = document.createElement('canvas');
  c.width = canvas.width + 2 * px; c.height = canvas.height + 2 * py;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(canvas, px, py);
  return { canvas: c, px, py };
}

/**
 * inspect と同じ。ただし手が見つからなければ、余白を足した画像でもう一度探す
 * （実写で、手首・親指のつけ根が切れた近い写真は、15%の余白で見つかるようになった）。
 * 余白を足したときは r.offset に余白の画素数、r.baseWidth に元の幅を入れる（画面に重ねて描くとき用）
 */
export function inspectRobust(canvas, model, expectedHand, opts = {}, pads = [0.15, 0.1, 0.2]) {
  const r = inspect(canvas, model, expectedHand, opts);
  if (r.landmarks) return r;
  for (const pad of pads) {
    const p = padCanvas(canvas, pad);
    const r2 = inspect(p.canvas, model, expectedHand, opts);
    if (!r2.landmarks) continue;
    r2.offset = { x: p.px, y: p.py };
    r2.baseWidth = canvas.width;
    // 静止の判定などに使う骨格点は、元の画像の座標に戻す
    r2.landmarks = r2.landmarks.map((l) => ({ ...l, x: (l.x * p.canvas.width - p.px) / canvas.width, y: (l.y * p.canvas.height - p.py) / canvas.height }));
    return r2;
  }
  return r;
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
export function inspect(canvas, model, expectedHand, { full = false, mission = null, baseline = null } = {}) {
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
  // 角度：手首が下、中指が上、掌がカメラに正対
  const tilt = Math.atan2(landmarks[9].x * W - landmarks[0].x * W, landmarks[0].y * H - landmarks[9].y * H) * 180 / Math.PI;
  const ratio = frame.palmWidth / frame.palmHeight;
  out.tilt = tilt; out.fill = fill;

  // 明るさ・ピントは掌の部分だけで測る
  const image = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H);
  const palm = warpPalm(image, frame);
  const lum = luminanceOf(palm);
  const mask = skinMask(palm);
  const exp = exposureOf(lum, mask);
  const sharp = sharpnessOf(lum, mask);
  const { gradU, gradV } = lightGradient(lum, mask);
  // 追加撮影で大きく写す部位の、画像上の範囲
  let regionBox = [0, 0, W, H];
  if (mission?.keep || mission?.region) {
    const [u0, v0, u1, v1] = mission.keep || mission.region;
    const pts = [[u0, v0], [u1, v0], [u0, v1], [u1, v1]].map(([u, v]) => frame.map(u, v));
    regionBox = [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
  }
  const metrics = { W, H, fill, insideFrame, edgeTooClose, tilt, residual: frame.residual, ratio, regionBox, gradU, gradV, exposure: exp };
  const cc = captureChecks(metrics, mission, baseline);
  checks.size = cc.size; checks.angle = cc.angle; checks.light = cc.light;
  checks.focus = sharp >= THRESHOLDS.sharp;
  out.metrics = { ...metrics, cover: cc.cover, tiltAmount: cc.tiltAmount, gradient: cc.gradient };
  out.quality = { brightness: Math.round(exp.mean), clipped: exp.clipped, sharpness: sharp, skin: exp.area, fill, residual: frame.residual, ratio };
  out.message = !checks.hand ? `${expectedHand === 'RIGHT' ? '右手' : '左手'}の手のひらをカメラに向けてください`
    : cc.message ?? (!checks.focus ? 'ピントを合わせています。手を止めてください' : 'そのまま動かさないでください');
  out.ok = Object.values(checks).every(Boolean);
  if (full) {
    out.palm = { lum, mask, rgb: palm };
    // しわが最も際立つモノクロ変換を、写真ごとに選んで稜線を求める
    const cr = creaseRidge(palm, mask);
    out.ridge = cr.map;
    out.channel = cr.channel;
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
