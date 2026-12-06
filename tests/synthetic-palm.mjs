// テスト用：線の位置がわかっている、合成の手のひら画像
import { palmFrame, warpPalm, luminanceOf, skinMask, ridgeMap, detectLines, TEMPLATE } from '../public/palmlines.mjs';

export const W = 900, H = 1000;
// 掌の座標 (u, v) → 画像の画素：右手を正面から見た向き（人差し指側が左）
// view: 写し方（sx, sy: 掌の座標1あたりの画素、ox, oy: 原点の位置）。拡大撮影は sx, sy を大きくする
export const NORMAL = { sx: 420, sy: 520, ox: 250, oy: 260 };
const toImgOf = (view) => (u, v) => [view.ox + view.sx * u, view.oy + view.sy * v];

// 本物の線の形（各線の典型的な通り道）
export const TRUE = {
  heart_line: (t) => { const u = 0.95 - 0.8 * t; return [u, 0.16 + 0.1 * u - 0.05 * Math.sin(Math.PI * t)]; },
  head_line: (t) => { const u = 0.06 + 0.78 * t; return [u, 0.3 + 0.2 * u]; },
  life_line: (t) => { const v = 0.24 + 0.68 * t; return [0.04 + 0.34 * Math.sqrt((v - 0.2) / 0.75), v]; },
};

function rng(seed) { let a = seed; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }

// gaps: { 線: [[t0, t1], ...] } その区間を描かない（途中で途切れた線）
// fragments: [線, ...] 短い線が少しずつずれて連なる形で描く（細かな線の集まり）
export function makeImage({ lines = Object.keys(TRUE), seed = 1, depth = 42, noise = 14, view = NORMAL, gaps = {}, fragments = [], extra = {}, edgeU = null } = {}) {
  const SHAPES = { ...TRUE, ...extra };
  const toImg = toImgOf(view);
  const zoom = view.sx / NORMAL.sx;
  const R = Math.ceil(12 * zoom), s2 = 16 * zoom * zoom;
  const rand = rng(seed);
  const data = new Uint8ClampedArray(W * H * 4);
  const shade = new Float32Array(W * H);
  // 肌のきめ（細かなノイズ）と、ゆるやかな明るさのむら
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) shade[y * W + x] = (rand() - 0.5) * noise + 10 * Math.sin(x / 210) * Math.cos(y / 260);
  // 線：太さ σ≈4px の暗いしわ
  for (const key of [...lines, ...Object.keys(extra)]) {
    const N = 600 * zoom;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      if ((gaps[key] || []).some(([a, b]) => t >= a && t <= b)) continue;
      let [cx, cy] = toImg(...SHAPES[key](t));
      if (fragments.includes(key)) {
        // 14本の短い線。1本おきに横へ約4画素ずらし、線と線のあいだに小さなすき間
        const seg = Math.floor(t * 14), frac = t * 14 - seg;
        if (frac > 0.82) continue;
        const [nx, ny] = toImg(...SHAPES[key](Math.min(1, t + 0.002)));
        const tx = nx - cx, ty = ny - cy, tl = Math.hypot(tx, ty) || 1;
        const off = (seg % 2 ? 4 : -4) * zoom;
        cx += (-ty / tl) * off; cy += (tx / tl) * off;
      }
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const x = Math.round(cx) + dx, y = Math.round(cy) + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        shade[y * W + x] = Math.min(shade[y * W + x], -depth * Math.exp(-d2 / (2 * s2)));
      }
    }
  }
  // edgeU: 人差し指側の掌のふち。それより外（u が小さい側）は肌でない背景にする
  const bg = new Uint8Array(W * H);
  if (edgeU != null) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - view.ox) / view.sx < edgeU) bg[y * W + x] = 1;
  for (let i = 0; i < W * H; i++) {
    if (bg[i]) { data[i * 4] = 60; data[i * 4 + 1] = 70; data[i * 4 + 2] = 92; data[i * 4 + 3] = 255; continue; }
    const s = shade[i];
    data[i * 4] = 222 + s; data[i * 4 + 1] = 176 + s * 0.9; data[i * 4 + 2] = 152 + s * 0.85; data[i * 4 + 3] = 255;
  }
  return { data, width: W, height: H };
}

function landmarks(view = NORMAL) {
  const toImg = toImgOf(view);
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  for (const [id, [u, v]] of Object.entries(TEMPLATE)) { const [x, y] = toImg(u, v); lm[id] = { x: x / W, y: y / H }; }
  return lm;
}

export function mapOf(image, view = NORMAL) {
  const frame = palmFrame(landmarks(view), W, H);
  const palm = warpPalm(image, frame);
  return ridgeMap(luminanceOf(palm), skinMask(palm));
}

export function analyze(image, view = NORMAL) {
  return detectLines(mapOf(image, view));
}

