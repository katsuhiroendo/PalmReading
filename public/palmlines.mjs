// てのひら日和 ― 掌線検出エンジン（ランドマーク基準の掌座標 × 多重スケール・ヘッセ稜線 × 向き付き動的計画法）
//
// 1. MediaPipe の5点（手首・人差し指〜小指の付け根）から最小二乗でアフィン変換を求め、
//    掌を「人差し指側 u=0 → 小指側 u=1、指の付け根 v=0 → 手首 v=1」の正規化座標に写します。
//    左右の手や鏡像はこの変換で自動的にそろいます。
// 2. 掌の中央の肌色から肌マスクを作り、背景や袖、掌の輪郭を除外します。
// 3. 対数輝度の陰影を平らにしたあと、複数のスケールでヘッセ行列の固有値を求め、
//    「両側より暗い谷」の強さと線の向きを画素ごとに推定します（Frangi 型の稜線検出）。
// 4. 各掌線の解剖学的な通り道（帯）の中で、稜線の強さ・線の向きとの一致・なめらかさを
//    同時に評価する動的計画法（局所アラインメント）で、最も確からしい一本を取り出します。
//    始点と終点は固定せず、証拠の弱い端は自動的に切り落とすので、線の長さが測定値になります。
// 5. 連写した複数枚は稜線マップの段階で重み付き平均し、ノイズを抑えます。
// すべて純粋な関数で、ブラウザでも Node.js でも動きます。

export const S = 240;                       // 正規化した掌画像の一辺（画素）
export const U0 = -0.1, U1 = 1.1, V0 = -0.12, V1 = 1.08;
const PX = (S - 1) / (U1 - U0);             // 正規化座標 1 あたりの画素数
export const toPxU = (u) => (u - U0) * PX;
export const toPxV = (v) => (v - V0) * PX;
export const fromPx = (x, y) => [U0 + x / PX, V0 + y / PX];

// 正規化座標でのランドマークの基準位置（0 手首, 5 人差し指, 9 中指, 13 薬指, 17 小指の付け根）
export const TEMPLATE = { 0: [0.47, 1.0], 5: [0.1, 0.0], 9: [0.36, -0.02], 13: [0.61, 0.0], 17: [0.84, 0.06] };

export const LINE_KEYS = ['heart_line', 'head_line', 'life_line', 'fate_line', 'sun_line', 'mercury_line'];
export const PRIMARY = ['heart_line', 'head_line', 'life_line'];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v) => Number(v.toFixed(3));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

// ---------- 1. アフィン変換（最小二乗） ----------
function solve3(m, b) {
  // 3×3 の連立一次方程式（ガウスの消去法）
  const a = m.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    if (Math.abs(a[i][i]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c];
    }
  }
  return a.map((row, i) => row[3] / row[i]);
}

/** landmarks: [{x,y}]（0..1）, width/height: 画像サイズ → 正規化座標(u,v) から画像座標への写像 */
export function palmFrame(landmarks, width, height) {
  const ids = Object.keys(TEMPLATE).map(Number);
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (const id of ids) {
    const [u, v] = TEMPLATE[id];
    const x = landmarks[id].x * width, y = landmarks[id].y * height;
    const row = [u, v, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j];
      bx[i] += row[i] * x; by[i] += row[i] * y;
    }
  }
  const ax = solve3(M, bx), ay = solve3(M, by);
  if (!ax || !ay) return null;
  const map = (u, v) => [ax[0] * u + ax[1] * v + ax[2], ay[0] * u + ay[1] * v + ay[2]];
  // 当てはめの誤差（掌の大きさに対する比）。手が強く傾いている・握っている場合に大きくなる
  const scale = Math.hypot(ax[0], ay[0]) || 1;
  const residual = mean(ids.map((id) => {
    const [px, py] = map(...TEMPLATE[id]);
    return Math.hypot(px - landmarks[id].x * width, py - landmarks[id].y * height);
  })) / scale;
  const det = ax[0] * ay[1] - ax[1] * ay[0];
  // 画像上で人差し指→小指が右向きなら、親指が左（＝カメラに掌を向けた右手、または手の甲を向けた左手）
  return {
    map, residual,
    palmWidth: Math.hypot(ax[0], ay[0]), palmHeight: Math.hypot(ax[1], ay[1]),
    mirrored: det < 0,
  };
}

/** RGBA 画像（{data,width,height}）を正規化座標の S×S 画像に写す（双一次補間） */
export function warpPalm(image, frame) {
  const { data, width, height } = image;
  const n = S * S;
  const r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), inside = new Uint8Array(n);
  // 近づけて撮るほど、正規化画像の1画素に元画像の多くの画素が入る。
  // 1点だけ拾うとしわがちらつくので、k×k 点の平均をとる（クローズアップの解像度を活かす）
  const k = Math.max(1, Math.min(4, Math.round(Math.max(frame.palmWidth, frame.palmHeight) / PX)));
  const offs = Array.from({ length: k }, (_, a) => ((a + 0.5) / k - 0.5) / PX);
  const sample = (px, py, out) => {
    const ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy;
    const o00 = (iy * width + ix) * 4, o10 = o00 + 4, o01 = o00 + width * 4, o11 = o01 + 4;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    out[0] += data[o00] * w00 + data[o10] * w10 + data[o01] * w01 + data[o11] * w11;
    out[1] += data[o00 + 1] * w00 + data[o10 + 1] * w10 + data[o01 + 1] * w01 + data[o11 + 1] * w11;
    out[2] += data[o00 + 2] * w00 + data[o10 + 2] * w10 + data[o01 + 2] * w01 + data[o11 + 2] * w11;
  };
  const acc = [0, 0, 0];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const [u, v] = fromPx(x, y);
      const [cx, cy] = frame.map(u, v);
      const i = y * S + x;
      if (cx < 0 || cy < 0 || cx > width - 1.001 || cy > height - 1.001) continue;
      inside[i] = 1;
      acc[0] = acc[1] = acc[2] = 0;
      let c = 0;
      for (const du of offs) for (const dv of offs) {
        const [px, py] = k === 1 ? [cx, cy] : frame.map(u + du, v + dv);
        if (px < 0 || py < 0 || px > width - 1.001 || py > height - 1.001) continue;
        sample(px, py, acc); c++;
      }
      r[i] = acc[0] / c; g[i] = acc[1] / c; b[i] = acc[2] / c;
    }
  }
  return { r, g, b, inside };
}


// ---------- 2. 肌マスク ----------
// 掌の輪郭の目安（正規化座標）。指の付け根のしわと手首のしわは含めない
const OUTLINE = [[0.06, 0.0], [0.5, -0.01], [0.86, 0.07], [0.99, 0.22], [1.0, 0.55], [0.93, 0.85], [0.78, 0.97],
  [0.25, 0.97], [0.12, 0.85], [0.02, 0.62], [-0.04, 0.38], [-0.03, 0.2]];

function insidePolygon(u, v, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > v) !== (yj > v) && u < ((xj - xi) * (v - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function luminanceOf(palm) {
  const n = S * S, lum = new Float32Array(n);
  // 掌線は緑の光で最もよく見えるため、緑をやや重くした輝度を使う
  for (let i = 0; i < n; i++) lum[i] = 0.25 * palm.r[i] + 0.62 * palm.g[i] + 0.13 * palm.b[i];
  return lum;
}

// ---------- しわが最も際立つモノクロ変換を写真ごとに選ぶ ----------
// 掌のしわは血色（ヘモグロビン）の影で見えるため、赤ではほとんど見えず、緑・青で濃く見える。
// ただしスマートフォンの青チャンネルは暗いとノイズが多い。そこで候補ごとに稜線マップを作り、
// 「強いしわ（上位1%）÷ 地肌のきめ（75パーセンタイル）」が最も大きい変換を使う（ノイズが多いと分母が増えて選ばれない）
export const GRAY_CANDIDATES = {
  luma: [0.25, 0.62, 0.13],      // 緑寄りの輝度
  greenBlue: [0.1, 0.45, 0.45],  // 緑と青
  blue: [0.05, 0.25, 0.7],       // 青寄り
};

function grayOf(palm, w) {
  const n = S * S, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = w[0] * palm.r[i] + w[1] * palm.g[i] + w[2] * palm.b[i];
  return out;
}

function creaseScore(map) {
  const vals = [];
  for (let i = 0; i < map.contrast.length; i += 2) if (map.mask[i]) vals.push(map.contrast[i]);
  if (vals.length < 50) return 0;
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length * 0.99)] / Math.max(vals[Math.floor(vals.length * 0.75)], 1e-6);
}

/** 写真ごとに最適なモノクロ変換で稜線マップを作る。返り値 { map, channel, scores } */
export function creaseRidge(palm, mask) {
  let best = null;
  const scores = {};
  for (const [name, w] of Object.entries(GRAY_CANDIDATES)) {
    const map = ridgeMap(grayOf(palm, w), mask);
    const score = creaseScore(map);
    scores[name] = Math.round(score * 100) / 100;
    if (!best || score > best.score) best = { map, channel: name, score };
  }
  return { map: best.map, channel: best.channel, scores };
}

export function skinMask(palm) {
  const n = S * S, mask = new Uint8Array(n);
  const ref = [];
  for (let y = Math.round(toPxV(0.4)); y < toPxV(0.72); y += 2) {
    for (let x = Math.round(toPxU(0.3)); x < toPxU(0.7); x += 2) {
      const i = y * S + x;
      if (palm.inside[i]) ref.push(i);
    }
  }
  if (ref.length < 30) return mask;
  const med = (arr) => { const s = Float32Array.from(arr).sort(); return s[s.length >> 1]; };
  const chroma = (i) => { const t = palm.r[i] + palm.g[i] + palm.b[i] + 1e-3; return [palm.r[i] / t, palm.g[i] / t]; };
  const cr = med(ref.map((i) => chroma(i)[0])), cg = med(ref.map((i) => chroma(i)[1]));
  const lum = (i) => 0.299 * palm.r[i] + 0.587 * palm.g[i] + 0.114 * palm.b[i];
  const cl = med(ref.map(lum)) + 1;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      if (!palm.inside[i]) continue;
      const [u, v] = fromPx(x, y);
      if (!insidePolygon(u, v, OUTLINE)) continue;
      const [r, g] = chroma(i);
      const dc = Math.hypot(r - cr, g - cg);
      const ratio = lum(i) / cl;
      if (dc < 0.07 && ratio > 0.35 && ratio < 1.8) mask[i] = 1;
    }
  }
  // 小さな穴を埋めてから、輪郭の近くを削る（輪郭の明暗差を掌線と取り違えないため）
  return erode(close(mask, 2), 5);
}

function dilate(mask, k) {
  let cur = mask;
  for (let t = 0; t < k; t++) {
    const out = new Uint8Array(cur.length);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x;
      out[i] = cur[i] || (x > 0 && cur[i - 1]) || (x < S - 1 && cur[i + 1]) || (y > 0 && cur[i - S]) || (y < S - 1 && cur[i + S]) ? 1 : 0;
    }
    cur = out;
  }
  return cur;
}
function erode(mask, k) {
  let cur = mask;
  for (let t = 0; t < k; t++) {
    const out = new Uint8Array(cur.length);
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      out[i] = cur[i] && cur[i - 1] && cur[i + 1] && cur[i - S] && cur[i + S] ? 1 : 0;
    }
    cur = out;
  }
  return cur;
}
function close(mask, k) { return erode(dilate(mask, k), k); }

// ---------- 3. 稜線（暗い谷）の強さと向き ----------
function blur(src, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += src[y * S + clamp(x + i, 0, S - 1)] * k[i + r];
    tmp[y * S + x] = acc;
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += tmp[clamp(y + i, 0, S - 1) * S + x] * k[i + r];
    out[y * S + x] = acc;
  }
  return out;
}

/** 肌の外側を、マスク内の値をなめらかに外挿した値で埋める（正規化畳み込み）。輪郭に段差を作らない */
function fillOutside(values, mask) {
  const w = new Float32Array(values.length), v = new Float32Array(values.length);
  let s = 0, c = 0;
  for (let i = 0; i < values.length; i++) if (mask[i]) { w[i] = 1; v[i] = values[i]; s += values[i]; c++; }
  const m = c ? s / c : 0;
  const out = Float32Array.from(values);
  let bw = blur(w, 4), bv = blur(v, 4);
  const far = blur(w, 14), farV = blur(v, 14);
  for (let i = 0; i < out.length; i++) {
    if (mask[i]) continue;
    out[i] = bw[i] > 0.05 ? bv[i] / bw[i] : far[i] > 0.01 ? farV[i] / far[i] : m;
  }
  return out;
}

export const SCALES = [1.6, 2.3, 3.2];

/** lum: 輝度（S×S）, mask: 肌マスク → { strength(相対), contrast(絶対・対数輝度), tx, ty } */
export function ridgeMap(lum, mask) {
  const n = S * S;
  const log = new Float32Array(n);
  for (let i = 0; i < n; i++) log[i] = Math.log(lum[i] + 8);
  const filled = fillOutside(log, dilate(mask, 3));
  const base = blur(filled, 11);
  const flat = new Float32Array(n);
  for (let i = 0; i < n; i++) flat[i] = filled[i] - base[i];
  const strength = new Float32Array(n), tx = new Float32Array(n), ty = new Float32Array(n);
  for (const sigma of SCALES) {
    const G = blur(flat, sigma);
    const s2 = sigma * sigma;
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      if (!mask[i]) continue;
      const xx = G[i - 1] - 2 * G[i] + G[i + 1];
      const yy = G[i - S] - 2 * G[i] + G[i + S];
      const xy = (G[i - S + 1] - G[i - S - 1] - G[i + S + 1] + G[i + S - 1]) / -4;
      const tr = xx + yy, dt = Math.sqrt((xx - yy) * (xx - yy) / 4 + xy * xy);
      const l1 = tr / 2 + dt, l2 = tr / 2 - dt; // l1 ≥ l2
      if (l1 <= 0) continue;
      // 暗い谷：横断方向の2階微分が正で大きく、線に沿う方向はほぼ 0
      const r = s2 * (l1 - 0.6 * Math.abs(l2));
      if (r > strength[i]) {
        strength[i] = r;
        // 固有値 l1 の固有ベクトル（横断方向）に直交する向き＝線の向き
        let nx = xy, ny = l1 - xx;
        if (Math.abs(nx) + Math.abs(ny) < 1e-9) { nx = l1 - yy; ny = xy; }
        if (Math.abs(nx) + Math.abs(ny) < 1e-9) { nx = 1; ny = 0; }
        const len = Math.hypot(nx, ny);
        tx[i] = -ny / len; ty[i] = nx / len;
      }
    }
  }
  // 肌の輪郭の近くは陰影の段差が残りやすいので弱める
  const e1 = erode(mask, 3), e2 = erode(mask, 7);
  for (let i = 0; i < n; i++) if (mask[i]) strength[i] *= e2[i] ? 1 : e1[i] ? 0.6 : 0.25;
  const contrast = Float32Array.from(strength);
  // 掌の中の分布で正規化（上位3%がおよそ 1）
  const vals = [];
  for (let i = 0; i < n; i += 3) if (mask[i]) vals.push(strength[i]);
  vals.sort((a, b) => a - b);
  const scale = vals.length ? Math.max(vals[Math.floor(vals.length * 0.97)], 1e-4) : 1;
  for (let i = 0; i < n; i++) strength[i] = Math.min(2, strength[i] / scale);
  return { strength, contrast, tx, ty, mask, scale };
}

/** 連写した複数の稜線マップを、写真の鮮明さで重み付けして平均する */
export function fuseRidgeMaps(maps, weights = maps.map(() => 1)) {
  if (maps.length === 1) return maps[0];
  const n = S * S;
  const strength = new Float32Array(n), contrast = new Float32Array(n), tx = new Float32Array(n), ty = new Float32Array(n);
  const mask = new Uint8Array(n);
  const wsum = weights.reduce((s, w) => s + w, 0) || 1;
  for (let i = 0; i < n; i++) {
    let votes = 0, cx = 0, cy = 0;
    maps.forEach((m, k) => {
      const w = weights[k] / wsum;
      votes += m.mask[i] ? 1 : 0;
      strength[i] += m.strength[i] * w;
      contrast[i] += m.contrast[i] * w;
      // 向きは 2倍角のベクトルで平均（180°の向きの曖昧さを打ち消す）
      const a = m.strength[i] * w;
      cx += a * (m.tx[i] * m.tx[i] - m.ty[i] * m.ty[i]);
      cy += a * 2 * m.tx[i] * m.ty[i];
    });
    mask[i] = votes * 2 > maps.length ? 1 : 0;
    const ang = Math.atan2(cy, cx) / 2;
    tx[i] = Math.cos(ang); ty[i] = Math.sin(ang);
  }
  return { strength, contrast, tx, ty, mask, scale: mean(maps.map((m) => m.scale)) };
}

// ---------- 4. 掌線の通り道と追跡 ----------
// 各線の通り道（正規化座標）。axis は追跡の軸（横向きの線は u、縦向きの線は v）、
// band(t) は軸の位置 t での [好ましい位置, 半幅]、hard は探索してよい範囲
export const CORRIDORS = {
  heart_line: { vertical: false, range: [0.1, 1.0], band: (u) => [0.15 + 0.1 * u, 0.09], hard: [-0.02, 0.4], bias: 0.34, maxStep: 1, rise: 0.14, minLen: 0.3,
    shape: { slope: [-0.15, 0.45], curve: [-1.5, 0.4], note: '小指側の端から人差し指・中指の方へ、ゆるやかに上がる弧' } },
  head_line: { vertical: false, range: [-0.04, 0.96], band: (u) => [0.3 + 0.2 * u, 0.12], hard: [0.14, 0.78], bias: 0.34, maxStep: 1, rise: 0.06, minLen: 0.3,
    shape: { slope: [-0.15, 0.9], curve: [-0.8, 0.8], note: '親指と人差し指の間から小指側へ、直線かゆるい弧' } },
  life_line: { vertical: true, range: [0.16, 1.0], band: (v) => [0.04 + 0.34 * Math.sqrt(clamp((v - 0.2) / 0.75, 0, 1)), 0.12], hard: [-0.06, 0.62], bias: 0.34, maxStep: 3, minLen: 0.3,
    shape: { slope: [-1, 2.5], curve: [-3, 0.2], note: '親指の付け根のふくらみを囲む、外側へ張り出した弧' } },
  fate_line: { vertical: true, range: [0.06, 1.0], band: (v) => [0.39 + 0.12 * v, 0.08], hard: [0.24, 0.7], bias: 0.42, maxStep: 1, minLen: 0.2,
    shape: { slope: [-0.3, 0.3], curve: [-0.4, 0.4], note: '手首側から中指へ向かう、ほぼまっすぐな縦線' } },
  sun_line: { vertical: true, range: [0.04, 0.72], band: (v) => [0.63 + 0.03 * v, 0.06], hard: [0.5, 0.8], bias: 0.42, maxStep: 1, minLen: 0.14,
    shape: { slope: [-0.25, 0.25], curve: [-0.4, 0.4], note: '薬指の下の、ほぼまっすぐな縦線' } },
  mercury_line: { vertical: true, range: [0.08, 0.88], band: (v) => [0.86 - 0.2 * v, 0.07], hard: [0.55, 0.98], bias: 0.42, maxStep: 1, minLen: 0.2,
    shape: { slope: [-0.5, 0.15], curve: [-0.5, 0.5], note: '小指の下から手首側へ下る、ほぼまっすぐな線' } },
};

/**
 * 局所アラインメント型の動的計画法。軸に沿って1画素ずつ進み、
 * 「稜線の強さ×向きの一致 − 一定の基準」を足し合わせて最大になる区間を選ぶ
 */
export function traceLine(map, spec, suppress = null) {
  const { vertical, range, band, hard, bias, maxStep, rise = 0 } = spec;
  const a0 = Math.round(vertical ? toPxV(range[0]) : toPxU(range[0]));
  const a1 = Math.round(vertical ? toPxV(range[1]) : toPxU(range[1]));
  const from = clamp(a0, 1, S - 2), to = clamp(a1, 1, S - 2);
  const len = to - from + 1;
  const crossPx = (t) => (vertical ? toPxU(t) : toPxV(t));
  const axisNorm = (a) => (vertical ? fromPx(0, a)[1] : fromPx(a, 0)[0]);
  const V = new Float32Array(len * S).fill(-Infinity);
  const P = new Int8Array(len * S).fill(-99); // -99 = その画素から開始
  const hardLo = Math.max(1, Math.ceil(crossPx(hard[0]))), hardHi = Math.min(S - 2, Math.floor(crossPx(hard[1])));
  let best = -Infinity, bestIdx = -1;
  const at = (c, a) => (vertical ? a * S + c : c * S + a);
  for (let k = 0; k < len; k++) {
    const a = from + k;
    const [pref, half] = band(axisNorm(a));
    const pc = crossPx(pref), hw = half * PX;
    for (let c = hardLo; c <= hardHi; c++) {
      const i = at(c, a);
      if (!map.mask[i]) continue;
      const off = Math.abs(c - pc);
      const corridor = off <= hw ? 0 : ((off - hw) / PX) * 6 + ((off - hw) / PX) ** 2 * 30;
      const R = suppress && suppress[i] ? 0 : map.strength[i];
      const tX = map.tx[i], tY = map.ty[i];
      const gainFor = (d) => {
        const dx = vertical ? d : 1, dy = vertical ? 1 : d;
        const al = Math.abs(tX * dx + tY * dy) / Math.hypot(dx, dy);
        return Math.min(R, 1.6) * (0.2 + 0.8 * al * al) - bias - corridor - 0.06 * Math.abs(d) - (d < 0 ? rise : 0);
      };
      let bestHere = gainFor(0), from_ = -99;
      if (k > 0) {
        for (let d = -maxStep; d <= maxStep; d++) {
          const pc_ = c - d;
          if (pc_ < hardLo || pc_ > hardHi) continue;
          const j = (k - 1) * S + pc_;
          const prev = V[j];
          if (prev === -Infinity) continue;
          const turn = P[j] === -99 ? 0 : Math.abs(d - P[j]);
          const cand = prev + gainFor(d) - 0.3 * turn;
          if (cand > bestHere) { bestHere = cand; from_ = d; }
        }
      }
      const idx = k * S + c;
      V[idx] = bestHere; P[idx] = from_;
      if (bestHere > best) { best = bestHere; bestIdx = idx; }
    }
  }
  if (bestIdx < 0 || best <= 0) return null;
  const raw = [];
  for (let idx = bestIdx; ;) {
    const k = Math.floor(idx / S), c = idx % S, a = from + k;
    raw.unshift(vertical ? [c, a] : [a, c]);
    const d = P[idx];
    if (d === -99 || k === 0) break;
    idx = (k - 1) * S + (c - d);
  }
  if (raw.length < 6) return null;
  // 粗い経路を手がかりに、線の種類ごとの形（なめらかな弧・直線）を当てはめて確定する
  const fit = fitCurve(map, spec, raw, suppress);
  if (!fit) return evaluatePath(map, smooth(raw, vertical), vertical, best);
  // 形のモデルで決めた線を、実際のしわへ寄せ、端をしわが続くところまで合わせる
  const refined = refineLine(map, spec, fit.path, suppress);
  if (!refined) return fit;
  const out = evaluatePath(map, refined, vertical, fit.score);
  out.model = fit.model; out.curvature = fit.curvature;
  return out;
}

// ---------- 形のモデル：始点と終点を結ぶなめらかな曲線（2次）または直線（1次） ----------
// 交差方向の位置を軸の位置の多項式 c0 + c1·(t−tm) + c2·(t−tm)² で表し、
// 傾き c1 と曲がり c2 を線の種類ごとの範囲に制限したうえで、曲線に沿った稜線の証拠が最大になるよう調整する。
// 線の始点と終点は、曲線に沿って証拠が続く区間（最大部分和）として決める。
const DEFAULT_SHAPE = { slope: [-3, 3], curve: [-2, 2] };

function polyfit(ts, ys, deg, tm) {
  // 重み付き最小二乗（外れ値に強い Huber 重みで2回反復）
  let w = ts.map(() => 1), c = [mean(ys), 0, 0];
  for (let it = 0; it < 3; it++) {
    const n = deg + 1, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
    ts.forEach((t, i) => {
      const x = t - tm, row = [1, x, x * x].slice(0, n);
      for (let r = 0; r < n; r++) { b[r] += w[i] * row[r] * ys[i]; for (let k = 0; k < n; k++) A[r][k] += w[i] * row[r] * row[k]; }
    });
    const sol = n === 3 ? solve3(A, b) : (() => {
      const det = A[0][0] * A[1][1] - A[0][1] * A[1][0];
      return Math.abs(det) < 1e-12 ? null : [(b[0] * A[1][1] - A[0][1] * b[1]) / det, (A[0][0] * b[1] - A[1][0] * b[0]) / det];
    })();
    if (!sol) break;
    c = [sol[0], sol[1], sol[2] || 0];
    w = ts.map((t, i) => { const x = t - tm, r = Math.abs(ys[i] - (c[0] + c[1] * x + c[2] * x * x)); return r < 0.012 ? 1 : 0.012 / r; });
  }
  return c;
}

function curveEvidence(map, spec, c, tm, suppress) {
  const { vertical, range, band, hard, bias } = spec;
  const a0 = clamp(Math.round(vertical ? toPxV(range[0]) : toPxU(range[0])), 1, S - 2);
  const a1 = clamp(Math.round(vertical ? toPxV(range[1]) : toPxU(range[1])), 1, S - 2);
  let run = 0, runStart = 0, best = -Infinity, bi0 = 0, bi1 = -1;
  const pts = [];
  for (let a = a0; a <= a1; a++) {
    const t = vertical ? fromPx(0, a)[1] : fromPx(a, 0)[0];
    const x = t - tm, cross = c[0] + c[1] * x + c[2] * x * x, slope = c[1] + 2 * c[2] * x;
    const cp = vertical ? toPxU(cross) : toPxV(cross);
    const px = vertical ? cp : a, py = vertical ? a : cp;
    pts.push([px, py]);
    let gain = -bias;
    const xi = Math.round(px), yi = Math.round(py);
    if (cross >= hard[0] && cross <= hard[1] && xi > 0 && yi > 0 && xi < S - 1 && yi < S - 1 && map.mask[yi * S + xi]) {
      let R = 0, al = 0;
      for (let d = -1; d <= 1; d++) {
        const xx = vertical ? xi + d : xi, yy = vertical ? yi : yi + d, i = yy * S + xx;
        if (suppress && suppress[i]) continue;
        const dx = vertical ? slope : 1, dy = vertical ? 1 : slope;
        const a2 = Math.abs(map.tx[i] * dx + map.ty[i] * dy) / Math.hypot(dx, dy);
        const g = Math.min(map.strength[i], 1.6) * (0.2 + 0.8 * a2 * a2);
        if (g > R) { R = g; al = a2; }
      }
      const [pref, half] = band(t);
      const off = Math.max(0, Math.abs(cross - pref) - half);
      gain = R - bias - off * 6 - off * off * 30;
    }
    if (run <= 0) { run = 0; runStart = pts.length - 1; }
    run += gain;
    if (run > best) { best = run; bi0 = runStart; bi1 = pts.length - 1; }
  }
  return { score: best, path: pts.slice(bi0, bi1 + 1) };
}

function fitCurve(map, spec, rawPx, suppress) {
  const shape = spec.shape || DEFAULT_SHAPE;
  const vertical = spec.vertical;
  const norm = rawPx.map(([x, y]) => fromPx(x, y));
  const ts = norm.map((p) => (vertical ? p[1] : p[0])), ys = norm.map((p) => (vertical ? p[0] : p[1]));
  const tm = mean(ts);
  const bound = (c, deg) => [c[0], clamp(c[1], shape.slope[0], shape.slope[1]), deg === 2 ? clamp(c[2], shape.curve[0], shape.curve[1]) : 0];
  let best = null;
  for (const deg of [1, 2]) {
    let c = bound(polyfit(ts, ys, deg, tm), deg);
    let cur = curveEvidence(map, spec, c, tm, suppress);
    // 山登り法で係数を微調整（位置・傾き・曲がり）
    const steps = [1.5 / PX, 0.04, 0.2];
    for (let it = 0; it < 40 && steps[0] > 0.2 / PX; it++) {
      let improved = false;
      for (let k = 0; k < (deg === 2 ? 3 : 2); k++) {
        for (const sgn of [-1, 1]) {
          const cand = c.slice(); cand[k] += sgn * steps[k];
          const bc = bound(cand, deg);
          const e = curveEvidence(map, spec, bc, tm, suppress);
          if (e.score > cur.score + 1e-6) { c = bc; cur = e; improved = true; }
        }
      }
      if (!improved) { steps[0] /= 2; steps[1] /= 2; steps[2] /= 2; }
    }
    // 曲線は直線より自由度が1つ多いので、わずかに割り引いて比べる
    const adjusted = cur.score - (deg === 2 ? 0.8 : 0);
    if (cur.path.length >= 6 && (!best || adjusted > best.adjusted)) best = { adjusted, cur, deg, c };
  }
  if (!best || best.cur.score <= 0) return null;
  const out = evaluatePath(map, best.cur.path, vertical, best.cur.score);
  out.model = best.deg === 1 ? 'STRAIGHT' : 'CURVE';
  out.curvature = round(best.c[2]);
  return out;
}

// ---------- 線を実際のしわに合わせる ----------
// 形のモデル（1本の弧・直線）は線の大まかな形を決めるが、実際のしわはもっと自由に曲がる。
// そこで (1) 曲線の各点で横断方向に数画素だけ探して、最も濃いしわへ寄せ、
// (2) 2階差分のなめらかさを保つ平滑化（Whittaker 平滑化）で曲線に戻す、を3回くり返す。
// 最後に、両端からしわが続く限り線をのばし、弱い端は切り落とす（Canny のヒステリシスと同じ考え方）。
const RIDGE_LOW = 0.32;   // 線が続いているとみなす強さ（97パーセンタイルを 1 とした値）

function ridgeGain(map, x, y, dirx, diry, suppress) {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 1 || yi < 1 || xi > S - 2 || yi > S - 2) return -1;
  const i = yi * S + xi;
  if (!map.mask[i] || (suppress && suppress[i])) return -1;
  const n = Math.hypot(dirx, diry) || 1;
  const al = Math.abs(map.tx[i] * dirx + map.ty[i] * diry) / n;
  return Math.min(map.strength[i], 1.6) * (0.25 + 0.75 * al * al);
}

/** 対称な5重対角行列 (W + λDᵀD) y = W z を解く（D は2階差分） */
function whittaker(z, w, lambda) {
  const n = z.length;
  if (n < 5) return z.slice();
  // 帯行列（幅2）を密に持たず、各行の5要素だけ作ってガウス消去
  const A = Array.from({ length: n }, () => new Float64Array(5)); // A[i][k] は列 i+k-2
  const b = new Float64Array(n);
  for (let i = 0; i < n; i++) { A[i][2] += w[i]; b[i] = w[i] * z[i]; }
  for (let i = 0; i + 2 < n; i++) {
    const idx = [i, i + 1, i + 2], c = [1, -2, 1];
    for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) A[idx[r]][idx[q] - idx[r] + 2] += lambda * c[r] * c[q];
  }
  for (let i = 0; i < n; i++) {
    const piv = A[i][2];
    for (let r = 1; r <= 2 && i + r < n; r++) {
      const f = A[i + r][2 - r] / piv;
      if (!f) continue;
      for (let k = 0; k <= 2; k++) if (2 - r + k <= 4) A[i + r][2 - r + k] -= f * A[i][2 + k];
      b[i + r] -= f * b[i];
    }
  }
  const y = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = 1; k <= 2 && i + k < n; k++) s -= A[i][2 + k] * y[i + k];
    y[i] = s / A[i][2];
  }
  return Array.from(y);
}

function refineLine(map, spec, pathNorm, suppress) {
  const vertical = spec.vertical;
  const hardLo = spec.hard[0], hardHi = spec.hard[1];
  // 軸方向に1画素ずつの点列（軸 a、横断 c）
  let pts = pathNorm.map(([u, v]) => [vertical ? toPxV(v) : toPxU(u), vertical ? toPxU(u) : toPxV(v)]);
  pts.sort((p, q) => p[0] - q[0]);
  if (pts.length < 6) return null;
  const a0 = Math.round(pts[0][0]), a1 = Math.round(pts[pts.length - 1][0]);
  const interp = (a) => {
    let j = 1;
    while (j < pts.length - 1 && pts[j][0] < a) j++;
    const p = pts[j - 1], q = pts[j], f = (a - p[0]) / ((q[0] - p[0]) || 1);
    return p[1] + (q[1] - p[1]) * clamp(f, 0, 1);
  };
  let A = [], C = [];
  for (let a = a0; a <= a1; a++) { A.push(a); C.push(interp(a)); }
  const xy = (a, c) => (vertical ? [c, a] : [a, c]);
  const inHard = (c) => { const t = vertical ? fromPx(c, 0)[0] : fromPx(0, c)[1]; return t >= hardLo - 0.02 && t <= hardHi + 0.02; };
  const gainAt = (k, c) => {
    const slope = k > 0 && k < C.length - 1 ? (C[k + 1] - C[k - 1]) / 2 : 0;
    const [x, y] = xy(A[k], c);
    return inHard(c) ? ridgeGain(map, x, y, vertical ? slope : 1, vertical ? 1 : slope, suppress) : -1;
  };
  // (1)(2) しわへ寄せて、なめらかに戻す
  // 寄せる幅は小さく、なめらかさは強く（ノイズや隣のしわに飛び移らない）。弱い線ほど強くならす
  const lam = 900 + 2400 * clamp(1 - mean(C.map((c, k) => Math.max(0, gainAt(k, c)))) / 0.8, 0, 1);
  for (const r of [3, 2, 1]) {
    const z = [], w = [];
    for (let k = 0; k < C.length; k++) {
      let best = -1, bd = 0;
      for (let d = -r; d <= r; d++) {
        const g = gainAt(k, C[k] + d) - 0.06 * Math.abs(d);
        if (g > best) { best = g; bd = d; }
      }
      z.push(C[k] + bd);
      w.push(best > 0.2 ? Math.min(1.5, best) : 0.02);
    }
    C = whittaker(z, w, lam);
  }
  // (3) 両端をのばす・切る
  const strong = (k) => gainAt(k, C[k]) >= RIDGE_LOW;
  // 途切れの先に、同じ向きでしわがはっきり再開するか（始点と終点がはっきりしていれば、途中が切れていても1本の線）
  const MAX_GAP = Math.round(0.13 * PX);
  const resumeAhead = (dir, a0, c0, slope) => {
    for (let g = 3; g <= MAX_GAP; g++) {
      const a = a0 + dir * g;
      if (a < 1 || a + dir * 6 < 1 || a > S - 2 || a + dir * 6 > S - 2) return null;
      const pred = c0 + slope * dir * g;
      // 途切れの部分も掌の中・探してよい範囲の中であること
      const [gx, gy] = xy(a, pred);
      if (!inHard(pred) || !map.mask[Math.round(gy) * S + Math.round(gx)]) return null;
      const win = 1.5 + 0.1 * g;
      let best = -1, bd = 0;
      for (let d = -win; d <= win; d += 0.5) {
        const [x, y] = xy(a, pred + d);
        const gn = inHard(pred + d) ? ridgeGain(map, x, y, vertical ? slope : 1, vertical ? 1 : slope, suppress) : -1;
        if (gn > best) { best = gn; bd = d; }
      }
      if (best < RIDGE_LOW || Math.abs(bd) / g > 0.35) continue;
      // 再開した先が6画素のうち5画素以上つづくこと（点状のノイズに飛びつかない）
      let ok = 0, sum = 0, c = pred + bd;
      for (let t = 1; t <= 6; t++) {
        let bt = -1, btd = 0;
        for (let d = -1.5; d <= 1.5; d += 0.5) {
          const [x, y] = xy(a + dir * t, c + slope * dir * t + d);
          const gn = ridgeGain(map, x, y, vertical ? slope : 1, vertical ? 1 : slope, suppress);
          if (gn > bt) { bt = gn; btd = d; }
        }
        if (bt >= RIDGE_LOW) { ok++; c += btd * 0.5; }
        sum += Math.max(0, bt);
      }
      // 地肌のきめではなく、はっきりしたしわが再開していること
      if (ok >= 5 && sum / 6 >= 0.5) return { g, c: pred + bd };
    }
    return null;
  };
  // のばせる範囲：その線の通り道の両端まで（少しの余裕）。1回にのばすのは元の長さの40%まで（実写の細かなしわを伝って走りすぎない）
  const axLo = Math.max(1, Math.round((vertical ? toPxV(spec.range[0]) : toPxU(spec.range[0])) - 0.03 * PX));
  const axHi = Math.min(S - 2, Math.round((vertical ? toPxV(spec.range[1]) : toPxU(spec.range[1])) + 0.03 * PX));
  const maxExtend = Math.max(12, Math.round(0.4 * (A[A.length - 1] - A[0])));
  const extend = (dir) => {
    let miss = 0, added = 0, bridges = 0;
    // のばす前の端の向き。のばした部分がこの向きから大きく曲がらないようにする（別のしわへ乗りかえない）
    const e0 = dir > 0 ? C.length - 1 : 0, e1 = dir > 0 ? Math.max(0, C.length - 13) : Math.min(C.length - 1, 12);
    const aA = A[e0], aC = C[e0], aSlope = (C[e0] - C[e1]) / ((A[e0] - A[e1]) || 1);
    const inCone = (a, c) => Math.abs(c - (aC + aSlope * (a - aA))) <= 1.5 + 0.25 * Math.abs(a - aA);
    for (let step = 0; step < maxExtend; step++) {
      const n = C.length;
      const k0 = dir > 0 ? n - 1 : 0;
      const k1 = dir > 0 ? Math.max(0, n - 7) : Math.min(n - 1, 6);
      const slope = (C[k0] - C[k1]) / ((A[k0] - A[k1]) || 1);
      const a = A[k0] + dir, pred = C[k0] + slope * dir;
      if (a < axLo || a > axHi) break;
      // 細かな線が少しずつずれて連なる線も拾えるよう、横に ±2 画素まで探す
      let best = -1, bd = 0;
      for (let d = -2; d <= 2; d += 0.5) {
        const [x, y] = xy(a, pred + d);
        let g = inHard(pred + d) ? ridgeGain(map, x, y, vertical ? slope : 1, vertical ? 1 : slope, suppress) - 0.03 * Math.abs(d) : -1;
        if (g >= 0 && !inCone(a, pred + d)) g = 0;   // 向きから外れたしわは「続いていない」とみなす
        if (g > best) { best = g; bd = d; }
      }
      if (best < 0) break;                 // 掌の外・ほかの線・探してよい範囲の外
      const c = best >= RIDGE_LOW ? pred + bd : pred;
      if (dir > 0) { A.push(a); C.push(c); } else { A.unshift(a); C.unshift(c); }
      added++;
      miss = best >= RIDGE_LOW ? 0 : miss + 1;
      if (miss > 4) {
        // 弱い部分をいったん戻し、最後のはっきりした点から先で線が再開するかを見る
        for (let t = 0; t < miss; t++) { if (dir > 0) { A.pop(); C.pop(); } else { A.shift(); C.shift(); } added--; }
        const m = C.length, e = dir > 0 ? m - 1 : 0, f = dir > 0 ? Math.max(0, m - 13) : Math.min(m - 1, 12);
        const sl = (C[e] - C[f]) / ((A[e] - A[f]) || 1);
        const r = bridges < 2 ? resumeAhead(dir, A[e], C[e], sl) : null;
        if (!r || !inCone(A[e] + dir * r.g, r.c) || A[e] + dir * (r.g + 6) < axLo || A[e] + dir * (r.g + 6) > axHi) break;
        bridges++;
        // 途切れをまっすぐ埋める（最後の平滑化でなめらかな曲線になる）
        for (let t = 1; t <= r.g; t++) {
          const at = A[e] + dir * t, ct = C[e] + (r.c - C[e]) * (t / r.g);
          if (dir > 0) { A.push(at); C.push(ct); } else { A.unshift(at); C.unshift(ct); }
          added++;
        }
        miss = 0;
      }
    }
    // のばした先の弱い部分を戻す
    for (let t = 0; t < added && C.length > 6; t++) {
      const k = dir > 0 ? C.length - 1 : 0;
      if (strong(k)) break;
      if (dir > 0) { A.pop(); C.pop(); } else { A.shift(); C.shift(); }
    }
  };
  extend(1); extend(-1);
  // 両端の弱い部分を切る（線の途中の途切れは残す）
  while (C.length > 8 && !strong(0)) { A.shift(); C.shift(); }
  while (C.length > 8 && !strong(C.length - 1)) { A.pop(); C.pop(); }
  if (C.length < 6) return null;
  C = whittaker(C, C.map(() => 1), 300);
  return A.map((a, k) => xy(a, C[k]));
}

function smooth(path, vertical) {
  const ci = vertical ? 0 : 1;
  let off = path.map((p) => p[ci]);
  for (let pass = 0; pass < 3; pass++) {
    off = off.map((v, i, s) => {
      const r = Math.min(4, i, s.length - 1 - i);
      if (!r) return v;
      let t = 0;
      for (let j = -r; j <= r; j++) t += s[i + j];
      return t / (2 * r + 1);
    });
  }
  return path.map((p, i) => (vertical ? [off[i], p[1]] : [p[0], off[i]]));
}

function sampleAcross(map, x, y, vertical) {
  // 平滑化のずれや、細かな線が少しずつずれて連なる線も拾えるよう、横断方向に ±2 画素の最大値をとる
  let m = 0, c = 0;
  for (let d = -2; d <= 2; d++) {
    const xx = Math.round(vertical ? x + d : x), yy = Math.round(vertical ? y : y + d);
    if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
    const i = yy * S + xx;
    if (map.strength[i] > m) { m = map.strength[i]; c = map.contrast[i]; }
  }
  return [m, c];
}

function evaluatePath(map, path, vertical, score) {
  const samples = path.map(([x, y]) => sampleAcross(map, x, y, vertical));
  const support = samples.map((s) => s[0]);
  const coverage = mean(support.map((v) => Number(v >= 0.4)));
  let gap = 0, longestGap = 0, breaks = 0;
  for (const v of support) {
    if (v < 0.3) { gap++; if (gap === 5) breaks++; } else gap = 0;
    longestGap = Math.max(longestGap, gap);
  }
  const norm = path.map(([x, y]) => fromPx(x, y));
  let length = 0;
  for (let i = 1; i < norm.length; i++) length += Math.hypot(norm[i][0] - norm[i - 1][0], norm[i][1] - norm[i - 1][1]);
  return {
    path: norm, score, length, coverage, breaks,
    support: mean(support),
    contrast: mean(samples.map((s) => s[1])),
    longestGap: longestGap / PX,
  };
}

/** 線の確からしさ（0..1）。連続して見えた割合・稜線の強さ・長さの組み合わせ */
export function confidenceOf(t, spec) {
  if (!t) return 0;
  const z = 5.5 * (t.coverage - 0.55) + 3.2 * (t.support - 0.6) + 7 * (t.length - spec.minLen) - 4 * Math.max(0, t.longestGap - 0.1);
  return 1 / (1 + Math.exp(-z));
}

function maskAlong(paths, radiusPx) {
  const m = new Uint8Array(S * S);
  for (const path of paths) {
    for (const [u, v] of path) {
      const cx = toPxU(u), cy = toPxV(v);
      for (let y = Math.floor(cy - radiusPx); y <= Math.ceil(cy + radiusPx); y++) {
        for (let x = Math.floor(cx - radiusPx); x <= Math.ceil(cx + radiusPx); x++) {
          if (x < 0 || y < 0 || x >= S || y >= S) continue;
          if ((x - cx) ** 2 + (y - cy) ** 2 <= radiusPx * radiusPx) m[y * S + x] = 1;
        }
      }
    }
  }
  return m;
}

/** 2本の経路がどれだけ重なるか（0..1） */
export function overlap(a, b, tol = 0.025) {
  const near = (p, q) => mean(p.map(([u, v]) => Number(q.some(([x, y]) => Math.hypot(u - x, v - y) <= tol))));
  return Math.min(near(a, b), near(b, a));
}

// ---------- 分岐（二股） ----------
function findFork(map, path, spec, suppressBase) {
  // 線の後半から、本線を避けた帯の中に枝分かれする線を探す
  const vertical = spec.vertical;
  const n = path.length;
  const startIdx = Math.floor(n * 0.5);
  const axisOf = (p) => (vertical ? p[1] : p[0]);
  const crossOf = (p) => (vertical ? p[0] : p[1]);
  const end = path[n - 1];
  const main = path.slice(startIdx);
  const lookup = (t) => {
    let bestP = main[0], bd = Infinity;
    for (const p of main) { const d = Math.abs(axisOf(p) - t); if (d < bd) { bd = d; bestP = p; } }
    return crossOf(bestP);
  };
  const t0 = axisOf(main[0]), t1 = axisOf(end) + (axisOf(end) > t0 ? 0.08 : -0.08);
  const lo = Math.min(t0, t1), hi = Math.max(t0, t1);
  const suppress = maskAlong([path], 3.2);
  if (suppressBase) for (let i = 0; i < suppress.length; i++) suppress[i] = suppress[i] || suppressBase[i];
  const results = [-1, 1].map((side) => traceLine(map, {
    vertical, range: [lo, hi], maxStep: spec.maxStep, bias: spec.bias + 0.05, minLen: 0.08,
    hard: spec.hard,
    band: (t) => {
      const c = lookup(clamp(t, lo, axisOf(end)));
      const grow = Math.abs(t - t0) * 0.5;
      return [c + side * (0.035 + grow / 2), 0.02 + grow / 2];
    },
  }, suppress)).filter((f) => {
    if (!f || f.length < 0.08 || f.coverage < 0.62 || f.support < 0.62) return false;
    // 枝の付け根が本線に接していること
    const first = f.path[0], last = f.path[f.path.length - 1];
    const dist = (q) => Math.min(...path.map(([u, v]) => Math.hypot(u - q[0], v - q[1])));
    // 付け根は本線に接し、先端は本線からはっきり離れていること（平行な重複は枝としない）
    return dist(first) < 0.045 && dist(last) > 0.05 && overlap(f.path, path, 0.02) < 0.3;
  });
  return results.sort((a, b) => b.score - a.score)[0] || null;
}

// ---------- 5. 測定 ----------
export function measure(path) {
  const start = path[0], end = path[path.length - 1];
  let length = 0;
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  const chord = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1e-6;
  const initial = path[Math.ceil((path.length - 1) * 0.2)];
  const tail = path[Math.floor((path.length - 1) * 0.8)];
  return {
    start_norm: start.map(round), end_norm: end.map(round),
    length_norm: round(Math.min(1, length / Math.SQRT2)),
    start_angle_degrees: round((Math.atan2(start[1] - initial[1], initial[0] - start[0]) * 180) / Math.PI),
    end_angle_degrees: round((Math.atan2(tail[1] - end[1], end[0] - tail[0]) * 180) / Math.PI),
    curvature_score: round(Math.max(...path.map(([x, y]) =>
      Math.abs((end[0] - start[0]) * (y - start[1]) - (end[1] - start[1]) * (x - start[0])) / chord))),
    max_x: round(Math.max(...path.map(([x]) => x))),
    branch_type: 'UNASSESSED',
  };
}

export function endZone(name, [x, y]) {
  if (name === 'life_line') return y > 0.85 ? 'WRIST' : y <= 0.6 ? 'MID_PALM' : 'LOWER_PALM';
  if (name === 'head_line') return y <= 0.55 ? 'HORIZONTAL' : y > 0.65 ? 'LOWER_ULNAR' : 'MID_PALM';
  if (name === 'heart_line') {
    if (y > 0.35) return 'UNASSESSED';
    if (x <= 0.17) return 'UNDER_INDEX';
    if (x < 0.3) return 'BETWEEN_INDEX_MIDDLE';
    return x <= 0.45 ? 'UNDER_MIDDLE' : 'UNASSESSED';
  }
  // 運命線の終わり（上端）：中指のつけ根（土星丘）まで届くか、感情線・頭脳線のあたりで止まるか
  if (name === 'fate_line') return y <= 0.1 ? 'UNDER_MIDDLE' : y <= 0.3 ? 'HEART_LINE' : y <= 0.5 ? 'HEAD_LINE' : 'MID_PALM';
  return { sun_line: 'UNDER_RING', mercury_line: 'UNDER_LITTLE' }[name] || 'UNASSESSED';
}

/**
 * 運命線の始まり（下端）がどこか。fatePath は手首側が先頭。
 * LIFE_LINE: 生命線から立ち上がる / WRIST: 手首の近く / LUNA: 小指側の手首寄りのふくらみ（月丘）/ MID_PALM: 掌の途中から
 */
export function fateStartZone(fatePath, lifePath = null) {
  if (!fatePath?.length) return 'UNASSESSED';
  const [u, v] = fatePath[0];
  if (lifePath?.length && lifePath.some(([a, b]) => Math.hypot(a - u, b - v) <= 0.04)) return 'LIFE_LINE';
  if (u >= 0.58 && v >= 0.6) return 'LUNA';
  return v >= 0.82 ? 'WRIST' : 'MID_PALM';
}

/** 線の「くっきり度」0..1（稜線の強さと連続性から） */
const clarityOf = (t) => round(clamp(0.55 * clamp((t.support - 0.35) / 0.9, 0, 1) + 0.45 * t.coverage, 0, 1));

function feature(name, t, conf) {
  // 感情線は小指側から、補助線は手首側から読む向きにそろえる
  const path = name === 'heart_line' || name === 'fate_line' || name === 'sun_line' || name === 'mercury_line'
    ? [...t.path].reverse() : t.path;
  const f = {
    status: 'DETECTED', ...measure(path), end_zone: endZone(name, path[path.length - 1]),
    confidence: round(conf), clarity: clarityOf(t), coverage: round(t.coverage),
    breaks: t.breaks, longest_weak_run_ratio: round(t.longestGap / Math.max(t.length, 1e-6)),
    shape_model: t.model || 'CURVE',
  };
  if (name === 'heart_line') {
    const mid = path[Math.floor(path.length / 2)], tip = path[path.length - 1];
    f.upward_turn = round(mid[1] - tip[1]);
  }
  return { path, f };
}

/** 生命線のうち、頭脳線と共有しうる始点付近（長さ 0.12）を除いた部分 */
/**
 * 線の始点（path[0]）を、親指と人差し指のあいだの掌のふちまでたどる（生命線・頭脳線）。
 * どちらの線も始まりのあたりは曲がりが強く、しわも浅く切れぎれのことが多いので、線を1画素ずつのばすだけでは途中で止まる。
 * そこで、いまの始点から、その向きをなめらかに引きついだ曲線（2次ベジェ）を、掌のふちの候補点それぞれへ引き、
 * 曲線に沿ってしわがどれだけ続いているかで、最もよい始点を選ぶ。prefer（生命線なら頭脳線の始点）は少し優先する。
 * opts: { vertical, prefer, vMin, vMax, heartPath }
 */
function extendStartToEdge(map, t, { vertical, prefer = null, vMin = 0.08, vMax = 0.45, heartPath = null, maxTurn = 70 }) {
  // 感情線の高さ（その u での v）。生命線・頭脳線は感情線より手首側を通る
  const heartV = (u) => {
    if (!heartPath?.length) return -Infinity;
    let best = heartPath[0];
    for (const p of heartPath) if (Math.abs(p[0] - u) < Math.abs(best[0] - u)) best = p;
    return Math.abs(best[0] - u) < 0.06 ? best[1] : -Infinity;
  };
  const belowHeart = ([u, v]) => v > heartV(u) + 0.04;
  const evalNorm = (pts) => evaluatePath(map, pts.map(([u, v]) => [toPxU(u), toPxV(v)]), vertical, t.score);
  // 感情線に触れている始まりの部分は、ほかのしわへの乗りかえなので切り落とす
  let path = t.path;
  let cut = 0;
  while (cut < path.length && !belowHeart(path[cut])) cut++;
  if (cut) {
    path = path.slice(cut);
    if (path.length < 10) return t;
    t = evalNorm(path);
  }
  if (path.length < 10) return t;
  const T = path[0];
  // すでに prefer と同じところから始まっていれば、それが始点
  if (prefer && Math.hypot(T[0] - prefer[0], T[1] - prefer[1]) < 0.05) return t;
  const edgeU = (v) => {
    const y = Math.round(toPxV(v));
    if (y < 0 || y >= S) return null;
    for (let x = 0; x < S; x++) if (map.mask[y * S + x]) { const u = fromPx(x, 0)[0]; return u < 0.2 ? u : null; }
    return null;
  };
  // すでに掌のふち近くから始まっていれば何もしない
  const eT = edgeU(T[1]);
  if (eT != null && T[0] - eT < 0.035) return t;
  // 始点での線の向き（始点の外へ進む向き）
  const k = Math.min(path.length - 1, 10);
  let dx = T[0] - path[k][0], dy = T[1] - path[k][1];
  const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
  const cands = [];
  for (let v = vMin; v <= vMax; v += 0.01) {
    const e = edgeU(v);
    if (e != null) cands.push({ p: [e + 0.025, v], prefer: false });
  }
  if (prefer && prefer[0] < T[0]) cands.push({ p: prefer, prefer: true });
  const best = bestJoin(map, T, [dx, dy], cands, { maxTurn, ok: belowHeart });
  if (!best) return t;
  return evalNorm([...best.pts.reverse(), ...path]);
}

/** 掌の中で、(u, v) のまわり ±2 画素の稜線の強さの最大（掌の外なら -1） */
function strengthNear(map, u, v) {
  const cx = toPxU(u), cy = toPxV(v);
  let m = -1;
  for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
    const x = Math.round(cx + ox), y = Math.round(cy + oy);
    if (x < 0 || y < 0 || x >= S || y >= S) continue;
    const i = y * S + x;
    if (!map.mask[i]) continue;
    m = Math.max(m, map.strength[i]);
  }
  return m;
}

/**
 * 線の端 T（向き dir）から候補点へ、向きをなめらかに引きつぐ曲線（2次ベジェ）を引き、しわが最もよく続くものを選ぶ。
 * cands: [{ p:[u,v], prefer?:bool }]。opts: { maxTurn（度）, ok（曲線の点が通ってよいか）, minCover, longest（しわが続く中で最も遠い点を選ぶ） }
 * 返り値: { pts（T の次から候補点まで）, score } または null
 */
function bestJoin(map, T, [dx, dy], cands, { maxTurn = 70, ok = () => true, minCover = 0.5, longest = false, onLevel = 0.3, avoid = null } = {}) {
  let best = null;
  for (const c of cands) {
    const E = c.p, L = Math.hypot(E[0] - T[0], E[1] - T[1]);
    if (L < 0.015 || L > 0.32) continue;
    const cos = ((E[0] - T[0]) * dx + (E[1] - T[1]) * dy) / L;
    if (cos < Math.cos((maxTurn * Math.PI) / 180)) continue;
    const C1 = [T[0] + dx * L * 0.5, T[1] + dy * L * 0.5];
    const pts = [];
    let on = 0, sum = 0, n = 0, tailOn = 0, tailN = 0, outside = false, crossed = 0;
    for (let i = 1; i <= 40; i++) {
      const s_ = i / 40, a = (1 - s_) ** 2, b = 2 * (1 - s_) * s_, d = s_ * s_;
      const q = [a * T[0] + b * C1[0] + d * E[0], a * T[1] + b * C1[1] + d * E[1]];
      if (!ok(q)) { outside = true; break; }
      const g = strengthNear(map, q[0], q[1]);
      if (g < 0) { if (i < 36) outside = true; continue; }
      // ほかの線を横切るところは、しわの続き具合に数えない（横切るのはよいが、ほかの線に沿って走るのは下で外す）
      if (avoid) { const xi = Math.round(toPxU(q[0])), yi = Math.round(toPxV(q[1])); if (xi >= 0 && yi >= 0 && xi < S && yi < S && avoid[yi * S + xi]) { pts.push(q); crossed++; continue; } }
      pts.push(q); n++; sum += Math.min(g, 1.2); if (g >= onLevel) on++;
      if (i > 30) { tailN++; if (g >= onLevel) tailOn++; }
    }
    if (outside || n < 20 || crossed > 0.4 * (n + crossed) || n + crossed < 30) continue;
    const cover = on / n;
    if (cover < (c.prefer ? Math.min(0.4, minCover) : minCover)) continue;
    // 端までしわがあること（遠くの点を選ぶときに、しわの切れた先まで行かない）
    if (longest && tailOn < 0.7 * tailN) continue;
    const score = longest ? L + 0.05 * cover : cover * (sum / n) + (c.prefer ? 0.12 : 0);
    if (!best || score > best.score) best = { score, pts };
  }
  // つないだ部分も、線のほかの部分と同じく約1画素おきの点にする（点が密だと、強さ・連続性の測り方がつないだ部分にかたよる）
  if (best) {
    const step = 1 / PX, thin = [];
    let last = T;
    for (const q of best.pts) if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= step) { thin.push(q); last = q; }
    const end = best.pts[best.pts.length - 1];
    if (thin[thin.length - 1] !== end) thin.push(end);
    best.pts = thin;
  }
  return best;
}

/**
 * 感情線の両端を確かめる。始点（小指側）は掌のふちまで、終点（人差し指・中指のほう）は、
 * 上へ曲がりながらしわが続くかぎり、最も遠いところまで。path は小指側が先頭。
 */
function extendHeartEnds(map, t) {
  let path = t.path;
  if (path.length < 12) return t;
  const dirAt = (pts, k) => {
    const A = pts[0], B = pts[Math.min(pts.length - 1, k)];
    const dx = A[0] - B[0], dy = A[1] - B[1], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  // 小指側の掌のふち（右から探す）
  const edgeUlnar = (v) => {
    const y = Math.round(toPxV(v));
    if (y < 0 || y >= S) return null;
    for (let x = S - 1; x >= 0; x--) if (map.mask[y * S + x]) { const u = fromPx(x, 0)[0]; return u > 0.75 ? u : null; }
    return null;
  };
  // 始点：小指側のふちへ（感情線はほぼ横に始まるので、向きの変化は35度まで）
  const T = path[0], eT = edgeUlnar(T[1]);
  if (eT != null && eT - T[0] > 0.035) {
    const cands = [];
    for (let v = Math.max(0.02, T[1] - 0.12); v <= T[1] + 0.12; v += 0.01) {
      const e = edgeUlnar(v);
      if (e != null) cands.push({ p: [e - 0.025, v] });
    }
    const best = bestJoin(map, T, dirAt(path, 10), cands, { maxTurn: 35 });
    if (best) path = [...best.pts.reverse(), ...path];
  }
  // 終点：人差し指・中指のほうへ。上へ曲がることが多いので向きの変化は50度まで、指のつけ根（v<-0.03）には入らない
  const rev = [...path].reverse();
  const E0 = rev[0];
  const cands = [];
  for (let u = Math.max(-0.02, E0[0] - 0.3); u <= E0[0] - 0.02; u += 0.015) {
    for (let v = -0.03; v <= E0[1] + 0.06; v += 0.015) cands.push({ p: [u, v] });
  }
  const best = bestJoin(map, E0, dirAt(rev, 10), cands, { maxTurn: 50, minCover: 0.75, longest: true, onLevel: 0.55, ok: ([, v]) => v >= -0.035 });
  if (best) path = [...path, ...best.pts];
  if (path.length === t.path.length) return t;
  return evaluatePath(map, path.map(([u, v]) => [toPxU(u), toPxV(v)]), false, t.score);
}


/**
 * 運命線の両端を確かめる（path は指の側が先頭）。
 * 運命線は手首の近く（または生命線・月丘）から掌の中央を上り、頭脳線・感情線を越えて中指のつけ根（土星丘）まで届くことが多い。
 * 上端は感情線を越えても、ほぼまっすぐ上へ（30度まで）しわがはっきり続くかぎり中指のつけ根までのばす。
 * 下端は手首のほうへ（35度まで、月丘のほうへ少し斜めでもよい）同じようにのばす。
 */
function extendFateEnds(map, t, avoid = null) {
  let path = t.path;
  if (path.length < 10) return t;
  const dirAt = (pts, k) => {
    const A = pts[0], B = pts[Math.min(pts.length - 1, k)];
    const dx = A[0] - B[0], dy = A[1] - B[1], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const opts = { minCover: 0.75, longest: true, onLevel: 0.55, avoid };
  // 上端：中指のつけ根のほうへ。指（v < -0.03）には入らない
  const T = path[0], up = [];
  for (let u = T[0] - 0.12; u <= T[0] + 0.12; u += 0.015) for (let v = -0.03; v <= T[1] - 0.03; v += 0.015) up.push({ p: [u, v] });
  const top = bestJoin(map, T, dirAt(path, 10), up, { ...opts, maxTurn: 30, ok: ([, v]) => v >= -0.035 });
  if (top) path = [...top.pts.reverse(), ...path];
  // 下端：手首のほうへ
  const rev = [...path].reverse(), B = rev[0], down = [];
  for (let u = B[0] - 0.15; u <= B[0] + 0.15; u += 0.015) for (let v = B[1] + 0.03; v <= 1.06; v += 0.015) down.push({ p: [u, v] });
  const bottom = bestJoin(map, B, dirAt(rev, 10), down, { ...opts, maxTurn: 35 });
  if (bottom) path = [...path, ...bottom.pts];
  if (path.length === t.path.length) return t;
  return evaluatePath(map, path.map(([u, v]) => [toPxU(u), toPxV(v)]), true, t.score);
}

function lifeTail(path) {
  let d = 0;
  for (let i = 1; i < path.length; i++) {
    d += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (d > 0.12) return path.slice(i);
  }
  return [];
}

/**
 * 稜線マップから6本の線を判定する
 * 返り値: { paths: {name: [[u,v],...]}, branches, features }
 */
/** 線 path より上（指側）を塞ぐマスク。頭脳線・運命線が感情線を越えないようにする */
function maskAbove(path, margin = 0.02) {
  const m = new Uint8Array(S * S);
  if (!path?.length) return m;
  const pts = [...path].sort((a, b) => a[0] - b[0]);
  const vAt = (u) => {
    if (u <= pts[0][0]) return pts[0][1];
    if (u >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    let j = 1;
    while (pts[j][0] < u) j++;
    const f = (u - pts[j - 1][0]) / ((pts[j][0] - pts[j - 1][0]) || 1);
    return pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f;
  };
  for (let x = 0; x < S; x++) {
    const [u] = fromPx(x, 0);
    const lim = toPxV(vAt(u) + margin);
    for (let y = 0; y < S && y <= lim; y++) m[y * S + x] = 1;
  }
  return m;
}
/** 縦の線より親指側（u が小さい側）を覆う。縦の補助線どうしが交差しないようにする（線のある高さだけ） */
function maskThumbSideOf(path, margin = 0.025) {
  const m = new Uint8Array(S * S);
  if (!path?.length) return m;
  const pts = [...path].sort((a, b) => a[1] - b[1]);
  const v0 = pts[0][1] - 0.04, v1 = pts[pts.length - 1][1] + 0.04;
  const uAt = (v) => {
    if (v <= pts[0][1]) return pts[0][0];
    if (v >= pts[pts.length - 1][1]) return pts[pts.length - 1][0];
    let j = 1;
    while (pts[j][1] < v) j++;
    const f = (v - pts[j - 1][1]) / ((pts[j][1] - pts[j - 1][1]) || 1);
    return pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f;
  };
  for (let y = 0; y < S; y++) {
    const [, v] = fromPx(0, y);
    if (v < v0 || v > v1) continue;
    const lim = toPxU(uAt(v) + margin);
    for (let x = 0; x < S && x <= lim; x++) m[y * S + x] = 1;
  }
  return m;
}
const orMask = (...ms) => { const o = new Uint8Array(S * S); for (const m of ms) if (m) for (let i = 0; i < o.length; i++) o[i] |= m[i]; return o; };

const MIN_PROMINENCE = 2.4;

export function detectLines(map) {
  const paths = {}, branches = {}, features = {};
  const raw = {};
  // 主要3線：感情線 → 生命線 → 頭脳線（感情線と、始点付近を除く生命線を除外して探す）
  raw.heart_line = traceLine(map, CORRIDORS.heart_line);
  raw.life_line = traceLine(map, CORRIDORS.life_line);
  const heartOk = raw.heart_line && confidenceOf(raw.heart_line, CORRIDORS.heart_line) >= 0.5;
  // 生命線は親指と人差し指のあいだの縁から始まる。掌の中ほどから始まる候補（運命線などの取りちがえ）は採らない
  if (raw.life_line) {
    const top = raw.life_line.path.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (top[0] > 0.3 || top[1] > 0.5) raw.life_line = null;
  }
  const lifeOk = raw.life_line && confidenceOf(raw.life_line, CORRIDORS.life_line) >= 0.5;
  const headFree = traceLine(map, CORRIDORS.head_line, lifeOk ? maskAlong([lifeTail(raw.life_line.path)], 3.5) : null);
  // 頭脳線は感情線より下（手首側）を通り、感情線と交差しない
  const heartCeil = heartOk ? maskAbove(raw.heart_line.path, 0.025) : null;
  const block = orMask(maskAlong([...(heartOk ? [raw.heart_line.path] : []), ...(lifeOk ? [lifeTail(raw.life_line.path)] : [])], 3.5), heartCeil);
  raw.head_line = traceLine(map, CORRIDORS.head_line, block);
  // 感情線の両端（小指側のふち・人差し指と中指のほうの終わり）を確かめる。raw の経路は人差し指側が先頭なので、小指側を先頭にして渡す
  if (heartOk) {
    const h = raw.heart_line, ulnarFirst = h.path[0][0] > h.path[h.path.length - 1][0];
    const flipped = ulnarFirst ? h : { ...h, path: [...h.path].reverse() };
    const ext = extendHeartEnds(map, flipped);
    raw.heart_line = ulnarFirst ? ext : { ...ext, path: [...ext.path].reverse() };
  }
  // 頭脳線・生命線の始点を、掌のふち（親指と人差し指のあいだ）までたどる。
  // 頭脳線を先に決め、生命線は頭脳線の始点を優先する（2本は始点を共にすることが多い）。
  // 生命線の始点は頭脳線の始点より指の側には出さない
  const heartPath = heartOk ? raw.heart_line.path : null;
  const headOk = raw.head_line && confidenceOf(raw.head_line, CORRIDORS.head_line) >= 0.5;
  if (headOk) raw.head_line = extendStartToEdge(map, raw.head_line, { vertical: false, vMin: 0.08, vMax: 0.48, heartPath, maxTurn: 35 });
  const headStart = headOk ? raw.head_line.path[0] : null;
  if (lifeOk) {
    const T = raw.life_line.path[0];
    raw.life_line = extendStartToEdge(map, raw.life_line, {
      vertical: true, prefer: headStart, heartPath,
      vMin: Math.max(0.08, headStart ? headStart[1] - 0.01 : 0.08), vMax: Math.min(0.42, T[1] - 0.03),
    });
  }

  // ますかけ線：頭脳線の通り道で見つかった線が感情線と同じで、別の頭脳線がない
  let transverse = false;
  if (raw.heart_line && headFree && overlap(headFree.path, raw.heart_line.path) > 0.7 &&
      confidenceOf(raw.head_line, CORRIDORS.head_line) < 0.5 && headFree.path[0][0] < 0.15 && headFree.length > 0.75 &&
      prominence(map, headFree.path) >= MIN_PROMINENCE) {
    transverse = true;
  }

  for (const name of PRIMARY) {
    const t = raw[name];
    const conf = confidenceOf(t, CORRIDORS[name]);
    // 地肌のきめより十分に濃いしわだけを線とみなす（合成画像と実写で、ノイズ由来は 2 未満・実際の線は 3 以上）
    if (!t || conf < 0.5 || t.length < CORRIDORS[name].minLen || prominence(map, t.path) < MIN_PROMINENCE) {
      features[name] = { status: 'UNRESOLVED', confidence: round(conf) };
      continue;
    }
    const { path, f } = feature(name, t, conf);
    paths[name] = path; features[name] = f;
  }
  if (transverse) {
    paths.transverse = headFree.path;
    delete paths.head_line; delete paths.heart_line;
    features.head_line = { status: 'UNRESOLVED', confidence: 0 };
    features.heart_line = { status: 'UNRESOLVED', confidence: 0 };
  }

  // 補助線：主要3線の上は除外して、縦方向の線だけを探す
  const used = maskAlong(Object.values(paths), 4);
  const aboveHeart = paths.heart_line ? maskAbove(paths.heart_line, 0.0) : null;
  for (const name of ['fate_line', 'sun_line', 'mercury_line']) {
    const spec = CORRIDORS[name];
    // 運命線は、まず感情線より下（手首側）で探す（感情線そのものに乗らないように）。そのあと両端を中指のつけ根・手首のほうへのばす
    // 太陽線は運命線より小指側、水星線は運命線・太陽線より小指側を通る（縦の補助線どうしは交差しない）
    const sideBlock = name === 'fate_line' ? aboveHeart
      : orMask(...['fate_line', 'sun_line'].filter((k) => k !== name && paths[k]).map((k) => maskThumbSideOf(paths[k])));
    const t0 = traceLine(map, spec, orMask(used, sideBlock));
    let t = t0 && name === 'fate_line' && Math.max(...t0.path.map((p) => p[1])) < 0.55 ? null : t0;
    // 線として採るかどうかは、見つけたままの部分（core）で判定する。のばした部分は bestJoin でしわが濃く続くことを確かめてある
    const core = t;
    // 太陽線は薬指へほぼまっすぐ上る線。大きく斜めのしわ（ほかの線の一部）は太陽線としない
    if (t && name === 'sun_line') {
      const a = t.path[0], b = t.path[t.path.length - 1];
      if (Math.abs(b[0] - a[0]) > 0.45 * Math.abs(b[1] - a[1])) t = null;
    }
    const conf = confidenceOf(t, spec);
    // 補助線は主要線より厳しく見る。ただし途切れなく長く続く確かな線は、きめの細かい手（地肌のしわが多い）でも主要線と同じ基準で採る
    const steady = t && conf >= 0.9 && t.coverage >= 0.75 && t.length >= 1.5 * spec.minLen;
    if (!t || conf < 0.55 || t.length < spec.minLen || t.coverage < 0.6 || prominence(map, t.path) < MIN_PROMINENCE + (steady ? 0 : 0.2)) {
      features[name] = { status: 'UNRESOLVED', confidence: round(conf) };
      continue;
    }
    // 運命線は、感情線で止めずに、しわが続くかぎり中指のつけ根（土星丘）・手首のほうまでたどる
    if (name === 'fate_line') t = extendFateEnds(map, core.path[0][1] <= core.path[core.path.length - 1][1] ? core : { ...core, path: [...core.path].reverse() }, used);
    const { path, f } = feature(name, t, conf);
    paths[name] = path; features[name] = f;
    const m = maskAlong([path], 4);
    for (let i = 0; i < used.length; i++) used[i] = used[i] || m[i];
  }

  if (paths.fate_line) features.fate_line.start_zone = fateStartZone(paths.fate_line, paths.life_line);

  // 分岐：頭脳線の終点の二股、生命線の後半の枝
  for (const name of ['head_line', 'life_line']) {
    if (features[name].status !== 'DETECTED') continue;
    const fork = findFork(map, paths[name], CORRIDORS[name], null);
    if (!fork) continue;
    branches[name] = fork.path;
    features[name].branch_length_norm = round(fork.length / Math.SQRT2);
    const tip = fork.path[fork.path.length - 1], mainTip = paths[name][paths[name].length - 1];
    features[name].branch_type = name === 'head_line' ? 'WRITERS_FORK' : tip[0] > mainTip[0] ? 'FORK_OUTWARD' : 'FORK_INWARD';
  }

  const head = paths.head_line, life = paths.life_line;
  features.special_marks = { transverse_crease: transverse ? 'CANDIDATE' : paths.head_line && paths.heart_line ? 'SEPARATE' : 'UNRESOLVED' };
  const cross = findMysticCross(map, paths);
  features.special_marks.mystic_cross = cross ? 'CANDIDATE' : paths.head_line && paths.heart_line ? 'NONE' : 'UNRESOLVED';
  if (cross) features.special_marks.cross_arms = cross.arms;
  if (head && life) {
    features.head_line.start_gap_norm = round(Math.hypot(head[0][0] - life[0][0], head[0][1] - life[0][1]));
    const prefix = head.slice(0, Math.ceil(head.length / 3));
    const firstSeparate = prefix.findIndex(([u, v]) => !life.some(([x, y]) => Math.hypot(u - x, v - y) <= 0.02));
    let d = 0;
    const lim = firstSeparate === -1 ? prefix.length : firstSeparate;
    for (let i = 1; i < lim; i++) d += Math.hypot(prefix[i][0] - prefix[i - 1][0], prefix[i][1] - prefix[i - 1][1]);
    features.head_line.start_overlap_distance = round(d);
  }
  return { paths, branches, features };
}

/**
 * 神秘十字線：感情線と頭脳線のあいだ（掌の中央）にある小さな十字。運命線に短い横線が交わる形も含める。
 * 候補の中心ごとに、横向き（±30度）と縦向き（60〜120度）の短い腕を引き、どちらの腕も中心の両側へしわが続き、
 * 地肌のきめより十分に濃いときだけ十字とみなす。主要線（感情線・頭脳線・生命線）の上は使わない。
 * 返り値: { center:[u,v], arms:[[[u,v],[u,v]], [[u,v],[u,v]]], score } または null
 */
export function findMysticCross(map, paths) {
  const heart = paths.heart_line, head = paths.head_line;
  if (!heart || !head) return null;
  const vAt = (path, u) => path.reduce((a, b) => (Math.abs(b[0] - u) < Math.abs(a[0] - u) ? b : a))[1];
  const uRange = (path) => [Math.min(...path.map((p) => p[0])), Math.max(...path.map((p) => p[0]))];
  const [h0, h1] = uRange(heart), [d0, d1] = uRange(head);
  const uMin = Math.max(0.2, h0, d0), uMax = Math.min(0.66, h1, d1);
  if (uMax <= uMin) return null;
  const block = maskAlong([heart, head, ...(paths.life_line ? [paths.life_line] : [])], 4);
  const bg = backgroundContrast(map);
  const L = Math.round(0.035 * PX);
  const at = (x, y) => {
    let best = 0, bi = -1, blocked = false;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const xx = Math.round(x + ox), yy = Math.round(y + oy);
      if (xx < 0 || yy < 0 || xx >= S || yy >= S) return { c: 0, blocked: true };
      const i = yy * S + xx;
      if (!map.mask[i]) return { c: 0, blocked: true };
      if (ox === 0 && oy === 0) blocked = !!block[i];
      if (map.contrast[i] > best) { best = map.contrast[i]; bi = i; }
    }
    return { c: best / bg, i: bi, blocked };
  };
  const arm = (x, y, deg) => {
    const a = (deg * Math.PI) / 180, cx = Math.cos(a), cy = Math.sin(a);
    const vals = [], half = [0, 0], hits = [0, 0];
    let blocked = 0;
    for (let k = -L; k <= L; k++) {
      if (Math.abs(k) <= 1) continue;
      const r = at(x + k * cx, y + k * cy);
      if (r.blocked) blocked++;
      // しわの向きが腕の向きにそろっているところだけを数える（太い1本の線のにじみを十字と見ないように）
      const along = r.i >= 0 ? Math.abs(map.tx[r.i] * cx + map.ty[r.i] * cy) : 0;
      if (along < 0.8) r.c = 0;
      vals.push(r.c);
      const side = k < 0 ? 0 : 1;
      half[side]++;
      if (r.c >= MIN_PROMINENCE * 0.6) hits[side]++;
    }
    vals.sort((p, q) => p - q);
    const med = vals[Math.floor(vals.length / 2)];
    const cover = Math.min(hits[0] / half[0], hits[1] / half[1]);
    return { med, cover, blocked, deg };
  };
  const best = (x, y, from, to) => {
    let b = null;
    for (let d = from; d <= to; d += 10) {
      const r = arm(x, y, d);
      if (r.blocked > 1 || r.cover < 0.75) continue;
      if (!b || r.med > b.med) b = r;
    }
    return b;
  };
  let top = null;
  for (let x = Math.ceil(toPxU(uMin)); x <= toPxU(uMax); x++) {
    const u = fromPx(x, 0)[0];
    const vTop = vAt(heart, u) + 0.045, vBot = vAt(head, u) - 0.045;
    for (let y = Math.ceil(toPxV(vTop)); y <= toPxV(vBot); y++) {
      const c = at(x, y);
      if (c.blocked || c.c < MIN_PROMINENCE * 0.8) continue;
      const hz = best(x, y, -30, 30);
      if (!hz) continue;
      const vt = best(x, y, 60, 120);
      if (!vt) continue;
      // 2本の腕は十分に違う向き（同じしわを二度数えない）
      if (Math.abs(((vt.deg - hz.deg) % 180 + 180) % 180 - 90) > 45) continue;
      const score = Math.min(hz.med, vt.med);
      if (!top || score > top.score) top = { x, y, score, hz, vt };
    }
  }
  if (!top || top.score < MIN_PROMINENCE + 0.2) return null;
  const end = (deg, k) => fromPx(top.x + k * Math.cos((deg * Math.PI) / 180), top.y + k * Math.sin((deg * Math.PI) / 180)).map(round);
  return {
    center: fromPx(top.x, top.y).map(round), score: round(top.score),
    arms: [[end(top.hz.deg, -L), end(top.hz.deg, L)], [end(top.vt.deg, -L), end(top.vt.deg, L)]],
  };
}

/** 掌の地肌のしわの強さ（絶対値）の中央値。線の「際立ち」を測る物差し */
export function backgroundContrast(map) {
  if (map._bg) return map._bg;
  const vals = [];
  for (let i = 0; i < map.contrast.length; i += 2) if (map.mask[i]) vals.push(map.contrast[i]);
  vals.sort((a, b) => a - b);
  map._bg = Math.max(vals[Math.floor(vals.length * 0.75)] || 0, 1e-6);
  return map._bg;
}

/** 線の際立ち：線に沿ったしわの強さ（中央値）÷ 地肌のしわの強さ。ノイズだけの肌では 1 前後 */
export function prominence(map, path) {
  const vals = path.map(([u, v]) => {
    const x = Math.round(toPxU(u)), y = Math.round(toPxV(v));
    let best = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const i = (y + dy) * S + (x + dx);
      if (i >= 0 && i < map.contrast.length) best = Math.max(best, map.contrast[i]);
    }
    return best;
  }).sort((a, b) => a - b);
  return vals[Math.floor(vals.length / 2)] / backgroundContrast(map);
}

/** 鮮明さ：掌の中のラプラシアンの分散（正規化座標なので撮影距離に左右されにくい） */
export function sharpnessOf(lum, mask) {
  let s = 0, s2 = 0, c = 0;
  for (let y = 2; y < S - 2; y += 1) for (let x = 2; x < S - 2; x += 1) {
    const i = y * S + x;
    if (!mask[i]) continue;
    const l = lum[i - 1] + lum[i + 1] + lum[i - S] + lum[i + S] - 4 * lum[i];
    s += l; s2 += l * l; c++;
  }
  if (!c) return 0;
  const m = s / c;
  return s2 / c - m * m;
}

/** 掌の明るさ（平均）と白飛び・黒つぶれの割合 */
export function exposureOf(lum, mask) {
  let s = 0, c = 0, clip = 0;
  for (let i = 0; i < lum.length; i++) {
    if (!mask[i]) continue;
    s += lum[i]; c++;
    if (lum[i] >= 250 || lum[i] <= 12) clip++;
  }
  return { mean: c ? s / c : 0, clipped: c ? clip / c : 1, area: c / (S * S) };
}
