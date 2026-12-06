// 検出した掌線を短い文字列にする／文字列から測定値を組み立て直す
// 診断は必ず「文字列から組み立て直した測定値」で行うので、保存した URL・QR・記録から開いても同じ結果になります。
import { U0, U1, V0, V1, LINE_KEYS, measure, endZone, fateStartZone } from './palmlines.mjs';

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const enc = (n) => A[Math.max(0, Math.min(63, Math.round(n)))];
const dec = (c) => { const i = A.indexOf(c); if (i < 0) throw new Error('bad'); return i; };
const qU = (u) => ((u - U0) / (U1 - U0)) * 63, qV = (v) => ((v - V0) / (V1 - V0)) * 63;
const dU = (i) => U0 + (i / 63) * (U1 - U0), dV = (i) => V0 + (i / 63) * (V1 - V0);
const round = (v) => Number(v.toFixed(3));
const SLOTS = [...LINE_KEYS, 'transverse'];
const BRANCH = ['UNASSESSED', 'WRITERS_FORK', 'FORK_OUTWARD', 'FORK_INWARD'];

export function resample(path, n) {
  const d = [0];
  for (let i = 1; i < path.length; i++) d.push(d[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const total = d[d.length - 1] || 1e-9;
  const out = [];
  for (let k = 0; k < n; k++) {
    const t = (total * k) / (n - 1);
    let j = 1;
    while (j < d.length - 1 && d[j] < t) j++;
    const f = (t - d[j - 1]) / ((d[j] - d[j - 1]) || 1);
    out.push([path[j - 1][0] + (path[j][0] - path[j - 1][0]) * f, path[j - 1][1] + (path[j][1] - path[j - 1][1]) * f]);
  }
  return out;
}

/** 制御点を Catmull-Rom 曲線でなめらかにつなぐ */
export function spline(points, per = 10) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    for (let s = 0; s < per; s++) {
      const t = s / per, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** 片手の検出結果 → 文字列 */
export function encodeHand({ paths, branches, features }) {
  let s = '';
  for (const key of SLOTS) {
    const path = paths[key];
    if (!path) { s += '*'; continue; }
    const f = features[key] || {};
    const b = BRANCH.indexOf(f.branch_type || 'UNASSESSED');
    const flags = Math.max(0, b) | (f.shape_model === 'STRAIGHT' ? 4 : 0) | (Math.min(3, f.breaks || 0) << 3) | (branches[key] ? 32 : 0);
    s += enc(flags);
    for (const [u, v] of resample(path, 5)) s += enc(qU(u)) + enc(qV(v));
    s += enc((f.clarity ?? 0.5) * 63) + enc((f.confidence ?? 0.5) * 63);
    if (branches[key]) for (const [u, v] of resample(branches[key], 3)) s += enc(qU(u)) + enc(qV(v));
  }
  // 神秘十字線（あるときだけ、末尾に「~」と2本の腕の両端）。古い文字列はこの部分がないまま読める
  const arms = features.special_marks?.cross_arms;
  if (arms) s += '~' + arms.flat().map(([u, v]) => enc(qU(u)) + enc(qV(v))).join('');
  return s;
}

/** 文字列 → { paths, branches, features }（測定値はここで組み立て直す） */
export function decodeHand(s) {
  const paths = {}, branches = {}, features = {};
  let i = 0;
  const take = () => { if (i >= s.length) throw new Error('short'); return s[i++]; };
  let cross = null;
  const tilde = s.indexOf('~');
  if (tilde >= 0) {
    const t = s.slice(tilde + 1);
    if (t.length !== 8) throw new Error('bad cross');
    const pts = [0, 2, 4, 6].map((k) => [round(dU(dec(t[k]))), round(dV(dec(t[k + 1])))]);
    cross = [[pts[0], pts[1]], [pts[2], pts[3]]];
    s = s.slice(0, tilde);
  }
  for (const key of SLOTS) {
    const c = take();
    if (c === '*') { if (key !== 'transverse') features[key] = { status: 'UNRESOLVED' }; continue; }
    const flags = dec(c);
    const pts = [];
    for (let k = 0; k < 5; k++) pts.push([dU(dec(take())), dV(dec(take()))]);
    const clarity = dec(take()) / 63, confidence = dec(take()) / 63;
    let branch = null;
    if (flags & 32) { branch = []; for (let k = 0; k < 3; k++) branch.push([dU(dec(take())), dV(dec(take()))]); }
    const path = spline(pts, 8);
    paths[key] = path;
    if (key === 'transverse') continue;
    const f = {
      status: 'DETECTED', ...measure(path), end_zone: endZone(key, path[path.length - 1]),
      clarity: round(clarity), confidence: round(confidence), breaks: (flags >> 3) & 3,
      shape_model: flags & 4 ? 'STRAIGHT' : 'CURVE',
    };
    f.branch_type = BRANCH[flags & 3];
    if (branch) { branches[key] = spline(branch, 8); f.branch_length_norm = measure(branches[key]).length_norm; }
    if (key === 'heart_line') {
      const mid = path[Math.floor(path.length / 2)], tip = path[path.length - 1];
      f.upward_turn = round(mid[1] - tip[1]);
    }
    features[key] = f;
  }
  if (i !== s.length) throw new Error('long');
  // 運命線の始まり（生命線から・手首の近く・月丘・掌の途中）は、生命線との位置関係から組み立て直す
  if (paths.fate_line) features.fate_line.start_zone = fateStartZone(paths.fate_line, paths.life_line);
  const head = paths.head_line, life = paths.life_line;
  features.special_marks = {
    transverse_crease: paths.transverse ? 'CANDIDATE' : head && paths.heart_line ? 'SEPARATE' : 'UNRESOLVED',
    mystic_cross: cross ? 'CANDIDATE' : head && paths.heart_line ? 'NONE' : 'UNRESOLVED',
  };
  if (cross) features.special_marks.cross_arms = cross;
  if (head && life) {
    features.head_line.start_gap_norm = round(Math.hypot(head[0][0] - life[0][0], head[0][1] - life[0][1]));
    const prefix = head.slice(0, Math.ceil(head.length / 3));
    const firstSeparate = prefix.findIndex(([u, v]) => !life.some(([x, y]) => Math.hypot(u - x, v - y) <= 0.025));
    let d = 0;
    const lim = firstSeparate === -1 ? prefix.length : firstSeparate;
    for (let k = 1; k < lim; k++) d += Math.hypot(prefix[k][0] - prefix[k - 1][0], prefix[k][1] - prefix[k - 1][1]);
    features.head_line.start_overlap_distance = round(d);
  }
  return { paths, branches, features };
}
