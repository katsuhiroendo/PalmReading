// テスト用：線の位置がわかっている、合成の手のひら画像
import { palmFrame, warpPalm, luminanceOf, skinMask, ridgeMap, detectLines, TEMPLATE } from '../public/palmlines.mjs';

export const W = 900, H = 1000;
// 掌の座標 (u, v) → 画像の画素：右手を正面から見た向き（人差し指側が左）
const toImg = (u, v) => [250 + 420 * u, 260 + 520 * v];

// 本物の線の形（各線の典型的な通り道）
export const TRUE = {
  heart_line: (t) => { const u = 0.95 - 0.8 * t; return [u, 0.16 + 0.1 * u - 0.05 * Math.sin(Math.PI * t)]; },
  head_line: (t) => { const u = 0.06 + 0.78 * t; return [u, 0.3 + 0.2 * u]; },
  life_line: (t) => { const v = 0.24 + 0.68 * t; return [0.04 + 0.34 * Math.sqrt((v - 0.2) / 0.75), v]; },
};

function rng(seed) { let a = seed; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }

export function makeImage({ lines = Object.keys(TRUE), seed = 1, depth = 42 } = {}) {
  const rand = rng(seed);
  const data = new Uint8ClampedArray(W * H * 4);
  const shade = new Float32Array(W * H);
  // 肌のきめ（細かなノイズ）と、ゆるやかな明るさのむら
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) shade[y * W + x] = (rand() - 0.5) * 14 + 10 * Math.sin(x / 210) * Math.cos(y / 260);
  // 線：太さ σ≈4px の暗いしわ
  for (const key of lines) {
    for (let k = 0; k <= 600; k++) {
      const [cx, cy] = toImg(...TRUE[key](k / 600));
      for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) {
        const x = Math.round(cx) + dx, y = Math.round(cy) + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        shade[y * W + x] = Math.min(shade[y * W + x], -depth * Math.exp(-d2 / (2 * 16)));
      }
    }
  }
  for (let i = 0; i < W * H; i++) {
    const s = shade[i];
    data[i * 4] = 222 + s; data[i * 4 + 1] = 176 + s * 0.9; data[i * 4 + 2] = 152 + s * 0.85; data[i * 4 + 3] = 255;
  }
  return { data, width: W, height: H };
}

function landmarks() {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  for (const [id, [u, v]] of Object.entries(TEMPLATE)) { const [x, y] = toImg(u, v); lm[id] = { x: x / W, y: y / H }; }
  return lm;
}

export function mapOf(image) {
  const frame = palmFrame(landmarks(), W, H);
  const palm = warpPalm(image, frame);
  return ridgeMap(luminanceOf(palm), skinMask(palm));
}

export function analyze(image) {
  return detectLines(mapOf(image));
}

