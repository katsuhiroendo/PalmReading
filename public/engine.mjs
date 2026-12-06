// てのひら日和 ― 鑑定エンジン
// 手相の測定値 → 3つの軸（ぬくもり・躍動・思考の芯）→ 適応型の問い（期待情報利得）→ 鑑定結果
import { specialMarks, moundReadings } from './insights.mjs';
import { ARCHETYPES, FUTURES, LOVES, POOLS, WA_COLORS, ITEMS, ACTIONS, DAYS, THEMES } from './data.mjs';
import { lineReading, topicReadings, overallReading, lineNames, secondaryLineNames } from './reading.mjs';

const clamp = (v, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, v));
const det = (f) => f && f.status === 'DETECTED';
const sign = (v) => (v >= 0 ? '+' : '-');

// ---------- 1. 片手の測定値 → 3軸 ----------
export function axesOf(features) {
  const heart = features.heart_line, head = features.head_line, life = features.life_line;
  const transverse = features.special_marks?.transverse_crease === 'CANDIDATE';
  let p = 0, a = 0, d = 0;
  const w = { p: 0.3, a: 0.3, d: 0.3 }; // 軸の確かさ（線が見えないときは小さい）
  if (det(heart)) {
    p = (heart.length_norm - 0.5) * 2.5 + (heart.upward_turn > 0.06 ? 0.35 : 0)
      + ({ UNDER_INDEX: 0.25, BETWEEN_INDEX_MIDDLE: 0.1, UNDER_MIDDLE: -0.2 }[heart.end_zone] || 0)
      + (heart.shape_model === 'STRAIGHT' ? -0.3 : 0.1) + (heart.clarity - 0.55) * 0.8;
    w.p = 1;
  }
  if (det(life)) {
    a = (life.max_x - 0.36) * 5 + ({ WRIST: 0.2, MID_PALM: -0.2 }[life.end_zone] || 0) + (life.clarity - 0.55) * 0.6
      + (life.branch_type === 'FORK_OUTWARD' ? 0.2 : 0);
    w.a = 1;
  }
  a += det(features.fate_line) ? 0.25 : -0.1;
  if (det(head)) {
    d = (head.shape_model === 'STRAIGHT' ? 0.45 : 0) + ({ LOWER_ULNAR: -0.45, HORIZONTAL: 0.15 }[head.end_zone] || 0)
      + (head.length_norm - 0.42) * 2.5 + (head.start_gap_norm > 0.09 ? -0.15 : 0) + (head.branch_type === 'WRITERS_FORK' ? -0.15 : 0);
    w.d = 1;
  }
  if (transverse) { d = 0.5; p = -0.1; w.d = 1; w.p = 0.6; }
  return { p: clamp(p), a: clamp(a), d: clamp(d), w };
}

const add = (x, y, k = 1) => ({ p: x.p + k * y[0], a: x.a + k * y[1], d: x.d + k * y[2] });
const clampV = (x) => ({ p: clamp(x.p), a: clamp(x.a), d: clamp(x.d), w: x.w });

// ---------- 2. 候補（仮説）と事前分布 ----------
function hypotheses(slot, ctx) {
  const innate = axesOf(ctx.innate);
  if (slot === 'q1') {
    const list = Object.entries(ARCHETYPES).map(([key, t]) => ({
      key, label: t.name, h: { p: key[0] === '+' ? 0.6 : -0.6, a: key[1] === '+' ? 0.6 : -0.6, d: key[2] === '+' ? 0.6 : -0.6 },
    }));
    return { list, x: innate, w: innate.w, tau: 0.35, center: { p: 0, a: 0, d: 0 } };
  }
  if (slot === 'q2') {
    const acq = ctx.acquired ? axesOf(ctx.acquired) : null;
    const x = acq ? { p: acq.p - innate.p, a: acq.a - innate.a, d: acq.d - innate.d } : { p: 0, a: 0, d: 0 };
    const w = acq ? { p: Math.min(innate.w.p, acq.w.p), a: Math.min(innate.w.a, acq.w.a), d: Math.min(innate.w.d, acq.w.d) } : { p: 0.3, a: 0.3, d: 0.3 };
    const list = Object.entries(FUTURES).map(([key, t]) => {
      const h = { p: 0, a: 0, d: 0 };
      h[key[0]] = key[1] === '+' ? 0.6 : -0.6;
      return { key, label: t.title.replace('の季節', ''), h };
    });
    return { list, x, w, tau: 0.25, center: { p: 0, a: 0, d: 0 } };
  }
  // q3：恋のかたち（ぬくもり × 躍動）。1問目の答えも反映した本質から
  const core = coreOf(ctx);
  const list = Object.entries(LOVES).map(([key, t]) => ({ key, label: t.name, h: { p: key[0] === '+' ? 0.6 : -0.6, a: key[1] === '+' ? 0.6 : -0.6, d: 0 } }));
  return { list, x: { ...core, d: 0 }, w: { ...core.w, d: 1 }, tau: 0.35, center: { p: 0, a: 0, d: 0 } };
}

function coreOf(ctx) {
  const innate = axesOf(ctx.innate);
  const q1 = resolveAnswer('q1', ctx.answers?.q1);
  return clampV(q1 ? add(innate, q1.option.vec, 0.5) : innate);
}

const entropy = (ps) => -ps.reduce((s, p) => s + (p > 1e-12 ? p * Math.log2(p) : 0), 0);
const normalize = (ps) => { const s = ps.reduce((a, b) => a + b, 0) || 1; return ps.map((p) => p / s); };
const KAPPA = 4, VARIETY = 0.6;

export function resolveAnswer(slot, value) {
  if (!value) return null;
  const [qid, oid] = String(value).split('.');
  const question = POOLS[slot].find((q) => q.id === qid);
  const option = question && question.options.find((o) => o.id === oid);
  return option ? { question, option } : null;
}

/**
 * いまの手相から「まだ見分けられていない候補」を推定し、答えでそれを最もよく分けられる問いを選ぶ。
 * 期待情報利得 IG(q) = H(P) − Σ_o P(o)·H(P(h|o))。十分に役立つ問いの中から IG に比例してランダムに選び、最近出た問いは後回しにする
 */
export function chooseQuestion(slot, ctx, opts = {}) {
  const H = hypotheses(slot, ctx);
  const dist2 = (c) => ['p', 'a', 'd'].reduce((s, k) => s + ((H.x[k] - c.h[k]) ** 2) * (H.w[k] ?? 1), 0);
  const prior = normalize(H.list.map((c) => Math.exp(-dist2(c) / H.tau)));
  const h0 = entropy(prior);
  const ranking = POOLS[slot].map((q) => {
    const mean = [0, 1, 2].map((k) => q.options.reduce((s, o) => s + o.vec[k], 0) / q.options.length);
    const dirs = q.options.map((o) => { const v = o.vec.map((x, k) => x - mean[k]); const n = Math.hypot(...v) || 1; return v.map((x) => x / n); });
    const lik = H.list.map((c) => normalize(dirs.map((u) => Math.exp(KAPPA * ((c.h.p - H.center.p) * u[0] + (c.h.a - H.center.a) * u[1] + (c.h.d - H.center.d) * u[2])))));
    let expH = 0;
    q.options.forEach((_, oi) => {
      const joint = prior.map((p, hi) => p * lik[hi][oi]);
      const po = joint.reduce((s, x) => s + x, 0);
      if (po > 0) expH += po * entropy(joint.map((x) => x / po));
    });
    return { id: q.id, question: q, ig: h0 - expH };
  }).sort((a, b) => b.ig - a.ig || a.id.localeCompare(b.id));
  const top = prior.map((p, i) => ({ ...H.list[i], p })).sort((a, b) => b.p - a.p).slice(0, 2);
  const recent = opts.recent || [];
  const best = ranking[0].ig;
  const useful = ranking.filter((r) => r.ig >= best * VARIETY);
  const fresh = useful.filter((r) => !recent.includes(r.id));
  const wider = ranking.filter((r) => r.ig >= best * 0.4 && !recent.includes(r.id));
  const cands = fresh.length ? fresh : wider.length ? wider : useful;
  let chosen = cands[0];
  if (opts.rand) {
    const tot = cands.reduce((t, r) => t + Math.max(r.ig, 1e-6), 0);
    let u = opts.rand() * tot;
    chosen = cands.find((r) => (u -= Math.max(r.ig, 1e-6)) <= 0) || cands[cands.length - 1];
  }
  return { question: chosen.question, ranking, top, entropy: h0 };
}

// ---------- 3. 鑑定 ----------
function hashString(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pct = (v) => Math.round(clamp(v, 0, 1) * 100);
const stars = (v) => Math.max(1, Math.min(5, Math.round(1 + clamp(v, 0, 1) * 4)));

function addMonths(date, m) { const d = new Date(date.getFullYear(), date.getMonth() + m, 1); return `${d.getFullYear()}年${d.getMonth() + 1}月`; }

const ALL_LINES = { ...lineNames, ...secondaryLineNames };

const FATE_START = { WRIST: '手首の近く', LIFE_LINE: '生命線', LUNA: '月丘（小指側の手首寄り）', MID_PALM: '掌の途中' };
const FATE_END = { UNDER_MIDDLE: '中指のつけ根（土星丘）', HEART_LINE: '感情線のあたり', HEAD_LINE: '頭脳線のあたり', MID_PALM: '掌の中ほど' };
function routeOf(f) {
  const a = FATE_START[f.start_zone], b = FATE_END[f.end_zone];
  return a && b ? `${a}から${b}まで` : null;
}

function lineCards(features, knowledge) {
  return Object.entries(ALL_LINES).map(([key, name]) => {
    const f = features[key];
    if (!det(f)) return { key, name, detected: false, text: knowledge.absent?.[key] || '写真からは、この線の形を確かめられませんでした。' };
    return {
      key, name, detected: true, length: pct(f.length_norm / 0.75), clarity: pct(f.clarity), confidence: pct(f.confidence ?? 0.6),
      shape: f.shape_model === 'STRAIGHT' ? 'まっすぐ' : 'ゆるやかな弧',
      text: lineReading(knowledge.rules[key], f) || '線の候補が見つかりました。形を図で確かめてみましょう。',
      fork: f.branch_type && f.branch_type !== 'UNASSESSED',
      // 運命線は、どこから始まりどこで終わるかを添える
      route: key === 'fate_line' ? routeOf(f) : null,
    };
  });
}

/**
 * input = { innate: features, acquired: features|null, answers: {q1,q2,q3}, profile: {theme, dominant, name, birthday}, date: Date, code: string }
 */
export function diagnose(input, knowledge) {
  const { innate, acquired, answers = {}, profile = {}, date = new Date() } = input;
  const ctx = { innate, acquired, answers };
  const ans = Object.fromEntries(['q1', 'q2', 'q3'].map((k) => [k, resolveAnswer(k, answers[k])]));
  const ai = axesOf(innate);
  const aa = acquired ? axesOf(acquired) : null;
  const core = coreOf(ctx);
  const archetypeKey = sign(core.p) + sign(core.a) + sign(core.d);
  const archetype = { key: archetypeKey, ...ARCHETYPES[archetypeKey] };

  // これから：利き手 − 反対の手（変化の向き）＋ 2問目の答え
  let mom = aa ? { p: aa.p - ai.p, a: aa.a - ai.a, d: aa.d - ai.d } : { p: 0, a: 0, d: 0 };
  if (ans.q2) mom = add(mom, ans.q2.option.vec, 0.5);
  const axis = ['p', 'a', 'd'].sort((x, y) => Math.abs(mom[y]) - Math.abs(mom[x]))[0];
  const futureKey = axis + sign(mom[axis]);
  const momentum = Math.round(Math.min(1, Math.hypot(mom.p, mom.a, mom.d) / 1.2) * 100);
  const future = {
    key: futureKey, ...FUTURES[futureKey], momentum,
    timeline: FUTURES[futureKey].steps.map((text, i) => ({ label: ['1ヶ月後', '3ヶ月後', '半年後'][i], when: addMonths(date, [1, 3, 6][i]), text })),
  };

  // 恋のかたち
  let lv = { p: core.p, a: core.a };
  if (ans.q3) lv = { p: lv.p + 0.5 * ans.q3.option.vec[0], a: lv.a + 0.5 * ans.q3.option.vec[1] };
  const loveKey = sign(lv.p) + sign(lv.a);
  const love = { key: loveKey, ...LOVES[loveKey] };

  // 5つの特性（0〜100）
  const now = acquired || innate;
  const f = (k) => now[k];
  const vis = (k) => (det(f(k)) ? f(k).clarity * 0.6 + Math.min(1, f(k).length_norm / 0.7) * 0.4 : 0.25);
  const flow = ['fate_line', 'sun_line', 'mercury_line'].reduce((s, k) => s + (det(f(k)) ? 0.25 + 0.08 * f(k).clarity : 0.05), 0);
  const traits = [
    { label: '生命力', v: pct(0.15 + 0.8 * vis('life_line')) },
    { label: '思考力', v: pct(0.15 + 0.8 * vis('head_line')) },
    { label: '感受性', v: pct(0.15 + 0.8 * vis('heart_line')) },
    { label: '行動力', v: pct(0.5 + 0.45 * core.a) },
    { label: '運の流れ', v: pct(0.2 + flow) },
  ];
  const topTrait = [...traits].sort((x, y) => y.v - x.v)[0];

  // 運勢の星（線の見え方 × 軸）
  const theme = THEMES.find((t) => t.id === profile.theme) || THEMES[THEMES.length - 1];
  const fortunes = [
    { label: '恋愛', v: stars(0.35 + 0.35 * vis('heart_line') + 0.2 * Math.max(0, lv.p)) },
    { label: '仕事', v: stars(0.25 + 0.3 * vis('head_line') + (det(f('fate_line')) ? 0.25 : 0.05) + 0.1 * Math.max(0, mom.d)) },
    { label: '金運', v: stars(0.25 + (det(f('mercury_line')) ? 0.25 : 0.05) + (det(f('sun_line')) ? 0.2 : 0.05) + 0.2 * vis('head_line')) },
    { label: '健康', v: stars(0.3 + 0.6 * vis('life_line')) },
  ];

  // ラッキー（いまの手を補う向き）
  const rand = mulberry32(hashString(input.code || JSON.stringify([archetypeKey, futureKey, loveKey])));
  const target = { p: 0.5 - 0.5 * (aa || core).p, a: 0.3 - 0.5 * (aa || core).a, d: 0.2 - 0.5 * (aa || core).d };
  const near = (list) => list.map((c) => ({ c, s: Math.hypot(c.p[0] - target.p, c.p[1] - target.a, c.p[2] - target.d) + rand() * 0.25 })).sort((x, y) => x.s - y.s)[0].c;
  const lucky = {
    color: near(WA_COLORS), item: near(ITEMS),
    action: ACTIONS[Math.floor(rand() * ACTIONS.length)], day: DAYS[Math.floor(rand() * DAYS.length)],
    number: 1 + Math.floor(rand() * 9),
  };

  // 線ごと・テーマ別の読み方（知識ベースのルール）
  const lines = { innate: lineCards(innate, knowledge), acquired: acquired ? lineCards(acquired, knowledge) : null };
  const topics = topicReadings(knowledge.topics, now);
  const focus = theme.topic;
  topics.sort((x, y) => (y.id === focus) - (x.id === focus));
  const overall = overallReading(knowledge, now);

  // 両手の比較
  const comparison = acquired ? Object.entries(ALL_LINES).map(([key, name]) => {
    const a = innate[key], b = acquired[key];
    return { key, name, innate: det(a) ? pct(a.length_norm / 0.75) : null, acquired: det(b) ? pct(b.length_norm / 0.75) : null };
  }) : null;
  const change = aa ? Math.round(Math.min(1, Math.hypot(aa.p - ai.p, aa.a - ai.a, aa.d - ai.d) / 1.2) * 100) : null;

  // 問いの道すじ
  const path = ['q1', 'q2', 'q3'].filter((k) => ans[k]).map((slot) => {
    const sel = chooseQuestion(slot, ctx);
    return { slot, question: ans[slot].question.title, answer: ans[slot].option.label, top: sel.top.map((t) => t.label) };
  });

  // 特別なしるし（ますかけ線・神秘十字線）は、どちらかの手にあれば挙げる
  const marks = [...specialMarks(now), ...specialMarks(innate)].filter((m, k, all) => all.findIndex((x) => x.key === m.key) === k);
  const mounds = moundReadings(now);

  return {
    archetype, future, love, traits, topTrait, fortunes, lucky, lines, topics, overall, comparison, change, path, marks, mounds,
    axes: { innate: ai, acquired: aa, core }, theme,
  };
}
