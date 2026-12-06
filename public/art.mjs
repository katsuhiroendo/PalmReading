// てのひら日和 ― 背景の光の粒 / やさしい効果音 / BGM / 手のひらの図 / 結果カード画像
import { drawToCanvas } from './qr.mjs';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

export const LINE_COLORS = {
  life_line: '#B5657A', head_line: '#A8843F', heart_line: '#7E6FA8', transverse: '#8E5FA0',
  fate_line: '#4F8A74', sun_line: '#D0864A', mercury_line: '#4F7FA8', mystic_cross: '#C0577A',
};
export const LINE_LABELS = {
  heart_line: '感情線', head_line: '頭脳線', life_line: '生命線', fate_line: '運命線', sun_line: '太陽線', mercury_line: '水星線', transverse: 'ますかけ線', mystic_cross: '神秘十字線',
};

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------- 背景：浮遊する光の粒 ----------
export const Ambient = {
  canvas: null, ctx: null, parts: [], colors: ['#F3C9CF', '#CFE0D3', '#D9D0EA', '#F6E2C0', '#CFE3EE'], mode: 'float', t: 0,
  init(canvas) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    const resize = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize(); addEventListener('resize', resize);
    const n = reduceMotion ? 14 : Math.round(Math.min(42, innerWidth / 24));
    for (let i = 0; i < n; i++) this.parts.push(this.spawn(true));
    const loop = () => { this.step(); requestAnimationFrame(loop); };
    loop();
  },
  spawn(initial) {
    return {
      x: Math.random() * innerWidth, y: initial ? Math.random() * innerHeight : innerHeight + 40,
      r: 6 + Math.random() * 34, vy: 0.08 + Math.random() * 0.3, vx: (Math.random() - 0.5) * 0.2,
      a: 0.12 + Math.random() * 0.26, c: this.colors[Math.floor(Math.random() * this.colors.length)], ph: Math.random() * Math.PI * 2,
    };
  },
  setColors(list) { if (!list.length) return; this.colors = list; this.parts.forEach((p, i) => { if (i % 2 === 0) p.c = list[i % list.length]; }); },
  step() {
    const { ctx } = this;
    this.t += 1;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const cx = innerWidth / 2, cy = innerHeight / 2;
    for (const p of this.parts) {
      if (this.mode === 'swirl') {
        const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy) + 1;
        p.x += (-dy / d) * 3 - dx * 0.018; p.y += (dx / d) * 3 - dy * 0.018;
      } else if (!reduceMotion) {
        p.y -= p.vy; p.x += p.vx + Math.sin(this.t / 90 + p.ph) * 0.15;
        if (p.y < -60) Object.assign(p, this.spawn(false), { c: p.c });
      }
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      g.addColorStop(0, hexA(p.c, p.a)); g.addColorStop(1, hexA(p.c, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
  },
  swirl(on) {
    this.mode = on ? 'swirl' : 'float';
    if (!on) this.parts.forEach((p) => { p.x = Math.random() * innerWidth; p.y = Math.random() * innerHeight; });
  },
};

// ---------- 効果音（オルゴールのような音） ----------
export const Sound = {
  ctx: null, enabled: true,
  ensure() {
    if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; this.ctx = new AC(); }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  },
  play(step = 0, gainMul = 1) {
    if (!this.enabled) return;
    const ctx = this.ensure(); if (!ctx) return;
    Music.duck();
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const f = 523.25 * Math.pow(2, scale[((step % 8) + 8) % 8] / 12), t = ctx.currentTime;
    [1, 2.01, 3].forEach((m, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = i === 0 ? 'sine' : 'triangle'; o.frequency.value = f * m;
      const peak = [0.08, 0.022, 0.01][i] * gainMul;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5 - i * 0.3);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 1.6);
    });
  },
  chord(steps) { steps.forEach((s, i) => setTimeout(() => this.play(s, 0.8), i * 140)); },
  shutter() {
    if (!this.enabled) return;
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime, len = 0.08;
    const buf = ctx.createBuffer(1, ctx.sampleRate * len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; g.gain.value = 0.18; src.connect(g).connect(ctx.destination); src.start(t);
  },
};

// ---------- BGM（BGM フォルダの曲を公開用に再エンコードしたもの。ループ・フェードイン） ----------
export const Music = {
  src: 'audio/bgm.mp3', level: 0.5, el: null, gain: null, playing: false, fadeTimer: null,
  setup() {
    if (this.el) return;
    const el = new Audio(); el.src = this.src; el.loop = true; el.preload = 'auto';
    this.el = el;
    const ctx = location.protocol.startsWith('http') ? Sound.ensure() : null;
    if (ctx && ctx.createMediaElementSource) {
      const node = ctx.createMediaElementSource(el);
      this.gain = ctx.createGain(); this.gain.gain.value = 0;
      node.connect(this.gain).connect(ctx.destination);
    } else el.volume = 0;
    document.addEventListener('visibilitychange', () => {
      if (!this.el) return;
      if (document.hidden) this.el.pause(); else if (this.playing && this.wanted && Sound.enabled) this.el.play().catch(() => {});
    });
    // ページを離れるときは必ず止める
    window.addEventListener('pagehide', () => { this.el?.pause(); });
  },
  _vol(v, sec) {
    if (this.gain) {
      const t = Sound.ctx.currentTime, g = this.gain.gain;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(v, t + sec);
    } else {
      clearInterval(this.fadeTimer);
      const el = this.el, from = el.volume, steps = Math.max(1, Math.round(sec * 30));
      let i = 0;
      this.fadeTimer = setInterval(() => { i++; el.volume = Math.min(1, Math.max(0, from + (v - from) * (i / steps))); if (i >= steps) clearInterval(this.fadeTimer); }, 1000 / 30);
    }
  },
  wanted: false,
  start() {
    if (!Sound.enabled) return;
    this.setup();
    this.wanted = true;
    if (Sound.ctx && Sound.ctx.state === 'suspended') Sound.ctx.resume();
    if (this.playing) return;
    this.el.play().then(() => {
      // 再生が始まるまでのあいだに音を切られたら、すぐ止める
      if (!this.wanted || !Sound.enabled) { this.el.pause(); return; }
      this.playing = true; this._vol(this.level, 3);
    }).catch(() => { this.playing = false; });
  },
  stop(sec = 1.2) {
    this.wanted = false;
    if (!this.el) return;
    this.playing = false; this._vol(0, sec);
    setTimeout(() => { if (!this.wanted) this.el.pause(); }, sec * 1000 + 50);
  },
  duck() {
    if (!this.playing || !this.gain) return;
    const t = Sound.ctx.currentTime, g = this.gain.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(this.level * 0.55, t + 0.08); g.linearRampToValueAtTime(this.level, t + 1.4);
  },
};

// ---------- 手のひらの図（正規化座標：人差し指側 u=0、指の付け根 v=0） ----------
// 親指が左にくる形（＝正面から見た左手）。右手は左右反転して描く
const OUTLINE = 'M226 690 C232 648 228 622 206 595 C178 564 156 528 135 492 L73 401 C58 380 58 360 72 349 C87 337 104 343 121 362 '
  + 'L188 427 C202 441 210 427 205 410 C188 351 170 277 160 217 L148 135 C144 112 152 96 170 93 C190 89 201 104 207 125 '
  + 'L254 312 C260 333 274 333 273 311 L257 86 C255 60 266 44 286 43 C310 41 323 59 324 85 L339 306 C340 324 351 325 354 307 '
  + 'L371 112 C373 91 386 77 403 80 C423 82 434 97 432 120 L418 324 C417 341 428 345 433 328 L459 193 C463 171 476 164 491 168 '
  + 'C508 172 518 187 514 205 L490 400 C483 478 468 539 431 588 C401 627 401 650 407 690 Z';
const BOX = { w: 580, h: 722, map: (u, v) => [196 + 300 * u, 318 + 300 * v] };

/** 掌の座標 → 図のキャンバス座標（左手は左右反転） */
export function palmPoint(u, v, hand = 'LEFT') { const [x, y] = BOX.map(u, v); return [hand === 'LEFT' ? BOX.w - x : x, y]; }
/** 図のキャンバス座標 → 掌の座標 */
export function palmFromCanvas(x, y, hand = 'LEFT') { const X = hand === 'LEFT' ? BOX.w - x : x; return [(X - 196) / 300, (y - 318) / 300]; }

// しわを強調したモノクロ画像（手で線を直すときの下絵）。青みの強い濃淡から、周りの平均との差だけを取り出して濃淡を広げる
const enhanceCache = new WeakMap();
export function enhancedPhoto(photo) {
  if (enhanceCache.has(photo)) return enhanceCache.get(photo);
  const w = photo.width, h = photo.height;
  const src = photo.getContext('2d').getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.05 * src[i * 4] + 0.25 * src[i * 4 + 1] + 0.7 * src[i * 4 + 2];
  // 積分画像で局所平均（肌の外は数えない）
  const W1 = w + 1, I = new Float64Array(W1 * (h + 1)), N = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0, cnt = 0;
    for (let x = 0; x < w; x++) {
      const k = y * w + x, on = src[k * 4 + 3] > 0 ? 1 : 0;
      row += g[k] * on; cnt += on;
      I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; N[(y + 1) * W1 + x + 1] = N[y * W1 + x + 1] + cnt;
    }
  }
  const r = Math.max(4, Math.round(w * 0.035));
  const d = new Float32Array(w * h);
  const box = (A, x0, y0, x1, y1) => A[y1 * W1 + x1] - A[y0 * W1 + x1] - A[y1 * W1 + x0] + A[y0 * W1 + x0];
  const vals = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = y * w + x;
    if (!src[k * 4 + 3]) continue;
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    d[k] = g[k] - box(I, x0, y0, x1, y1) / Math.max(1, box(N, x0, y0, x1, y1));
    vals.push(d[k]);
  }
  const sorted = Float32Array.from(vals.length ? vals : [0, 1]).sort();
  const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); const out = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const t = Math.max(0, Math.min(1, (d[i] - lo) / ((hi - lo) || 1)));
    const val = 255 * Math.pow(t, 0.8), a = src[i * 4 + 3];
    out.data[i * 4] = val; out.data[i * 4 + 1] = val * 0.97; out.data[i * 4 + 2] = val * 0.94; out.data[i * 4 + 3] = a;
  }
  ctx.putImageData(out, 0, 0);
  enhanceCache.set(photo, c);
  return c;
}

function pathLength(pts) { let d = 0; for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return d; }

/**
 * 手のひらの図を描く。opts: { hand:'LEFT'|'RIGHT', progress:0..1, tint, photo（正規化掌画像のキャンバス）, labels }
 */
// 写真のふちをやわらかくぼかす（四角い切り口を見せない）
const featherCache = new WeakMap();
function feathered(photo) {
  if (featherCache.has(photo)) return featherCache.get(photo);
  const w = photo.width, h = photo.height;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(photo, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  const f = 0.12;
  const gx = ctx.createLinearGradient(0, 0, w, 0);
  gx.addColorStop(0, 'rgba(0,0,0,0)'); gx.addColorStop(f, '#000'); gx.addColorStop(1 - f, '#000'); gx.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gx; ctx.fillRect(0, 0, w, h);
  const gy = ctx.createLinearGradient(0, 0, 0, h);
  gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(f * 1.6, '#000'); gy.addColorStop(1 - f, '#000'); gy.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gy; ctx.fillRect(0, 0, w, h);
  featherCache.set(photo, c);
  return c;
}

export function drawPalm(canvas, paths, branches = {}, opts = {}) {
  const { hand = 'LEFT', progress = 1, tint = '#F6E3DA', photo = null, scale = 1, region = null, focus = null, handles = null, cross = null, marks = null } = opts;
  canvas.width = BOX.w * scale; canvas.height = BOX.h * scale;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, BOX.w, BOX.h);
  ctx.save();
  // 図の基本形は「右手の手のひらを正面から見た形」（親指が左）。掌の座標は人差し指側が u=0 なので、左手は左右を反転する
  if (hand === 'LEFT') { ctx.translate(BOX.w, 0); ctx.scale(-1, 1); }
  const outline = new Path2D(OUTLINE);
  // 水彩のような淡い塗り
  const g = ctx.createRadialGradient(330, 470, 40, 330, 470, 380);
  g.addColorStop(0, '#FFF8F2'); g.addColorStop(0.55, tint); g.addColorStop(1, '#EFD3C8');
  ctx.fillStyle = g; ctx.fill(outline);
  ctx.save();
  ctx.clip(outline);
  if (photo) {
    // 正規化掌画像（u: -0.1〜1.1, v: -0.12〜1.08）を図の座標に合わせて重ねる
    const [x0, y0] = BOX.map(-0.1, -0.12), [x1, y1] = BOX.map(1.1, 1.08);
    ctx.globalAlpha = 0.92; ctx.drawImage(feathered(photo), x0, y0, x1 - x0, y1 - y0); ctx.globalAlpha = 1;
  }
  // 丘のふくらみ（ほのかな陰影）
  for (const [u, v, r] of [[0.18, 0.72, 120], [0.8, 0.72, 100]]) {
    const [x, y] = BOX.map(u, v);
    const h = ctx.createRadialGradient(x, y, 0, x, y, r);
    h.addColorStop(0, 'rgba(255,255,255,.35)'); h.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = h; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 線（指定の進み具合まで描く）
  const strokes = [...Object.entries(paths).map(([k, p]) => ({ k, p, w: 7 })), ...Object.entries(branches).map(([k, p]) => ({ k, p, w: 4.5 }))]
    .map((s) => ({ ...s, pts: s.p.map(([u, v]) => BOX.map(u, v)) }));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  strokes.forEach((s, idx) => {
    const local = Math.max(0, Math.min(1, progress * (strokes.length + 1) - idx));
    if (local <= 0) return;
    const total = pathLength(s.pts) * local;
    const draw = (width, color, alpha) => {
      ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(...s.pts[0]);
      let d = 0;
      for (let i = 1; i < s.pts.length; i++) {
        const seg = Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]);
        if (d + seg > total) { const f = (total - d) / seg; ctx.lineTo(s.pts[i - 1][0] + (s.pts[i][0] - s.pts[i - 1][0]) * f, s.pts[i - 1][1] + (s.pts[i][1] - s.pts[i - 1][1]) * f); break; }
        ctx.lineTo(...s.pts[i]); d += seg;
      }
      ctx.stroke();
    };
    const dim = focus && s.k !== focus ? 0.35 : 1;
    draw(s.w * 2.6, '#FFFDF8', 0.75 * dim);
    draw(s.w, LINE_COLORS[s.k] || '#A8843F', 0.95 * dim);
  });
  // 神秘十字線（2本の短い腕）
  if (cross && progress >= 1) {
    const dim = focus ? 0.35 : 1;
    for (const [a, b] of cross) {
      const p = BOX.map(...a), q = BOX.map(...b);
      for (const [w, c, al] of [[13, '#FFFDF8', 0.8], [5.5, LINE_COLORS.mystic_cross, 0.95]]) {
        ctx.globalAlpha = al * dim; ctx.strokeStyle = c; ctx.lineWidth = w;
        ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  ctx.strokeStyle = 'rgba(107,90,82,.55)'; ctx.lineWidth = 2.2; ctx.stroke(outline);
  // 追加撮影で大きく写す部位
  if (region) {
    const [x0, y0] = BOX.map(region[0], region[1]), [x1, y1] = BOX.map(region[2], region[3]);
    ctx.save();
    ctx.setLineDash([10, 8]); ctx.lineWidth = 3; ctx.strokeStyle = '#C2A26B'; ctx.fillStyle = 'rgba(194,162,107,.14)';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x0, y0, x1 - x0, y1 - y0, 18) : ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
  // 流年の目盛り（年齢のしるし）。文字が左右反転しないように、反転を解いてから描く
  if (marks?.length) {
    ctx.save();
    ctx.font = '600 19px "Zen Kaku Gothic New", "Hiragino Sans", sans-serif';
    ctx.textBaseline = 'middle';
    for (const m of marks) {
      const [x, y] = palmPoint(m.at[0], m.at[1], hand);
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFDF8'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = m.color || '#4F8A74'; ctx.stroke();
      const w = ctx.measureText(m.label).width;
      const left = (m.side ?? (x > BOX.w / 2 ? -1 : 1)) < 0;
      const tx = left ? x - 16 - w : x + 16;
      ctx.fillStyle = 'rgba(255,253,248,.88)';
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(tx - 7, y - 15, w + 14, 30, 15) : ctx.rect(tx - 7, y - 15, w + 14, 30); ctx.fill();
      ctx.fillStyle = '#3B302C'; ctx.fillText(m.label, tx, y + 1);
    }
    ctx.restore();
  }
  ctx.save();
  if (hand === 'LEFT') { ctx.translate(BOX.w, 0); ctx.scale(-1, 1); }
  // 手で直すときのつまみ
  if (handles?.pts) {
    for (const [u, v] of handles.pts) {
      const [x, y] = BOX.map(u, v);
      ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,253,248,.92)'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = handles.color || '#A8843F'; ctx.stroke();
    }
  }
  ctx.restore();
}

/** 線を順に描きながら、きらめきを添えるアニメーション */
export function animatePalm(canvas, paths, branches, opts = {}) {
  let raf, start;
  const dur = reduceMotion ? 1 : 2600;
  const tick = (now) => {
    start ??= now;
    const t = Math.min(1, (now - start) / dur);
    drawPalm(canvas, paths, branches, { ...opts, progress: 1 - Math.pow(1 - t, 2), scale: opts.scale || 1 });
    if (t < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

// ---------- 結果カード画像 ----------
function wrapText(ctx, text, x, y, maxW, lh) {
  let line = '', yy = y;
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) { ctx.fillText(line, x, yy); line = ch; yy += lh; } else line += ch;
  }
  if (line) ctx.fillText(line, x, yy);
  return yy + lh;
}

export async function renderCard(result, palm, name, qr) {
  await document.fonts?.ready;
  const W = 1080, H = 1440;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#FBF7F2'); bg.addColorStop(1, '#F4E9E4');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(194,162,107,.6)'; ctx.lineWidth = 2; ctx.strokeRect(36, 36, W - 72, H - 72);
  const serif = '"Shippori Mincho", "Hiragino Mincho ProN", serif';
  ctx.textAlign = 'center'; ctx.fillStyle = '#C2A26B';
  ctx.font = `500 26px ${serif}`; ctx.fillText('て の ひ ら 日 和', W / 2, 110);
  ctx.fillStyle = '#6B5A52'; ctx.font = `400 30px ${serif}`;
  ctx.fillText(`${name ? name + ' さん' : 'あなた'}の手相タイプ`, W / 2, 170);
  const pc = document.createElement('canvas');
  drawPalm(pc, palm.paths, palm.branches, { hand: palm.hand, scale: 1 });
  ctx.drawImage(pc, W / 2 - 290 * 0.95, 200, 580 * 0.95, 722 * 0.95);
  ctx.fillStyle = '#3B302C'; ctx.font = `600 64px ${serif}`;
  ctx.fillText(result.archetype.name, W / 2, 980);
  ctx.fillStyle = '#9A8A80'; ctx.font = `italic 400 26px ${serif}`;
  ctx.fillText(result.archetype.en, W / 2, 1022);
  ctx.fillStyle = '#6B5A52'; ctx.font = `400 30px ${serif}`;
  wrapText(ctx, result.archetype.catch, W / 2, 1080, 820, 44);
  ctx.textAlign = 'left'; ctx.font = `500 28px ${serif}`; ctx.fillStyle = '#A9686C';
  ctx.fillText(`これから ─ ${result.future.title}`, 110, 1190);
  ctx.fillStyle = '#6B5A52';
  ctx.fillText(`恋のかたち ─ ${result.love.name}`, 110, 1240);
  ctx.fillStyle = result.lucky.color.hex; ctx.beginPath(); ctx.arc(130, 1300, 22, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#6B5A52'; ctx.fillText(`ラッキーカラー ─ ${result.lucky.color.name}`, 168, 1310);
  if (qr) {
    drawToCanvas(ctx, qr, W - 300, 1150, 200);
  }
  ctx.textAlign = 'center'; ctx.fillStyle = '#9A8A80'; ctx.font = `400 20px ${serif}`;
  ctx.fillText('伝統的な手相の読み方にもとづくエンターテインメントです', W / 2, H - 60);
  return c.toDataURL('image/png');
}
