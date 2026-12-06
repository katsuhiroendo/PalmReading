// てのひら日和 ― 線から読む「時期（流年法）」「丘」「前回からの変化」「ふたりの相性」
// どれも保存した文字列から組み立て直した線（decodeHand の結果）だけで計算するので、URL・記録から開いても同じ結果になります。

const round1 = (x) => Math.round(x);
const det = (f) => f?.status === 'DETECTED';
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function arcLength(path, upto = path.length - 1) {
  let d = 0;
  for (let i = 1; i <= upto; i++) d += dist(path[i], path[i - 1]);
  return d;
}
const nearestIndex = (path, p) => path.reduce((bi, q, i) => (dist(q, p) < dist(path[bi], p) ? i : bi), 0);

/** 2本の線が交わる（近づく）ところ。a の点を返す */
function crossing(a, b, tol = 0.03) {
  if (!a || !b) return null;
  let best = null, bd = tol;
  for (const p of a) for (const q of b) { const d = dist(p, q); if (d < bd) { bd = d; best = p; } }
  return best;
}
/** その u での線の高さ v（いちばん近い点） */
const vAtU = (path, u) => path.reduce((a, b) => (Math.abs(b[0] - u) < Math.abs(a[0] - u) ? b : a))[1];

// ---------- 流年法 ----------
// 運命線（と太陽線）：手首を0歳、頭脳線と交わるところを35歳、中指のつけ根を90歳とする目盛り（流年法でよく使われる目安）
// 生命線：始まりを0歳とし、典型的な長さの生命線が手首に届くところを80歳とする、線に沿った目盛り
export const LIFE_SCALE = { length: 0.85, age: 80 };
const WRIST_V = 1.0, BASE_V = 0.0, HEAD_AGE = 35, TOP_AGE = 90;

export function fateAgeAt(v, headV) {
  const hv = Math.min(0.75, Math.max(0.25, headV));
  const age = v >= hv ? (HEAD_AGE * (WRIST_V - v)) / (WRIST_V - hv) : HEAD_AGE + ((TOP_AGE - HEAD_AGE) * (hv - v)) / (hv - BASE_V);
  return Math.max(0, Math.min(TOP_AGE, round1(age)));
}
export function lifeAgeAt(path, p) {
  return Math.max(0, round1((arcLength(path, nearestIndex(path, p)) / LIFE_SCALE.length) * LIFE_SCALE.age));
}

function ageOf(birthday, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday || '')) return null;
  const [y, m, d] = birthday.split('-').map(Number);
  const now = date || new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age >= 0 && age < 120 ? age : null;
}

/**
 * 線の上の目盛りから、人生の節目の目安を読む。
 * 返り値: { events: [{ age, line, title, text, at:[u,v] }], now（いまの年齢）, next（次に来る節目） }
 * 生命線の終わりを「寿命」とは読まない（伝統的な手相でも戒められている読み方）
 */
export function lifeTimeline({ paths = {}, branches = {}, features = {} }, { birthday = '', date = new Date() } = {}) {
  const events = [];
  const fate = paths.fate_line, head = paths.head_line, heart = paths.heart_line, life = paths.life_line;
  const headVFor = (path) => {
    const x = crossing(path, head);
    if (x) return x[1];
    const u = path[path.length - 1][0];
    return head ? vAtU(head, u) : 0.42;
  };
  if (fate && det(features.fate_line)) {
    const hv = headVFor(fate);
    const start = fate[0], top = fate[fate.length - 1];
    const a0 = fateAgeAt(start[1], hv);
    const fromLife = features.fate_line.start_zone === 'LIFE_LINE';
    events.push({
      age: a0, line: 'fate_line', at: start, title: a0 < 10 ? '若いころから' : `${a0}歳ごろ`,
      text: a0 < 10
        ? `運命線が手首の近くから始まっています。若いころから自分の進む道を意識し、${fromLife ? '身近な人の支えを受けながら' : '自分の力で'}歩みを重ねていく流れです。`
        : `運命線がこのあたりから始まります。${a0}歳ごろから、${fromLife ? '家族や身近な人の支えを土台に、' : ''}自分の進む道がはっきりしてくる目安です。`,
    });
    const xh = crossing(fate, head);
    if (xh && top[1] < xh[1] - 0.03 && start[1] > xh[1] + 0.03) {
      events.push({ age: HEAD_AGE, line: 'fate_line', at: xh, title: `${HEAD_AGE}歳ごろ`, text: '運命線が頭脳線を越えるところ。自分の考えで道を選びなおし、仕事や生き方の軸が定まりやすい節目です。' });
    }
    const xr = crossing(fate, heart);
    if (xr && top[1] < xr[1] - 0.02) {
      const a = fateAgeAt(xr[1], hv);
      events.push({ age: a, line: 'fate_line', at: xr, title: `${a}歳ごろ`, text: '運命線が感情線を越えるところ。人とのつながりや心から好きなことが、歩みを後押ししてくれる時期です。' });
    }
    const aTop = fateAgeAt(top[1], hv);
    if (features.fate_line.end_zone === 'UNDER_MIDDLE') {
      events.push({ age: aTop, line: 'fate_line', at: top, title: `${aTop}歳ごろまで`, text: '運命線が中指のつけ根まで届いています。年齢を重ねても目標を持ち続け、長く歩みが続いていく目安です。' });
    } else if (aTop > a0 + 5) {
      events.push({ age: aTop, line: 'fate_line', at: top, title: `${aTop}歳ごろから`, text: '運命線がこのあたりで落ち着きます。がむしゃらに進むより、築いてきたものを味わいながら自分のペースで歩む時期の目安です。' });
    }
  }
  const sun = paths.sun_line;
  if (sun && det(features.sun_line)) {
    const a = fateAgeAt(sun[0][1], headVFor(sun));
    events.push({ age: a, line: 'sun_line', at: sun[0], title: `${a}歳ごろ`, text: '太陽線が始まるところ。積み重ねてきたことが、評価や人気、喜びとして表れやすくなる目安です。' });
  }
  if (life && det(features.life_line) && branches.life_line) {
    const b = branches.life_line[0];
    const a = lifeAgeAt(life, b);
    const out = features.life_line.branch_type === 'FORK_OUTWARD';
    events.push({
      age: a, line: 'life_line', at: life[nearestIndex(life, b)], title: `${a}歳ごろ`,
      text: out ? '生命線から外へ向かう枝が分かれるところ。新しい土地や環境へ踏み出す転機の目安です。'
        : '生命線から内側へ枝が分かれるところ。家庭や足もとを見つめなおし、暮らしを整える時期の目安です。',
    });
  }
  if (life && fate && features.fate_line?.start_zone === 'LIFE_LINE') {
    const a = lifeAgeAt(life, fate[0]);
    events.push({ age: a, line: 'life_line', at: life[nearestIndex(life, fate[0])], title: `${a}歳ごろ`, text: '運命線が生命線から立ち上がるところ。まわりに支えられながら、自分の道へ歩み出す時期の目安です。' });
  }
  events.sort((x, y) => x.age - y.age);
  const now = ageOf(birthday, date);
  const next = now == null ? null : events.find((e) => e.age >= now) || null;
  return { events, now, next };
}

// ---------- 丘 ----------
export const MOUNDS = {
  jupiter: { name: '木星丘', where: '人差し指のつけ根' },
  saturn: { name: '土星丘', where: '中指のつけ根' },
  apollo: { name: '太陽丘', where: '薬指のつけ根' },
  mercury: { name: '水星丘', where: '小指のつけ根' },
  luna: { name: '月丘', where: '小指側の手首寄り' },
  venus: { name: '金星丘', where: '親指のつけ根' },
  mars2: { name: '第二火星丘', where: '小指側の掌の中ほど' },
};

/** 線がどの丘へ届いているか（どの丘の力が表れているか）を読む。返り値: [{ key, name, where, reason, text }] */
export function moundReadings(features = {}) {
  const out = [];
  const add = (key, reason, text) => out.push({ key, ...MOUNDS[key], reason, text });
  const heart = features.heart_line, head = features.head_line, life = features.life_line, fate = features.fate_line;
  if (det(heart) && heart.end_zone === 'UNDER_INDEX') add('jupiter', '感情線が人差し指のつけ根まで届いています', '理想や向上心、人を導く力をつかさどる丘です。思いやりと志の高さをあわせ持ち、まわりから頼られやすい手です。');
  if (det(fate) && fate.end_zone === 'UNDER_MIDDLE') add('saturn', '運命線が中指のつけ根まで届いています', '責任感や粘り強さ、人生の土台をつかさどる丘です。こつこつ積み上げたものが、年齢とともに確かな実りになっていきます。');
  if (det(features.sun_line)) add('apollo', '太陽線が薬指のほうへのびています', '喜びや表現、人気をつかさどる丘です。好きなことを形にするほど、まわりから認められやすくなります。');
  if (det(features.mercury_line)) add('mercury', '水星線が小指のほうへのびています', '伝える力や商才、機転をつかさどる丘です。言葉やアイデアを人とやりとりすることで運が開けます。');
  if ((det(fate) && fate.start_zone === 'LUNA') || (det(head) && head.end_zone === 'LOWER_ULNAR')) {
    add('luna', det(fate) && fate.start_zone === 'LUNA' ? '運命線が月丘から始まっています' : '頭脳線が月丘のほうへ下がっています', '想像力や感受性、人とのご縁をつかさどる丘です。感性を生かすことや、人からの引き立てが力になります。');
  }
  if (det(life) && life.max_x >= 0.42) add('venus', '生命線が大きく弧を描き、親指のつけ根のふくらみが広くとられています', '愛情や活力をつかさどる丘です。情に厚く、人やものごとを大切にするあたたかさがあります。');
  if (det(head) && head.end_zone === 'HORIZONTAL' && head.end_norm?.[0] >= 0.75) add('mars2', '頭脳線が小指側の掌の中ほどまでまっすぐのびています', '冷静さと忍耐力をつかさどる丘です。むずかしい場面でも落ち着いて筋道を立て、やり抜く力があります。');
  return out;
}

// ---------- 特別なしるし ----------
export function specialMarks(features = {}) {
  const m = features.special_marks || {};
  const out = [];
  if (m.transverse_crease === 'CANDIDATE') out.push({ key: 'transverse', name: 'ますかけ線', text: '感情線と頭脳線が一本になって掌を横切る珍しい手です。伝統的には、粘り強さと一つのことをやり抜く強運の象徴とされます。' });
  if (m.mystic_cross === 'CANDIDATE') out.push({ key: 'mystic_cross', name: '神秘十字線', text: '感情線と頭脳線のあいだに十字のしるしがあります。直感やひらめきが鋭く、目に見えない守りに助けられやすい手とされます。信じる心が、ここぞというときの力になります。' });
  return out;
}

// ---------- 前回からの変化 ----------
const LINE_NAMES = { heart_line: '感情線', head_line: '頭脳線', life_line: '生命線', fate_line: '運命線', sun_line: '太陽線', mercury_line: '水星線' };

/**
 * 前回と今回の線を比べ、写り方のちがいでは説明しにくい大きな変化だけを挙げる。
 * 返り値: [{ key, name, kind: 'appeared'|'faded'|'longer'|'shorter'|'clearer'|'fainter', text }]
 */
export function compareReadings(prev = {}, now = {}) {
  const out = [];
  for (const [key, name] of Object.entries(LINE_NAMES)) {
    const a = prev[key], b = now[key];
    if (!det(a) && det(b)) { out.push({ key, name, kind: 'appeared', text: `${name}が、前回は見つからず、今回はっきり表れました。` }); continue; }
    if (det(a) && !det(b)) { out.push({ key, name, kind: 'faded', text: `${name}が、今回は読みとれませんでした（写り方のちがいのこともあります）。` }); continue; }
    if (!det(a) || !det(b)) continue;
    const dl = b.length_norm - a.length_norm, dc = (b.clarity ?? 0) - (a.clarity ?? 0);
    if (dl >= 0.06) out.push({ key, name, kind: 'longer', text: `${name}が前回よりのびています。` });
    else if (dl <= -0.06) out.push({ key, name, kind: 'shorter', text: `${name}が前回より短く写りました。` });
    if (dc >= 0.15) out.push({ key, name, kind: 'clearer', text: `${name}が前回よりくっきりしています。` });
    else if (dc <= -0.15) out.push({ key, name, kind: 'fainter', text: `${name}が前回より薄く写りました。` });
    if (key === 'fate_line' && a.end_zone !== b.end_zone && b.end_zone === 'UNDER_MIDDLE') out.push({ key, name, kind: 'longer', text: '運命線が中指のつけ根まで届くようになりました。' });
  }
  const ma = prev.special_marks || {}, mb = now.special_marks || {};
  if (ma.mystic_cross !== 'CANDIDATE' && mb.mystic_cross === 'CANDIDATE') out.push({ key: 'mystic_cross', name: '神秘十字線', kind: 'appeared', text: '前回はなかった神秘十字線が表れました。' });
  if (ma.mystic_cross === 'CANDIDATE' && mb.mystic_cross !== 'CANDIDATE') out.push({ key: 'mystic_cross', name: '神秘十字線', kind: 'faded', text: '前回あった神秘十字線が、今回は読みとれませんでした（写り方のちがいのこともあります）。' });
  return out;
}

/** 変化のまとめの一文 */
export function changeSummary(changes) {
  const up = changes.filter((c) => ['appeared', 'longer', 'clearer'].includes(c.kind)).length;
  const down = changes.filter((c) => ['faded', 'shorter', 'fainter'].includes(c.kind)).length;
  if (!changes.length) return '前回から大きな変化はありません。いまの歩みが安定しているしるしです。';
  if (up > down) return '前回より線が育っています。この間の積み重ねが、手のひらにも表れてきました。';
  if (down > up) return '前回より控えめに写った線があります。忙しさが続いていたら、少し休む時間をとってみてください。';
  return '育った線と控えめになった線があります。ものごとの重心が移りつつある時期です。';
}

// ---------- ふたりの相性 ----------
/**
 * 2人の手相の軸（ぬくもり p・躍動 a・思考の芯 d、それぞれ -1〜1）から相性を読む。
 * ぬくもりと躍動は近いほど通じ合い、思考の芯はちがうほど補い合う、という見方。
 * a, b: { name, axes:{p,a,d}, type, love }。返り値: { score(40〜98), label, points:[{label, v, text}], text }
 */
export function compatibility(a, b) {
  const s1 = 1 - Math.abs(a.axes.p - b.axes.p) / 2;
  const s2 = 1 - Math.abs(a.axes.a - b.axes.a) / 2;
  const s3 = 0.5 + Math.abs(a.axes.d - b.axes.d) / 4;
  const score = Math.max(40, Math.min(98, Math.round(40 + 58 * (0.4 * s1 + 0.3 * s2 + 0.3 * s3))));
  const pct = (x) => Math.round(x * 100);
  const points = [
    { label: '心の温度', v: pct(s1), text: s1 >= 0.8 ? '気持ちの伝え方が似ていて、言葉にしなくても通じ合えます。' : s1 >= 0.6 ? '気持ちの表し方に少しちがいがあります。ときどき言葉にして確かめると安心です。' : '愛情の表し方がちがうふたり。相手のやり方を「その人らしさ」と受けとめると、ぐっと近づけます。' },
    { label: '歩くテンポ', v: pct(s2), text: s2 >= 0.8 ? '動き出すタイミングがそろいやすく、いっしょに何かを始めるのに向いています。' : s2 >= 0.6 ? 'テンポに少し差があります。どちらかが待つ場面を楽しめると、よい組み合わせです。' : '動く速さがちがうふたり。引っぱる役と見守る役を分けると、うまく回ります。' },
    { label: '考え方', v: pct(s3), text: s3 >= 0.75 ? '考え方がちがうからこそ、相手にない視点を補い合えます。' : s3 >= 0.6 ? '考え方にほどよいちがいがあり、相談相手として頼りになります。' : '考え方がよく似ていて、話が早いふたりです。たまには別の意見も取り入れてみて。' },
  ];
  const label = score >= 85 ? 'ひかれ合うふたり' : score >= 72 ? '支え合えるふたり' : score >= 60 ? '育てていくふたり' : 'ちがいを楽しむふたり';
  const LABEL_TEXT = {
    'ひかれ合うふたり': '一緒にいるだけで自然と心がほどける組み合わせです。',
    '支え合えるふたり': '得意なことを持ち寄って、お互いを支えられる組み合わせです。',
    '育てていくふたり': '時間をかけて歩みよるほど、関係が深まっていく組み合わせです。',
    'ちがいを楽しむふたり': 'ちがいが多いぶん、相手から新しい世界を教わる組み合わせです。',
  };
  const text = `${a.name}さん（${a.type}）と${b.name}さん（${b.type}）は「${label}」。${LABEL_TEXT[label]}`;
  return { score, label, points, text };
}

// ---------- 手直しの記録（精度の確かめ） ----------
/**
 * 確認画面で手で直した記録（写真は含まない）から、線ごとの直した回数とずれの大きさをまとめる。
 * log: [{ line, kind: 'moved'|'added'|'deleted', shift, start, end }]（ずれは掌の幅を1とした距離）
 * 返り値: [{ line, name, moved, added, deleted, total, shift, start, end }]（直した回数の多い順）
 */
export function correctionStats(log = []) {
  const by = {};
  for (const e of log) {
    if (!LINE_NAMES[e.line]) continue;
    const s = (by[e.line] ||= { line: e.line, name: LINE_NAMES[e.line], moved: 0, added: 0, deleted: 0, total: 0, _s: [], _a: [], _b: [] });
    s[e.kind] = (s[e.kind] || 0) + 1;
    s.total++;
    if (e.kind === 'moved') { s._s.push(e.shift); s._a.push(e.start); s._b.push(e.end); }
  }
  const avg = (xs) => (xs.length ? Number((xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3)) : null);
  return Object.values(by).map(({ _s, _a, _b, ...s }) => ({ ...s, shift: avg(_s), start: avg(_a), end: avg(_b) })).sort((x, y) => y.total - x.total);
}

/** 自動で見つけた線（5点）と手で直した線（5点）のずれ */
export function correctionOf(line, auto, fixed) {
  const kind = !fixed ? 'deleted' : !auto ? 'added' : 'moved';
  const e = { line, kind };
  if (kind === 'moved') {
    const d = auto.map((p, i) => dist(p, fixed[i]));
    e.shift = Number((d.reduce((a, b) => a + b, 0) / d.length).toFixed(3));
    e.start = Number(d[0].toFixed(3));
    e.end = Number(d[d.length - 1].toFixed(3));
  }
  return e;
}
