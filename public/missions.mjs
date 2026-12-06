// てのひら日和 ― 見つからない線を「撮影条件を変えて」探す追加撮影
//
// しくみ
//  1. 1枚目で見つからなかった線を、掌の部位ごとのグループ（生命線・感情線・頭脳線・運命線・小指側の線）にまとめる
//  2. グループごとに、線が見えやすくなる条件を順に試す
//       closeup … その部位を画面いっぱいに大きく写す（画素が増え、細いしわまで解像する）
//       tilt    … 手を傾け、光がしわを斜めに横切るようにする（横の線は前後に倒す、縦の線は左右にひねる）
//       light   … 光の向きを変え、線と直角の方向から当てる（浅いしわに影がつく）
//     どの条件も「お願い」ではなく、カメラ映像から測って、そろったときだけ自動で撮影する
//  3. 撮影のたびに全部の写真から線を選び直し（同じ掌の座標にそろっているので比べられる）、
//     見つかった線は次の条件の対象から外す。見つかるか、条件を試しきるか、上限の枚数で終わる
//  4. 試しきっても見つからない線は「この手にははっきり表れていない線」として鑑定する
import { LINE_KEYS, overlap } from './palmlines.mjs';

export const MAX_EXTRA_SHOTS = 8;
export const STRATEGIES = ['closeup', 'tilt', 'light'];

// 部位（正規化座標の範囲 [u0, v0, u1, v1]）。orient は線の向き（h: 横、v: 縦）
// keep は拡大撮影で画面に残す範囲。実写で確かめると、手首と親指のつけ根が切れる・指が全部隠れると
// 手の骨格（MediaPipe）が見つからなくなる。指先と小指側のふちは切れても見つかる。
// そのため拡大は「手首から指の中ほどまでを画面いっぱいに」とし、小指側の線だけは親指側を少し外してよい
const KEEP = [-0.14, -0.45, 1.06, 1.04];
const KEEP_ULNAR = [0.12, -0.45, 1.14, 1.04];
export const GROUPS = [
  { id: 'life', lines: ['life_line'], region: [-0.06, 0.18, 0.56, 1.0], part: '親指のつけ根のまわり', orient: 'v', keep: KEEP },
  { id: 'heart', lines: ['heart_line'], region: [0.0, 0.0, 1.02, 0.42], part: '指のつけ根のすぐ下', orient: 'h', keep: KEEP },
  { id: 'head', lines: ['head_line'], region: [-0.02, 0.16, 0.92, 0.7], part: '手のひらのまん中', orient: 'h', keep: KEEP },
  { id: 'fate', lines: ['fate_line'], region: [0.18, 0.24, 0.72, 1.02], part: '手のひらの中央から手首まで', orient: 'v', keep: KEEP },
  { id: 'ulnar', lines: ['sun_line', 'mercury_line'], region: [0.48, 0.08, 1.06, 0.96], part: '薬指・小指の側', orient: 'v', keep: KEEP_ULNAR },
];

const LABEL = { heart_line: '感情線', head_line: '頭脳線', life_line: '生命線', fate_line: '運命線', sun_line: '太陽線', mercury_line: '水星線' };

/** 撮影の条件と、その条件を確かめる基準 */
function describe(group, strategy) {
  const lines = group.lines.map((k) => LABEL[k]).join('・');
  const h = group.orient === 'h';
  if (strategy === 'closeup') return {
    title: `${group.part}を大きく写しましょう`,
    short: '近づけて拡大',
    steps: [
      group.id === 'ulnar'
        ? 'カメラを近づけ、手首から指の中ほどまでが画面いっぱいになるように。小指側に寄せて、親指の先や指先は画面から出ても大丈夫です。'
        : 'カメラを近づけ、手首から指の中ほどまでが画面いっぱいになるように。指先は画面から出ても大丈夫です（手首と親指のつけ根は画面に入れてください）。',
      `枠で示した「${group.part}」に、ピントが合うようにしてください。`,
      '指を軽くそろえ、手のひらをほんの少しすぼめると、しわが深く見えます。',
    ],
    labels: { size: '拡大', angle: '角度', light: '明るさ' },
    lines,
  };
  if (strategy === 'tilt') return {
    title: h ? '手を少し倒して、横の線を浮かび上がらせましょう' : '手を少しひねって、縦の線を浮かび上がらせましょう',
    short: h ? '手を前後に倒す' : '手を左右にひねる',
    steps: h ? [
      '手首はそのままに、指先をカメラから遠ざけるように、手のひらを15〜30°ほど奥へ倒してください。',
      '光がしわを斜めに横切り、横向きの線に影ができます。画面の「傾き」が金色になったら止めてください。',
    ] : [
      '手首を軸にして、手のひらを親指側か小指側へ15〜30°ほどひねってください。',
      '光がしわを斜めに横切り、縦向きの線に影ができます。画面の「傾き」が金色になったら止めてください。',
    ],
    labels: { size: '大きさ', angle: '傾き', light: '明るさ' },
    lines,
  };
  return {
    title: '光の向きを変えて、浅い線に影をつけましょう',
    short: h ? '光を指先側から' : '光を横から',
    steps: [
      h ? '窓や照明に指先（または手首）を向けて、光が手のひらを縦方向に横切るようにしてください。'
        : '窓や照明に対して体を横に向け、光が親指側（または小指側）から当たるようにしてください。',
      '天井の照明だけの部屋では、卓上ライトを横から当てるのがおすすめです。フラッシュやスマートフォンのライトは影を消すので使いません。',
      '影が濃すぎて暗いときは、光源から少し離れてください。',
    ],
    labels: { size: '大きさ', angle: '角度', light: '横からの光' },
    lines,
  };
}

/** 見つかっていない線（status が DETECTED でない線） */
export function missingLines(features) {
  return LINE_KEYS.filter((k) => features?.[k]?.status !== 'DETECTED');
}

/**
 * 次の追加撮影を決める。
 * missing: 見つかっていない線, tried: 試した `${group}:${strategy}` の集合, shots: これまでの追加撮影の枚数
 * 主要3線 → 運命線 → 小指側の線 の順に、各部位で closeup → tilt → light を試す
 */
export function nextMission(missing, tried = new Set(), shots = 0, { maxShots = MAX_EXTRA_SHOTS } = {}) {
  if (shots >= maxShots) return null;
  for (const group of GROUPS) {
    const targets = group.lines.filter((k) => missing.includes(k));
    if (!targets.length) continue;
    for (const strategy of STRATEGIES) {
      const key = `${group.id}:${strategy}`;
      if (tried.has(key)) continue;
      return { key, group: group.id, strategy, targets, region: group.region, keep: group.keep, orient: group.orient, part: group.part, ...describe(group, strategy) };
    }
  }
  return null;
}

/** 残りの見通し：あと何回、どの線を探せるか */
export function remainingPlan(missing, tried = new Set(), shots = 0) {
  const t = new Set(tried);
  let n = shots, count = 0;
  for (;;) {
    const m = nextMission(missing, t, n);
    if (!m) break;
    t.add(m.key); n++; count++;
  }
  return count;
}

/**
 * 撮影条件のチェック（純粋関数）。metrics はカメラ映像から測った値:
 *  { W, H, fill, insideFrame, edgeTooClose, tilt, residual, ratio, regionBox:[x0,y0,x1,y1], gradU, gradV, exposure:{mean, clipped, area} }
 * baseline は1枚目の { ratio }（手の幅 ÷ 高さ）
 * 返り値: { size, angle, light, message } … mission が無いときは通常の基準
 */
export const LIMITS = { palmFill: 0.3, residual: 0.075, brightLow: 85, brightHigh: 225, clipped: 0.06 };

export function captureChecks(metrics, mission = null, baseline = null) {
  const m = metrics, L = LIMITS;
  const lightOk = m.exposure.area > 0.18 && m.exposure.mean >= L.brightLow && m.exposure.mean <= L.brightHigh && m.exposure.clipped <= L.clipped;
  const lightMsg = m.exposure.area <= 0.18 ? '手のひらが見えるよう、明るい場所で撮影してください'
    : m.exposure.mean < L.brightLow ? 'もう少し明るい場所へ' : '光が強すぎます。光源から少し離れてください';
  const out = {
    size: m.fill >= L.palmFill && m.insideFrame && !m.edgeTooClose,
    angle: Math.abs(m.tilt) <= 35 && m.residual <= L.residual && m.ratio > 0.62,
    light: lightOk,
    message: null,
  };
  out.message = !out.size ? (m.fill < L.palmFill ? 'もう少し手を近づけてください' : '手首と指の付け根まで画面に入れてください')
    : !out.angle ? (Math.abs(m.tilt) > 35 ? '指先を上に向けてください' : '手のひらをまっすぐカメラに向け、指を軽く開いてください')
    : !out.light ? lightMsg : null;
  if (!mission) return out;

  const base = baseline?.ratio || m.ratio;
  const rel = m.ratio / base;
  if (mission.strategy === 'closeup') {
    const [x0, y0, x1, y1] = m.regionBox;
    const margin = 0.02;
    const inside = x0 >= -margin * m.W && y0 >= -margin * m.H && x1 <= m.W * (1 + margin) && y1 <= m.H * (1 + margin);
    const cover = Math.max((x1 - x0) / m.W, (y1 - y0) / m.H);
    out.size = inside && cover >= 0.85;
    out.angle = Math.abs(m.tilt) <= 40 && m.residual <= 0.1;
    out.cover = cover;
    out.message = !inside ? (mission.group === 'ulnar' ? '手首と小指側が画面からはみ出しています。少し手を離してください' : '手首と親指のつけ根が画面からはみ出しています。少し手を離してください')
      : cover < 0.85 ? 'もっと近づけて、手首から指の中ほどまでを画面いっぱいに'
      : !out.angle ? '指先を上に向けて、手のひらをカメラに向けてください'
      : !out.light ? lightMsg : null;
  } else if (mission.strategy === 'tilt') {
    // 前後に倒すと掌の見かけの高さが縮み（幅÷高さが増える）、左右にひねると幅が縮む
    const [lo, hi] = mission.orient === 'h' ? [1.1, 1.6] : [0.62, 0.9];
    out.size = m.fill >= L.palmFill * 0.85 && !m.edgeTooClose;
    out.angle = Math.abs(m.tilt) <= 40 && m.residual <= 0.12 && rel >= lo && rel <= hi;
    out.tiltAmount = rel;
    out.message = !out.size ? 'もう少し手を近づけて、手のひら全体を写してください'
      : !out.angle ? (rel < lo && mission.orient === 'h' ? 'もう少し、指先を奥へ倒してください'
        : rel > hi && mission.orient === 'h' ? '倒しすぎです。少し戻してください'
        : rel > hi ? 'もう少し、手のひらを横へひねってください'
        : rel < lo ? 'ひねりすぎです。少し戻してください' : '指先を上に向けてください')
      : !out.light ? lightMsg : null;
  } else if (mission.strategy === 'light') {
    // 線と直角の方向に明るさの勾配があること（横の線 → 縦方向の勾配、縦の線 → 横方向の勾配）
    const grad = Math.abs(mission.orient === 'h' ? m.gradV : m.gradU);
    const exposureOk = m.exposure.area > 0.18 && m.exposure.mean >= L.brightLow - 15 && m.exposure.mean <= L.brightHigh && m.exposure.clipped <= 0.1;
    out.light = exposureOk && grad >= 0.1;
    out.gradient = grad;
    out.message = !out.size ? (m.fill < L.palmFill ? 'もう少し手を近づけてください' : '手首と指の付け根まで画面に入れてください')
      : !out.angle ? '手のひらをまっすぐカメラに向けてください'
      : !exposureOk ? lightMsg
      : !out.light ? (mission.orient === 'h' ? '光が指先側か手首側から当たるように、向きを変えてください' : '光が親指側か小指側から当たるように、向きを変えてください')
      : null;
  }
  return out;
}

/**
 * 何枚かの写真から見つけた線を一つにまとめる。
 * shots: [{ det: {paths, branches, features}, weight? }]（すべて同じ掌の座標）
 * 線ごとに「確からしさ＋濃さ」が最も高い写真を選ぶ。ほかの写真でも同じ場所に見つかった線は確からしさを上げる。
 * 選んだ線どうしが大きく重なるとき（別の写真で別の線を同じしわと取りちがえた）は、弱い方を外す。
 */
export function mergeShots(shots) {
  if (shots.length === 1) return { ...shots[0].det, sources: Object.fromEntries(Object.keys(shots[0].det.paths).map((k) => [k, 0])) };
  const paths = {}, branches = {}, features = {}, sources = {};
  const score = (f, w = 1) => ((f.confidence ?? 0.5) + 0.15 * (f.clarity ?? 0.5)) * w;
  for (const key of LINE_KEYS) {
    const cands = shots.map((s, i) => ({ i, f: s.det.features[key], p: s.det.paths[key], w: s.weight ?? 1 }))
      .filter((c) => c.p && c.f?.status === 'DETECTED');
    if (!cands.length) {
      const best = shots.map((s) => s.det.features[key]).filter(Boolean).sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0];
      features[key] = { status: 'UNRESOLVED', confidence: best?.confidence ?? 0 };
      continue;
    }
    cands.sort((a, b) => score(b.f, b.w) - score(a.f, a.w));
    const top = cands[0];
    const agree = cands.filter((c) => c === top || overlap(c.p, top.p, 0.035) >= 0.5).length;
    const conf = 1 - (1 - (top.f.confidence ?? 0.5)) * Math.pow(0.7, agree - 1);
    paths[key] = top.p;
    features[key] = { ...top.f, confidence: Math.round(conf * 1000) / 1000, agreement: agree };
    if (shots[top.i].det.branches?.[key]) branches[key] = shots[top.i].det.branches[key];
    sources[key] = top.i;
  }
  // 取りちがえの解消
  const keys = Object.keys(paths);
  for (let a = 0; a < keys.length; a++) for (let b = a + 1; b < keys.length; b++) {
    const ka = keys[a], kb = keys[b];
    if (!paths[ka] || !paths[kb]) continue;
    if (Math.max(overlap(paths[ka], paths[kb]), overlap(paths[kb], paths[ka])) < 0.5) continue;
    const drop = score(features[ka]) >= score(features[kb]) ? kb : ka;
    features[drop] = { status: 'UNRESOLVED', confidence: features[drop].confidence };
    delete paths[drop]; delete branches[drop]; delete sources[drop];
  }
  // ますかけ線：どの写真でも頭脳線・感情線が別々に見つからず、ますかけ線の候補がある
  const trans = shots.findIndex((s) => s.det.paths.transverse);
  if (trans >= 0 && !paths.heart_line && !paths.head_line) { paths.transverse = shots[trans].det.paths.transverse; sources.transverse = trans; }
  features.special_marks = { transverse_crease: paths.transverse ? 'CANDIDATE' : paths.heart_line && paths.head_line ? 'SEPARATE' : 'UNRESOLVED' };
  // 神秘十字線は、どれか1枚に見つかればその位置を使う（いちばん濃く写った写真）
  const crossShot = shots.filter((s) => s.det.features.special_marks?.cross_arms)[0];
  if (crossShot && paths.heart_line && paths.head_line) Object.assign(features.special_marks, { mystic_cross: 'CANDIDATE', cross_arms: crossShot.det.features.special_marks.cross_arms });
  else features.special_marks.mystic_cross = paths.heart_line && paths.head_line ? 'NONE' : 'UNRESOLVED';
  return { paths, branches, features, sources };
}
