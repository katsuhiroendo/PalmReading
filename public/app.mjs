// てのひら日和 ― 画面の流れ（いろこころ と同じ進行）
// はじめの質問 → 深呼吸 → 生まれ持った手を撮る → 確認 → 問い1 → 利き手を撮る → 確認 → 問い2 → 問い3 → 鑑定中 → 結果
import { loadModel } from './vision.mjs';
import { createCapture, analyzeImageFile } from './camera.mjs';
import { encodeHand, decodeHand, spline, resample } from './palmcode.mjs';
import { LINE_KEYS } from './palmlines.mjs';
import { nextMission, missingLines, mergeShots, MAX_EXTRA_SHOTS } from './missions.mjs';
import { chooseQuestion, diagnose } from './engine.mjs';
import { ADAPT_LEAD, THEMES, DOMINANT } from './data.mjs';
import * as SH from './share.mjs';
import * as QR from './qr.mjs';
import { icon } from './icons.mjs';
import { Ambient, Sound, Music, LINE_COLORS, LINE_LABELS, drawPalm, animatePalm, renderCard, palmPoint, palmFromCanvas, enhancedPhoto } from './art.mjs';
import { calendarReading } from './calendar-reading.mjs';
import { lifeTimeline, compareReadings, changeSummary, compatibility, correctionStats, correctionOf } from './insights.mjs';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HAND_JA = { LEFT: '左手', RIGHT: '右手' };
const TINTS = ['#F3C9CF', '#F6E2C0', '#CFE0D3', '#D4E8F6', '#D9D0EA', '#F2D9C4'];

const STEPS = [
  { type: 'cap', which: 'innate' }, { type: 'q', q: 'q1' },
  { type: 'cap', which: 'acquired' }, { type: 'q', q: 'q2' }, { type: 'q', q: 'q3' },
];

const state = {
  profile: { name: '', dominant: null, theme: null, birthday: '' }, pstep: 0,
  step: -1, hands: { innate: null, acquired: null }, skipped: false, answers: {}, qviews: {},
  session: null, usedCamera: false, view: 'photo', result: null, hash: '', restored: false, own: false,
  model: null, capture: null, stopHero: null, knowledge: null, resultHand: 'acquired',
};

const knowledgeReady = fetch('knowledge.json').then((r) => r.json()).then((k) => { state.knowledge = k; return k; });

// ---------- 画面 ----------
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.removeAttribute('data-active'));
  $('#screen-' + id).setAttribute('data-active', '');
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  $('#progress').classList.toggle('show', ['capture', 'review', 'question'].includes(id));
  if (id !== 'capture') state.capture?.stop();
}

function renderProgress() {
  $('#progress').innerHTML = STEPS.map((s, i) => {
    let cls = '', style = '';
    if (s.type === 'cap' && state.hands[s.which]) { cls = 'done'; style = `background:${s.which === 'innate' ? '#B9A8D6' : '#E8A6B8'}`; }
    if (s.type === 'cap' && s.which === 'acquired' && state.skipped && i < state.step) { cls = 'done'; style = 'background:rgba(107,90,82,.2)'; }
    if (s.type === 'q' && state.answers[s.q]) { cls = 'done'; style = 'background:var(--gold)'; }
    if (i === state.step) cls += ' now';
    return `<i class="${cls}" style="${style}"></i>`;
  }).join('');
}

/** 生まれ持った手（利き手と反対）・利き手が、左右どちらか */
function handOf(which, dominant = state.profile.dominant) {
  const dom = dominant === 'L' ? 'LEFT' : 'RIGHT';
  const other = dom === 'LEFT' ? 'RIGHT' : 'LEFT';
  return which === 'acquired' ? dom : other;
}

function next() {
  state.step++;
  if (state.step >= STEPS.length) return brew();
  const s = STEPS[state.step];
  if (s.type === 'cap') renderCapture(s.which);
  else renderQuestion(s.q);
  renderProgress();
}

// ---------- はじめの質問（1ページずつ） ----------
const PROFILE_PAGES = [
  { key: 'name', title: 'お名前を教えてください', lead: 'ニックネームでも大丈夫です。鑑定結果の呼びかけと、この端末の記録に使います。' },
  { key: 'dominant', title: '利き手はどちらですか？', lead: '手相では、利き手と反対の手に<em>生まれ持った資質</em>が、利き手に<em>これまでに育てた自分</em>が表れるといわれます。' },
  { key: 'theme', title: 'いちばん気になることは？', lead: '選んだテーマの読み方を、結果のはじめにお届けします。' },
  { key: 'birthday', title: '生年月日を教えてください', lead: '手相と合わせて、生まれた日の暦（干支・星座）も読みます。<br>わからない・答えたくない場合はとばせます。' },
];

function renderProfile(i) {
  state.pstep = i;
  const page = PROFILE_PAGES[i];
  $('#pStep').textContent = `はじめに ${i + 1} / ${PROFILE_PAGES.length}`;
  $('#pDots').innerHTML = PROFILE_PAGES.map((_, k) => `<i class="${k < i ? 'done' : k === i ? 'now' : ''}"></i>`).join('');
  $('#pTitle').textContent = page.title;
  $('#pLead').innerHTML = page.lead;
  const body = $('#pBody');
  const go = () => setTimeout(() => (i + 1 < PROFILE_PAGES.length ? renderProfile(i + 1) : startBreath()), 420);
  if (page.key === 'name') {
    const p = state.profile;
    body.innerHTML = `
      <form class="nick" id="nickForm" autocomplete="off">
        <input id="nickname" type="text" maxlength="12" placeholder="例）さくら" autocomplete="nickname" aria-label="お名前（ニックネーム・任意）" value="${esc(p.name)}">
        <button class="btn btn-primary" type="submit">${p.name ? '次へ' : '次へ（空欄でもOK）'}</button>
      </form>`;
    const input = $('#nickname');
    input.addEventListener('input', () => { body.querySelector('button').textContent = input.value.trim() ? '次へ' : '次へ（空欄でもOK）'; });
    $('#nickForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.profile.name = input.value.trim();
      input.blur();
      Sound.play(0, 0.5);
      renderProfile(1);
    });
    if (matchMedia('(pointer: fine)').matches) setTimeout(() => input.focus(), 50);
  } else if (page.key === 'birthday') {
    body.innerHTML = `
      <form class="birth" id="birthForm">
        <input id="birthday" type="date" min="1900-01-01" max="${new Date().toISOString().slice(0, 10)}" value="${esc(state.profile.birthday)}" aria-label="生年月日">
        <div class="row">
          <button class="btn btn-primary" type="submit">次へ</button>
          <button class="btn btn-ghost" type="button" id="skipBirth">とばす</button>
        </div>
      </form>`;
    $('#birthForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = $('#birthday').value;
      state.profile.birthday = calendarReading(v) ? v : '';
      Sound.play(3, 0.5);
      go();
    });
    $('#skipBirth').addEventListener('click', () => { state.profile.birthday = ''; go(); });
  } else {
    const opts = page.key === 'dominant'
      ? DOMINANT.map((d) => ({ v: d.id, label: d.label, inner: `<b class="glyph">${d.glyph}</b>` }))
      : THEMES.map((t) => ({ v: t.id, label: t.label, inner: icon(t.icon) }));
    body.innerHTML = `<div class="cards p-cards ${page.key}">${opts.map((o, k) => `
      <button class="card-opt ${state.profile[page.key] === o.v ? 'chosen' : ''}" data-v="${o.v}">
        <span class="icon-wrap" style="--ic:${TINTS[k % TINTS.length]}">${o.inner}</span><span>${o.label}</span>
      </button>`).join('')}</div>`;
    body.querySelectorAll('.card-opt').forEach((b, k) => b.addEventListener('click', () => {
      state.profile[page.key] = b.dataset.v;
      body.querySelectorAll('.card-opt').forEach((x) => x.classList.toggle('chosen', x === b));
      Sound.play(k + 1, 0.6);
      go();
    }));
  }
  $('#pBack').textContent = i === 0 ? 'トップへもどる' : 'もどる';
  show('profile');
}

function startBreath() {
  show('breath');
  const txt = $('#breathText');
  txt.textContent = '吸って…';
  const t1 = setTimeout(() => { txt.textContent = '吐いて…'; }, 4000);
  const t2 = setTimeout(go, 8000);
  function go() { clearTimeout(t1); clearTimeout(t2); state.step = -1; next(); }
  $('#skipBreath').onclick = go;
}

// ---------- 撮影 ----------
// 1枚目を撮ったあと、見つからない線があれば「撮影条件を変えた追加撮影」で探す（missions.mjs）。
// 撮った写真はすべて同じ掌の座標にそろえてあるので、線ごとに最もはっきり写った写真から選び直す。
function ensureModel() {
  state.modelPromise ??= loadModel().then((m) => { state.model = m; return m; }).catch((e) => { state.modelPromise = null; throw e; });
  return state.modelPromise;
}

const TIPS_HTML = document.querySelector('.tips')?.innerHTML || '';
const CHECK_LABELS = { hand: '手の向き', size: '大きさ', angle: '角度', light: '明るさ', focus: 'ピント' };

function renderCapture(which) {
  state.session = { which, hand: handOf(which), shots: [], tried: new Set(), baseline: null, mission: null, merged: null };
  renderCaptureScreen();
}

/** 撮影画面（1枚目／追加撮影の共通） */
function renderCaptureScreen() {
  const ses = state.session;
  const { which, hand, mission } = ses;
  const k = state.knowledge?.hands || {};
  const n = ses.shots.length;
  if (mission) {
    $('#capLayer').textContent = `${HAND_JA[hand]} ・ 追加撮影 ${n} / ${MAX_EXTRA_SHOTS}`;
    $('#capTitle').textContent = mission.title;
    $('#capStory').innerHTML = `探している線：<em>${esc(mission.lines)}</em><br>枠で示した場所を手がかりに、条件がそろうと<em>自動で撮影</em>します。`;
    document.querySelector('.tips').innerHTML = mission.steps.map((t, i) => `<li><b>${['一', '二', '三'][i]}</b>${esc(t)}</li>`).join('');
  } else {
    $('#capLayer').textContent = which === 'innate' ? '1 / 2 ・ 生まれ持った手' : '2 / 2 ・ 利き手';
    $('#capTitle').textContent = `${HAND_JA[hand]}の手のひらを撮りましょう`;
    $('#capStory').innerHTML = `${esc(which === 'innate' ? k.innate : k.acquired)}<br>枠の中に手のひらを向けて、少しのあいだ止めてください。条件がそろうと<em>自動で撮影</em>します。`;
    document.querySelector('.tips').innerHTML = TIPS_HTML;
  }
  const labels = { ...CHECK_LABELS, ...(mission?.labels || {}) };
  document.querySelectorAll('#checks li').forEach((li) => { li.textContent = labels[li.dataset.k]; li.classList.remove('ok', 'ng'); });
  $('#skipHand').hidden = !mission && which !== 'acquired';
  $('#skipHand').textContent = mission ? '追加撮影をやめて、見つかった線で進む' : 'この手は撮らずに、片手で鑑定する';
  $('#capStatus').textContent = '';
  $('#vfIdle').hidden = false;
  $('#vfMsg').hidden = true;
  $('#holdRing').classList.remove('show');
  $('#shutterBtn').hidden = true; $('#flipBtn').hidden = true;
  $('#camBtn').hidden = false; $('#camBtn').disabled = false; $('#camBtn').textContent = 'カメラをひらく';
  $('#nativeCamBtn').hidden = !matchMedia('(pointer: coarse)').matches;
  $('#video').classList.remove('live');
  // 置き方の見本：1枚目は線なしの手、追加撮影は見つかった線と大きく写す部位
  const host = $('#vfHand');
  host.innerHTML = '<canvas></canvas>';
  const m = ses.merged;
  drawPalm(host.firstChild, m ? m.paths : {}, {}, { hand, scale: 0.6, region: mission?.region });
  state.capture?.setMission(mission, ses.baseline);
  if (state.capture) state.capture.expectedHand = hand;
  show('capture');
  ensureModel().catch((e) => { $('#capStatus').textContent = e.message; });
  // 追加撮影では、さっきまでカメラを使っていたらそのまま開く
  if (mission && state.usedCamera) openCamera(state.capture?.facing);
}

function setChecks(checks) {
  document.querySelectorAll('#checks li').forEach((li) => {
    const v = checks ? checks[li.dataset.k] : undefined;
    li.classList.toggle('ok', v === true);
    li.classList.toggle('ng', v === false);
  });
}

async function openCamera(facing) {
  const btn = $('#camBtn');
  btn.disabled = true; btn.textContent = '準備しています…';
  $('#capStatus').textContent = '手の検出モデルを読み込んでいます…';
  try {
    const model = await ensureModel();
    const ses = state.session;
    state.capture ??= createCapture({
      video: $('#video'), overlay: $('#overlay'), model, expectedHand: ses.hand,
      onStatus: ({ checks, message, hold, shooting }) => {
        if (checks !== null) setChecks(checks);
        const msg = $('#vfMsg');
        msg.hidden = !message; msg.textContent = message || '';
        $('#holdRing').classList.toggle('show', hold > 0);
        $('#holdRing .arc').style.strokeDashoffset = String(119.4 * (1 - hold));
        if (shooting) $('#capStatus').textContent = '';
      },
      onShutter: () => {
        const f = $('#flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
        Sound.shutter();
      },
      onCaptured: (out) => handleShot(out),
      onError: (e) => { $('#capStatus').textContent = e.message || '撮影できませんでした'; },
    });
    state.capture.expectedHand = state.session.hand;
    state.capture.setMission(state.session.mission, state.session.baseline);
    const pref = facing || (matchMedia('(pointer: coarse)').matches ? 'environment' : 'user');
    const info = await state.capture.start(pref);
    state.usedCamera = true;
    $('#video').classList.add('live');
    $('#vfIdle').hidden = true;
    btn.hidden = true;
    $('#shutterBtn').hidden = false;
    $('#flipBtn').hidden = info.devices < 2;
    $('#capStatus').textContent = state.session.mission ? ''
      : info.facing === 'user' ? '画面に向けて手のひらを見せてください。'
      : 'もう一方の手でスマートフォンを持ち、手のひらを上から写してください。';
  } catch (e) {
    btn.disabled = false; btn.textContent = 'カメラをひらく';
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    $('#capStatus').textContent = denied
      ? 'カメラを使えませんでした。ブラウザの設定でカメラを許可するか、「画像から選ぶ」をお使いください。'
      : (e.message || 'カメラを起動できませんでした。「画像から選ぶ」もお使いいただけます。');
  }
}

async function useFile(file) {
  if (!file) return;
  const ses = state.session;
  $('#capStatus').textContent = '写真を読みとっています…';
  try {
    const model = await ensureModel();
    state.capture?.stop();
    const out = await analyzeImageFile(file, model, ses.hand, { mission: ses.mission, baseline: ses.baseline });
    handleShot(out);
  } catch (e) {
    $('#capStatus').textContent = e.message || '写真を読みとれませんでした';
  }
}

/** 1枚撮るごとに：全部の写真から線を選び直し、見つかった線・次の撮影条件を決める */
function handleShot(out) {
  const ses = state.session;
  const before = ses.merged ? missingLines(ses.merged.features) : LINE_KEYS;
  const mission = ses.mission;
  if (!mission) {
    ses.shots = [{ det: out.det, photo: out.photo, quality: out.quality, warnings: out.warnings || [], label: '1枚目' }];
    ses.baseline = { ratio: out.quality?.ratio || out.metrics?.ratio || 0.8 };
  } else {
    ses.tried.add(mission.key);
    ses.shots.push({ det: out.det, photo: out.photo, quality: out.quality, warnings: out.warnings || [], label: mission.short, mission });
  }
  rebuild();
  const after = missingLines(ses.decoded.features);
  ses.found = mission ? before.filter((k) => !after.includes(k)) : [];
  ses.lastMission = mission;
  ses.mission = null;
  state.capture?.setMission(null, ses.baseline);
  toReview();
}

/** 全部の写真から線を選び直し、手で直した線を上書きして、保存する形（文字列）に一度通す（鑑定と同じ値で確認する） */
function rebuild() {
  const ses = state.session;
  ses.edits ||= {};
  const merged = mergeShots(ses.shots.map((s) => ({ det: s.det })));
  ses.merged = merged;
  ses.auto = decodeHand(encodeHand(merged));
  const paths = { ...ses.auto.paths }, branches = { ...ses.auto.branches }, features = { ...ses.auto.features };
  for (const [k, pts] of Object.entries(ses.edits)) {
    delete branches[k];
    if (!pts) { delete paths[k]; features[k] = { status: 'UNRESOLVED' }; continue; }
    paths[k] = spline(pts, 8);
    const prev = features[k]?.status === 'DETECTED' ? features[k] : { clarity: 0.6, breaks: 0, shape_model: 'CURVE' };
    // 手で直した線は「確かな線」として扱う。分かれ目は形が変わったので読み直さない
    features[k] = { ...prev, confidence: 1, branch_type: 'UNASSESSED' };
  }
  ses.code = encodeHand({ paths, branches, features });
  ses.decoded = decodeHand(ses.code);
}

// ---------- 手で線を直す ----------
// 線の典型的な通り道（掌の座標・読む向き）。見つからなかった線を手で足すときの出発点
const TEMPLATES = {
  heart_line: [[0.97, 0.22], [0.78, 0.21], [0.58, 0.18], [0.4, 0.15], [0.22, 0.12]],
  head_line: [[0.04, 0.3], [0.24, 0.36], [0.44, 0.41], [0.62, 0.46], [0.8, 0.5]],
  life_line: [[0.12, 0.24], [0.22, 0.41], [0.28, 0.58], [0.33, 0.75], [0.37, 0.92]],
  fate_line: [[0.5, 0.95], [0.48, 0.78], [0.46, 0.6], [0.44, 0.42], [0.42, 0.25]],
  sun_line: [[0.65, 0.7], [0.645, 0.55], [0.64, 0.4], [0.635, 0.24], [0.63, 0.08]],
  mercury_line: [[0.69, 0.85], [0.72, 0.67], [0.76, 0.49], [0.79, 0.3], [0.84, 0.12]],
};
const editPoints = (k) => {
  const ses = state.session;
  if (k in ses.edits) return ses.edits[k];
  const p = ses.auto.paths[k];
  return p ? resample(p, 5) : null;
};

function setEditing(on) {
  const ses = state.session;
  ses.editing = on;
  if (on && state.view === 'diagram') state.view = 'enhanced';
  if (on) return selectEditLine(ses.editKey || LINE_KEYS.find((k) => !ses.decoded.paths[k]) || 'heart_line');
  ses.editKey = null;
  toReview({ quiet: true });
}

function selectEditLine(k) {
  const ses = state.session;
  ses.editKey = k;
  // 見つからなかった線は、典型的な位置に仮の線を置いてから動かしてもらう
  if (!editPoints(k)) { ses.edits[k] = TEMPLATES[k].map((p) => [...p]); rebuild(); }
  toReview({ quiet: true });
}

function editAction(kind) {
  const ses = state.session, k = ses.editKey;
  if (!k) return;
  if (kind === 'delete') ses.edits[k] = null;
  else delete ses.edits[k];
  rebuild();
  toReview({ quiet: true });
}

function attachEditor() {
  const canvas = $('#revCanvas');
  let drag = null;
  const toPalm = (e) => {
    const r = canvas.getBoundingClientRect();
    return palmFromCanvas((e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height), state.session.hand);
  };
  canvas.addEventListener('pointerdown', (e) => {
    const ses = state.session;
    if (!ses?.editing || !ses.editKey) return;
    const [u, v] = toPalm(e);
    const pts = editPoints(ses.editKey);
    if (!pts) return;
    let best = -1, bd = 0.07;
    pts.forEach(([a, b], i) => { const d = Math.hypot(a - u, b - v); if (d < bd) { bd = d; best = i; } });
    if (best < 0) {
      // つまみ以外に触れたら、近くの別の線を選ぶ
      let pick = null, pd = 0.035;
      for (const k of LINE_KEYS) for (const [a, b] of ses.decoded.paths[k] || []) { const d = Math.hypot(a - u, b - v); if (d < pd) { pd = d; pick = k; } }
      if (pick && pick !== ses.editKey) selectEditLine(pick);
      return;
    }
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drag = { pts: pts.map((p) => [...p]), i: best };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [u, v] = toPalm(e);
    drag.pts[drag.i] = [Math.max(-0.08, Math.min(1.08, u)), Math.max(-0.1, Math.min(1.06, v))];
    const ses = state.session;
    const paths = { ...ses.decoded.paths, [ses.editKey]: spline(drag.pts, 8) };
    drawReview({ paths, handles: drag.pts });
  });
  const end = () => {
    if (!drag) return;
    const ses = state.session;
    ses.edits[ses.editKey] = drag.pts;
    drag = null;
    rebuild();
    toReview({ quiet: true });
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

// ---------- 撮影の確認 ----------
const PRIMARY_LINES = ['heart_line', 'head_line', 'life_line'];

function toReview({ quiet = false } = {}) {
  const ses = state.session;
  const { which, hand, decoded } = ses;
  if (!quiet) { state.view = 'photo'; ses.editing = false; ses.editKey = null; }
  $('#revLayer').textContent = `${which === 'innate' ? '生まれ持った手' : '利き手'}（${HAND_JA[hand]}）・ 写真 ${ses.shots.length}枚`;
  const f = decoded.features;
  // 手で消した線は「ない線」と決めたものなので、もう探さない
  const missing = missingLines(f).filter((k) => !(k in (ses.edits || {})));
  const primaryMissing = missing.filter((k) => PRIMARY_LINES.includes(k));
  const extra = ses.shots.length - 1;
  const next = nextMission(missing, ses.tried, extra);
  ses.next = next;
  const names = (keys) => keys.map((k) => LINE_LABELS[k]).join('・');
  let story = '';
  if (ses.lastMission) {
    story = ses.found.length
      ? `<em>${names(ses.found)}</em>が見つかりました。`
      : `「${esc(ses.lastMission.short)}」では${esc(ses.lastMission.lines)}を確かめられませんでした。`;
    story += '<br>';
  }
  if (!missing.length) story += Object.values(ses.edits || {}).some((p) => !p) ? '線をすべて確かめました。' : '6本の線をすべて読みとれました。';
  else if (!primaryMissing.length) story += `基本の3本を読みとれました。${names(missing)}はまだ見つかっていません。`;
  else story += `${names(primaryMissing)}がまだ見つかっていません。`;
  if (missing.length && next) {
    story += `<br>次は撮影の条件を変えて探します ― <em>${esc(next.short)}</em>（${esc(next.lines)}）。`;
    if (!primaryMissing.length) story += '<br><small>運命線・太陽線・水星線は、もともと薄い・ない人も多い線です。探さずに進んでも大丈夫です。</small>';
  } else if (missing.length) {
    story += `<br>撮影の条件を変えて試しても見つからなかった線は、<em>この手にははっきり表れていない線</em>として鑑定します。`;
  }
  if (decoded.paths.transverse) story += '<br>感情線と頭脳線がつながった<em>ますかけ線</em>の候補があります。';
  if (decoded.features.special_marks?.cross_arms) story += '<br>感情線と頭脳線のあいだに<em>神秘十字線</em>の候補があります。';
  const warnings = ses.shots[ses.shots.length - 1].warnings;
  if (warnings.length) story += `<br><small>${warnings.map(esc).join('／')}</small>`;
  const edited = Object.keys(ses.edits || {}).filter((k) => ses.edits[k]);
  const removed = Object.keys(ses.edits || {}).filter((k) => !ses.edits[k]);
  if (ses.editing) {
    const k = ses.editKey;
    story = `<em>${LINE_LABELS[k]}</em>を直しています。図の丸いつまみを指で動かして、写真のしわに重ねてください。`
      + '<br><small>下の線の名前を押すと、直す線を切りかえます。「しわを強調」にすると、しわがモノクロで浮かびあがって見やすくなります。</small>';
  } else if (edited.length || removed.length) {
    const said = [edited.length ? `${names(edited)}は手で直しました` : '', removed.length ? `${names(removed)}は手で消しました` : ''].filter(Boolean).join('。');
    story += `<br><small>${said}。</small>`;
  }
  $('#revStory').innerHTML = story;
  const src = ses.merged.sources || {};
  $('#revLines').innerHTML = [...LINE_KEYS, 'transverse'].filter((k) => k !== 'transverse' || decoded.paths.transverse).map((k) => {
    const on = Boolean(decoded.paths[k]);
    const from = on && ses.shots.length > 1 && src[k] != null ? `・${ses.shots[src[k]].label}` : '';
    const conf = k in (ses.edits || {}) ? (on ? '手で修正' : '手で消去') : on && f[k] ? `${Math.round((f[k].confidence ?? 0.5) * 100)}%${from}` : on ? '' : '見つからず';
    const cls = [on ? '' : 'off', ses.found?.includes(k) ? 'new' : '', ses.editing && k !== 'transverse' ? 'pick' : '', ses.editKey === k ? 'sel' : ''].join(' ');
    return `<li class="${cls}" data-key="${k}" style="--c:${LINE_COLORS[k]}"><i></i>${LINE_LABELS[k]}<small>${conf}</small></li>`;
  }).join('');
  const q = ses.shots[0].quality || {};
  $('#revMeta').textContent = `鮮明さ ${q.sharpness ?? '-'} ・ ％は線の確からしさ${extra ? ` ・ 追加撮影 ${extra}回` : ''}`;
  const search = $('#searchBtn');
  search.hidden = !(missing.length && next);
  search.textContent = primaryMissing.length ? `見つからない線を探す（${next?.short || ''}）` : `補助線も探す（${next?.short || ''}）`;
  search.className = `btn ${primaryMissing.length ? 'btn-primary' : 'btn-ghost'}`;
  $('#acceptBtn').className = `btn ${primaryMissing.length && next ? 'btn-ghost' : 'btn-primary'}`;
  $('#acceptBtn').textContent = primaryMissing.length && next ? 'このまま進む' : 'この手で進む';
  $('#retakeBtn').textContent = ses.lastMission ? 'いまの追加撮影をやり直す' : '撮り直す';
  $('#editBtn').textContent = ses.editing ? '直し終える' : '線を手で直す';
  $('#editBar').hidden = !ses.editing;
  if (ses.editing) {
    const k = ses.editKey;
    $('#editDelete').hidden = !decoded.paths[k];
    $('#editReset').hidden = !(k in ses.edits);
  }
  for (const id of ['#searchBtn', '#acceptBtn', '#retakeBtn']) if (ses.editing) $(id).hidden = true;
  if (!ses.editing) { $('#acceptBtn').hidden = false; $('#retakeBtn').hidden = false; }
  $('#revCanvas').classList.toggle('editing', Boolean(ses.editing));
  drawReview();
  if (!quiet) Sound.chord(ses.found?.length ? [0, 2, 4, 7] : [0, 2, 4]);
  show('review');
}

function drawReview(live = null) {
  const ses = state.session;
  if (!ses?.decoded) return;
  const photo = ses.shots[0].photo;
  const bg = state.view === 'photo' ? photo : state.view === 'enhanced' ? enhancedPhoto(photo) : null;
  const k = ses.editing ? ses.editKey : null;
  drawPalm($('#revCanvas'), live?.paths || ses.decoded.paths, ses.decoded.branches, {
    hand: ses.hand, photo: bg, scale: 1, focus: k, cross: ses.decoded.features.special_marks?.cross_arms,
    handles: k ? { pts: live?.handles || editPoints(k) || [], color: LINE_COLORS[k] } : null,
  });
  document.querySelectorAll('#revToggle button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
}

function startMission() {
  const ses = state.session;
  if (!ses.next) return;
  ses.mission = ses.next;
  Sound.play(3, 0.5);
  renderCaptureScreen();
}

function retake() {
  const ses = state.session;
  if (!ses.lastMission) return renderCapture(ses.which);
  // 直前の追加撮影を取り消して、同じ条件でもう一度
  ses.shots.pop();
  ses.tried.delete(ses.lastMission.key);
  rebuild();
  ses.mission = ses.lastMission;
  ses.lastMission = null;
  renderCaptureScreen();
}

const CORRECTIONS_KEY = 'tenohira:corrections';
const readCorrections = () => { try { return JSON.parse(localStorage.getItem(CORRECTIONS_KEY) || '[]'); } catch { return []; } };
/** 手で直した線を、写真なしで（線の5点だけ）この端末に記録する。どの線をよく直すかで、読みとりの精度を確かめるため */
function logCorrections(ses) {
  const edits = ses.edits || {};
  if (!Object.keys(edits).length) return;
  const r3 = (p) => p.map(([u, v]) => [Number(u.toFixed(3)), Number(v.toFixed(3))]);
  const log = readCorrections();
  for (const [k, pts] of Object.entries(edits)) {
    const auto = ses.auto.paths[k] ? resample(ses.auto.paths[k], 5) : null;
    log.push({ t: Date.now(), hand: ses.hand, ...correctionOf(k, auto, pts), auto: auto && r3(auto), fixed: pts && r3(pts) });
  }
  try { localStorage.setItem(CORRECTIONS_KEY, JSON.stringify(log.slice(-300))); } catch { /* 保存できなくても鑑定は続ける */ }
}

function acceptHand() {
  const ses = state.session;
  logCorrections(ses);
  state.hands[ses.which] = { code: ses.code, decoded: ses.decoded, photo: ses.shots[0].photo, hand: ses.hand, shots: ses.shots.length };
  if (ses.which === 'acquired') state.skipped = false;
  state.session = null;
  Sound.play(5, 0.7);
  next();
}

// ---------- 問い ----------
const HISTORY_KEY = 'tenohira:asked';
const recentAsked = () => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; } };
function rememberAsked(ids) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify([...ids, ...recentAsked().filter((x) => !ids.includes(x))].slice(0, 9))); } catch { /* noop */ }
}
const shuffle = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const features = (which) => state.hands[which]?.decoded.features || null;

function renderQuestion(qid) {
  const slots = ['q1', 'q2', 'q3'];
  const sig = JSON.stringify([state.hands.innate?.code, state.hands.acquired?.code, slots.slice(0, slots.indexOf(qid)).map((k) => state.answers[k])]);
  let view = state.qviews[qid];
  if (!view || view.sig !== sig) {
    const sel = chooseQuestion(qid, { innate: features('innate'), acquired: features('acquired'), answers: state.answers }, { rand: Math.random, recent: recentAsked() });
    const leads = ADAPT_LEAD[qid];
    view = state.qviews[qid] = { sig, q: sel.question, order: shuffle(sel.question.options),
      lead: leads[Math.floor(Math.random() * leads.length)](sel.top[0].label, sel.top[1].label) };
  }
  const q = view.q;
  $('#qTitle').textContent = q.title;
  $('#qLead').innerHTML = `${esc(view.lead)}<br>${esc(q.lead)}`;
  $('#qCards').innerHTML = view.order.map((o, i) => `
    <button class="card-opt ${state.answers[qid] === `${q.id}.${o.id}` ? 'chosen' : ''}" data-id="${q.id}.${o.id}">
      <span class="icon-wrap" style="--ic:${TINTS[i % TINTS.length]}">${icon(o.icon)}</span><span>${esc(o.label)}</span>
    </button>`).join('');
  $('#qCards').querySelectorAll('.card-opt').forEach((b, i) => b.addEventListener('click', () => {
    state.answers[qid] = b.dataset.id;
    b.classList.add('chosen');
    Sound.play(i + 2, 0.7);
    setTimeout(next, 460);
  }));
  show('question');
}

// ---------- 鑑定中 ----------
async function brew() {
  show('brew');
  const orb = $('#brewOrb');
  ['#E8A6B8', '#B9A8D6', '#F2C36B', '#8FC4A2'].forEach((c, k) => orb.style.setProperty('--o' + (k + 1), c));
  Ambient.swirl(true);
  Sound.chord([0, 2, 4, 7]);
  const msgs = ['線の長さと向きを測っています…', '両手のちがいを比べています…', '答えてくれた問いを重ねています…', 'あなたの手相をまとめています…'];
  let i = 0;
  const el = $('#brewStep');
  el.textContent = msgs[0];
  const iv = setInterval(() => {
    i++;
    if (i < msgs.length) { el.style.opacity = 0; setTimeout(() => { el.textContent = msgs[i]; el.style.opacity = 1; }, 300); }
  }, 950);
  const today = new Date();
  const date = new Date(today.getFullYear(), today.getMonth(), 15);
  state.hash = SH.encode({ profile: state.profile, innateCode: state.hands.innate.code, acquiredCode: state.hands.acquired?.code, answers: state.answers, date });
  rememberAsked(['q1', 'q2', 'q3'].map((k) => String(state.answers[k] || '').split('.')[0]).filter(Boolean));
  history.replaceState(null, '', '#' + state.hash);
  await knowledgeReady;
  // 保存した文字列から組み立て直して鑑定（あとで URL・記録から開いても同じ結果）
  const saved = SH.decode(state.hash);
  state.result = runDiagnosis(saved);
  state.restored = false;
  state.own = true;
  let saveState = null;
  if (state.profile.name) saveState = await SH.saveReading({ name: state.profile.name, hash: state.hash, summary: summaryOf(state.result) }).catch(() => null);
  setTimeout(() => {
    clearInterval(iv);
    Ambient.swirl(false);
    renderResult(state.result, saveState);
  }, 3800);
}

function runDiagnosis(saved) {
  const innate = decodeHand(saved.innateCode);
  const acquired = saved.acquiredCode ? decodeHand(saved.acquiredCode) : null;
  const result = diagnose({
    innate: innate.features, acquired: acquired?.features || null, answers: saved.answers,
    profile: saved.profile, date: saved.date, code: `${saved.innateCode}.${saved.acquiredCode || 0}`,
  }, state.knowledge);
  result.saved = saved;
  result.palms = {
    innate: { ...innate, hand: handOf('innate', saved.profile.dominant), code: saved.innateCode },
    acquired: acquired ? { ...acquired, hand: handOf('acquired', saved.profile.dominant), code: saved.acquiredCode } : null,
  };
  // 流年法は、いまの自分を表す利き手（なければ撮った手）の線で読む
  const tw = result.palms.acquired ? 'acquired' : 'innate';
  result.timeline = { which: tw, ...lifeTimeline(result.palms[tw], { birthday: saved.profile.birthday, date: saved.date }) };
  return result;
}

const summaryOf = (r) => ({ type: r.archetype.name, future: r.future.title, color: r.lucky.color.hex });

// ---------- 保存（URL）からの復元 ----------
async function restoreFromHash(hash) {
  const saved = SH.decode(hash);
  if (!saved) return false;
  try { decodeHand(saved.innateCode); if (saved.acquiredCode) decodeHand(saved.acquiredCode); } catch { return false; }
  await knowledgeReady;
  state.hash = String(hash).replace(/^#/, '');
  state.profile = { ...saved.profile };
  state.answers = { ...saved.answers };
  state.hands = { innate: null, acquired: null };
  state.step = STEPS.length;
  state.restored = true;
  state.own = (await SH.listPeople()).some((p) => p.readings.some((r) => r.h === state.hash));
  history.replaceState(null, '', '#' + state.hash);
  state.result = runDiagnosis(saved);
  renderResult(state.result, null);
  return true;
}

// ---------- 結果 ----------
const stars = (n) => '★'.repeat(n) + `<span class="off">${'★'.repeat(5 - n)}</span>`;

function radarSVG(traits) {
  const cx = 150, cy = 150, R = 100, n = traits.length;
  const pt = (i, r) => { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; };
  let grid = '';
  [0.25, 0.5, 0.75, 1].forEach((k) => { grid += `<polygon points="${traits.map((_, i) => pt(i, R * k).join(',')).join(' ')}" fill="none" stroke="rgba(107,90,82,.15)"/>`; });
  const axes = traits.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${pt(i, R)[0]}" y2="${pt(i, R)[1]}" stroke="rgba(107,90,82,.15)"/>`).join('');
  const shape = traits.map((t, i) => pt(i, (R * t.v) / 100).join(',')).join(' ');
  const labels = traits.map((t, i) => { const [x, y] = pt(i, R + 24); return `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="middle">${t.label} ${t.v}</text>`; }).join('');
  return `<svg class="radar" viewBox="-40 -6 380 312" role="img" aria-label="5つの特性">
    <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E8B4B8"/><stop offset="1" stop-color="#B6A8D0"/></linearGradient></defs>
    ${grid}${axes}<polygon class="shape" points="${shape}" fill="url(#rg)" fill-opacity=".55" stroke="#C98B8B" stroke-width="1.5"/>${labels}</svg>`;
}

function lineList(cards) {
  return cards.map((c) => `
    <li class="line-item ${c.detected ? '' : 'off'}" style="--c:${LINE_COLORS[c.key]}">
      <header><i></i><b>${c.name}</b><small>${c.detected ? `${c.shape}${c.fork ? '・枝分かれ' : ''}` : '見つからず'}</small></header>
      ${c.detected ? `<div class="mini-bars"><span>長さ</span><span class="bar"><i data-w="${c.length}"></i></span><span>濃さ</span><span class="bar"><i data-w="${c.clarity}"></i></span></div>` : ''}
      ${c.route ? `<p class="line-route">${esc(c.route)}</p>` : ''}
      <p>${esc(c.text)}</p>
    </li>`).join('');
}

function shareSection(saveState) {
  const url = SH.urlFor(state.hash);
  let qrSvg = '';
  try { qrSvg = QR.toSVG(QR.encode(url)); } catch { qrSvg = '<p class="meta">URLが長すぎるためQRコードを作れませんでした。</p>'; }
  const local = location.protocol === 'file:';
  let note = '';
  if (saveState?.ok) note = `<p class="saved-note">「${esc(state.profile.name)}」さんの記録として、この端末に保存しました。</p>`;
  else if (saveState?.reason === 'full') note = `<p class="saved-note warn">この端末の記録が${SH.MAX_PEOPLE}人に達したため保存できませんでした。「鑑定の記録」から整理してください。</p>`;
  const canSave = !(saveState?.ok);
  return `
    <section class="r-card reveal share-card">
      <div class="r-label"><b>10</b><h3>結果を保存する</h3></div>
      <div class="share">
        <div class="share-qr">${qrSvg}</div>
        <div class="share-body">
          <p class="r-text">このQRコードを読みとるか、下のURLを開くと、いつでもこの鑑定をもう一度ひらけます。</p>
          <div class="share-url"><input id="shareUrl" type="text" readonly value="${esc(url)}" aria-label="鑑定結果のURL"><button class="btn btn-ghost btn-sm" id="copyUrl">コピー</button></div>
          ${navigator.share ? '<button class="btn btn-ghost btn-sm" id="nativeShare">共有する</button>' : ''}
          ${canSave ? `
          <form class="share-url" id="recordForm" style="margin-top:14px">
            <input id="recordName" type="text" maxlength="12" placeholder="記録する名前" value="${esc(state.profile.name)}" aria-label="記録する名前">
            <button class="btn btn-ghost btn-sm" type="submit">この端末に記録</button>
          </form>` : ''}
          <div id="recordNote">${note}</div>
          <p class="meta">${local ? '※ パソコン内のファイルとして開いているため、このURLは他の端末では開けません。' : '※ 写真は保存も送信もしません。URLと記録に残るのは、線の形と答えだけです。'}${state.profile.name ? 'お名前' : ''}${state.profile.birthday ? (state.profile.name ? 'と生年月日' : '生年月日') : ''}${state.profile.name || state.profile.birthday ? 'もURLに含まれます。' : ''}</p>
        </div>
      </div>
    </section>`;
}

function calendarSection(r) {
  const bd = r.saved.profile.birthday;
  const cal = bd ? calendarReading(bd) : null;
  if (!cal) return '';
  const pl = cal.pillars;
  return `
    <section class="r-card reveal">
      <div class="r-label"><b>07</b><h3>生まれた日の暦</h3></div>
      <div class="kv-cal">
        ${pl.year ? `<div><small>年柱</small><b>${pl.year}</b></div>` : ''}
        ${pl.month ? `<div><small>月柱</small><b>${pl.month}</b></div>` : ''}
        <div><small>日柱</small><b>${pl.day}</b></div>
        ${cal.sun_sign ? `<div><small>星座</small><b>${cal.sun_sign}</b></div>` : ''}
      </div>
      <p class="r-text">日柱の五行は「${cal.day_element}」。テーマは<em>${esc(cal.eastern_theme)}</em>。${cal.sun_sign ? `${cal.sun_sign}（${cal.sun_element}のエレメント）のテーマは<em>${esc(cal.western_theme)}</em>。` : ''}</p>
      <p class="r-advice">手相が「いまの手のかたち」を映すのに対し、暦は「生まれた日のめぐり」を映します。重なるところを、あなたらしさのヒントにしてください。</p>
      ${cal.boundary_uncertain ? '<p class="meta">※ 節気や星座の境目に近い日のため、一部を表示していません。</p>' : ''}
    </section>`;
}

/** 見出しの番号を、表示している欄の順に振りなおす（記録や生年月日の有無で欄の数が変わるため） */
function renumberSections() {
  let n = 0;
  document.querySelectorAll('#result .r-card:not([hidden]) .r-label b').forEach((b) => { b.textContent = String(++n).padStart(2, '0'); });
}

function moundSection(r) {
  return `
    <section class="r-card reveal">
      <div class="r-label"><b>00</b><h3>丘の読み</h3></div>
      ${r.mounds.length ? `<ul class="mound-list">${r.mounds.map((m) => `
        <li><header><b>${esc(m.name)}</b><small>${esc(m.where)}</small></header><p class="reason">${esc(m.reason)}</p><p>${esc(m.text)}</p></li>`).join('')}</ul>`
      : '<p class="r-text">特定の丘へ強く届く線は見つかりませんでした。どの丘にもかたよらない、バランスのとれた手です。</p>'}
      <p class="meta" style="margin-top:10px">丘は、指のつけ根や掌のふくらみのことです。写真からはふくらみの高さを測れないため、線がどの丘へ届いているかで読んでいます。</p>
    </section>`;
}

function timelineSection(r) {
  const tl = r.timeline;
  const hand = HAND_JA[r.palms[tl.which].hand];
  return `
    <section class="r-card reveal">
      <div class="r-label"><b>00</b><h3>人生の節目（流年法）</h3></div>
      ${tl.events.length ? `
        <p class="r-text">${hand}の運命線・太陽線・生命線に年齢の目盛りを当てて、節目の時期の目安を読みました。</p>
        ${tl.now != null ? `<p class="meta">いま ${tl.now}歳${tl.next ? ` ・ 次の節目は<b>${esc(tl.next.title)}</b>` : ''}</p>` : '<p class="meta">生年月日を入れると、いまの年齢と次の節目も表示します。</p>'}
        <div class="lines-grid">
          <canvas id="timelineCanvas" class="palm-canvas" aria-label="線に年齢の目盛りを重ねた図"></canvas>
          <ul class="timeline ages">${tl.events.map((e) => `
            <li class="${e === tl.next ? 'next' : ''} ${tl.now != null && e.age < tl.now ? 'past' : ''}" style="--c:${LINE_COLORS[e.line]}">
              <span class="when">${esc(e.title)} ・ ${LINE_LABELS[e.line]}${e === tl.next ? '<em>次の節目</em>' : ''}</span><p>${esc(e.text)}</p>
            </li>`).join('')}</ul>
        </div>
        <p class="meta" style="margin-top:10px">運命線と太陽線は手首を0歳・頭脳線と交わるところを35歳・中指のつけ根を90歳、生命線は始まりを0歳とする目安です。目盛りの取り方は流派によって異なります。生命線の長さは寿命を表すものではありません。</p>`
      : `<p class="r-text">${hand}では、時期を読む手がかりになる運命線・太陽線・生命線の枝分かれが読みとれませんでした。運命線は、もともと薄い・ない人も多い線です。</p>`}
    </section>`;
}

function drawTimeline(r) {
  const c = $('#timelineCanvas');
  if (!c) return;
  const p = r.palms[r.timeline.which];
  // 近い高さのしるしは、文字が重ならないように左右に振り分ける
  let last = null;
  const marks = [...r.timeline.events].sort((a, b) => a.at[1] - b.at[1]).map((e) => {
    const side = last && Math.abs(e.at[1] - last.at[1]) < 0.07 ? -last.side : 1;
    last = { at: e.at, side };
    return { at: e.at, label: `${e.age}歳`, color: LINE_COLORS[e.line], side: p.hand === 'LEFT' ? -side : side };
  });
  drawPalm(c, p.paths, p.branches, { hand: p.hand, scale: 1, cross: p.features.special_marks?.cross_arms, marks });
}

/** 同じ人の前回の鑑定と比べる（この端末の記録から） */
async function fillPrevious(r) {
  const name = (r.saved.profile.name || '').trim();
  const box = $('#prevSection');
  if (!name || !box) return;
  const person = (await SH.listPeople()).find((p) => p.name === name);
  if (!person) return;
  const idx = person.readings.findIndex((x) => x.h === state.hash);
  const prev = idx >= 0 ? person.readings[idx + 1] : person.readings.find((x) => x.h !== state.hash);
  const before = prev && SH.decode(prev.h);
  if (!before || state.result !== r) return;
  let a, b, which;
  try {
    which = before.acquiredCode && r.saved.acquiredCode ? 'acquired' : 'innate';
    a = decodeHand(which === 'acquired' ? before.acquiredCode : before.innateCode).features;
    b = r.palms[which].features;
  } catch { return; }
  const changes = compareReadings(a, b);
  const icon = { appeared: '＋', longer: '↑', clearer: '◎', faded: '－', shorter: '↓', fainter: '○' };
  box.innerHTML = `
    <div class="r-label"><b>00</b><h3>前回からの変化</h3></div>
    <p class="meta">${fmtDate(prev.t)}の鑑定${prev.type ? `（${esc(prev.type)}）` : ''}と、${which === 'acquired' ? '利き手' : '生まれ持った手'}（${HAND_JA[r.palms[which].hand]}）の線を比べています。</p>
    <p class="r-text" style="margin-top:8px">${esc(changeSummary(changes))}</p>
    ${changes.length ? `<ul class="change-list">${changes.map((c) => `<li class="${c.kind}" style="--c:${LINE_COLORS[c.key] || '#8E5FA0'}"><i>${icon[c.kind]}</i>${esc(c.text)}</li>`).join('')}</ul>` : ''}
    <p class="meta" style="margin-top:10px">手相は少しずつ変わると言われます。写り方のちがいでも線の見え方は変わるため、大きな変化だけを挙げています。</p>
    <div class="r-actions"><button class="btn btn-ghost btn-sm" id="prevOpen">前回の鑑定をひらく</button></div>`;
  box.hidden = false;
  box.classList.add('in');
  renumberSections();
  $('#prevOpen').addEventListener('click', () => restoreFromHash(prev.h));
}

function renderResult(r, saveState) {
  const name = r.saved.profile.name ? `${esc(r.saved.profile.name)} さん` : 'あなた';
  const palms = r.palms;
  const k = state.knowledge;
  const heroPalm = palms.acquired || palms.innate;
  const theme = r.theme;
  const detectedCount = (p) => p ? LINE_KEYS.filter((key) => p.features[key]?.status === 'DETECTED').length : 0;
  state.resultHand = palms.acquired ? 'acquired' : 'innate';
  const lc = r.lucky.color;

  $('#result').innerHTML = `
    ${state.restored ? `<p class="restored-note">${state.own ? 'これまでの鑑定を表示しています' : '保存された鑑定を表示しています'}</p>` : ''}
    <section class="r-hero">
      <p class="r-eyebrow">${name}の手相タイプ</p>
      <canvas id="heroPalm" class="palm-hero" aria-label="読みとった手のひらの線"></canvas>
      <h2 class="r-name">${r.archetype.name}</h2>
      <p class="r-en">${r.archetype.en}</p>
      <p class="r-catch">${r.archetype.catch}</p>
    </section>

    <section class="r-card reveal">
      <div class="r-label"><b>01</b><h3>手のひらの線</h3></div>
      ${palms.acquired ? `<div class="seg-row hand-tabs" id="handTabs">
        <button data-h="innate" aria-pressed="false">生まれ持った手（${HAND_JA[palms.innate.hand]}）</button>
        <button data-h="acquired" aria-pressed="true">利き手（${HAND_JA[palms.acquired.hand]}）</button>
      </div>` : `<p class="meta" style="text-align:center">${HAND_JA[palms.innate.hand]}（生まれ持った手）だけで鑑定しています</p>`}
      <div class="lines-grid">
        <div>
          <canvas id="lineCanvas" class="palm-canvas"></canvas>
          ${state.hands.innate?.photo ? `<div class="seg-row view-toggle" id="resToggle"><button data-view="diagram" aria-pressed="true">図</button><button data-view="photo" aria-pressed="false">写真に重ねる</button></div>` : ''}
        </div>
        <ul class="line-list" id="lineList"></ul>
      </div>
    </section>

    ${moundSection(r)}

    <section class="r-card reveal">
      <div class="r-label"><b>02</b><h3>あなたの本質</h3></div>
      ${r.marks.map((m) => `<p class="special"><b>${esc(m.name)}</b>${esc(m.text)}</p>`).join('')}
      <div class="two-col">
        <div>
          <p class="r-text">${r.archetype.text}</p>
          <ul class="strengths">${r.archetype.strengths.map((s) => `<li>${s}</li>`).join('')}</ul>
        </div>
        ${radarSVG(r.traits)}
      </div>
      ${r.overall?.interpretation ? `<p class="r-text" style="margin-top:12px">${esc(r.overall.interpretation)}</p>` : ''}
      <p class="r-advice"><b>ひそかな一面：</b>${r.archetype.shadow}</p>
    </section>

    <section class="r-card reveal">
      <div class="r-label"><b>03</b><h3>これからの流れ</h3></div>
      <p class="future-title">${r.future.title}</p>
      <p class="meta">${palms.acquired ? `両手の線のちがいから読みとった「変化の勢い」… ${r.future.momentum}%` : '片手での鑑定のため、問いへの答えから流れを読みました'}</p>
      <p class="r-text" style="margin-top:8px">${r.future.text}</p>
      <ul class="timeline">${r.future.timeline.map((t) => `<li><span class="when">${t.label} ・ ${t.when}頃</span><p>${t.text}</p></li>`).join('')}</ul>
      <div class="fortunes">${r.fortunes.map((f) => `<div class="fortune"><small>${f.label}</small><span class="stars">${stars(f.v)}</span></div>`).join('')}</div>
    </section>

    ${timelineSection(r)}

    <section class="r-card reveal">
      <div class="r-label"><b>04</b><h3>恋のかたち</h3></div>
      <p class="partner-name" style="text-align:center">${r.love.name}</p>
      <p class="r-text" style="margin-top:12px">${r.love.text}</p>
      <ul class="conds">${r.love.conds.map((c) => `<li>${c}</li>`).join('')}</ul>
      <dl class="kv"><dt>出会いの場所</dt><dd>${r.love.meet}</dd></dl>
    </section>

    <section class="r-card reveal">
      <div class="r-label"><b>05</b><h3>テーマ別の読み方</h3></div>
      <div class="topic-list">${r.topics.map((t, i) => `
        <details class="topic" ${i === 0 ? 'open' : ''}>
          <summary>${esc(t.title)}${t.id === theme.topic ? '<span class="focus">気になるテーマ</span>' : ''}${t.status !== 'INTERPRETED' ? '<small>手がかり不足</small>' : ''}</summary>
          <div class="body">
            ${t.status === 'INTERPRETED' ? `
              <p class="label">手がかり</p><p>${esc(t.evidence.label)}</p>
              <p class="label">読み方</p><p>${esc(t.interpretation)}</p>
              ${t.outlook ? `<p class="label">これから</p><p>${esc(t.outlook)}</p>` : ''}
              ${t.recommendation ? `<p class="label">おすすめ</p><p>${esc(t.recommendation)}</p>` : ''}`
            : `<p>このテーマを読む手がかりになる線を、写真からは確かめられませんでした。${t.limitation ? esc(t.limitation) : ''}</p>`}
          </div>
        </details>`).join('')}</div>
    </section>

    <section class="r-card reveal">
      <div class="r-label"><b>06</b><h3>両手のちがい</h3></div>
      ${r.comparison ? `
        <p class="r-text">${esc(k.hands?.difference || '')}</p>
        <div class="compare-legend"><span style="--c:var(--lav)">生まれ持った手（${HAND_JA[palms.innate.hand]}）</span><span style="--c:var(--rose)">利き手（${HAND_JA[palms.acquired.hand]}）</span></div>
        <div class="compare">${r.comparison.map((c) => `
          <div class="compare-row"><span>${c.name}</span><span class="pair">
            <span class="bar innate"><i data-w="${c.innate ?? 0}"></i></span>
            <span class="bar acquired"><i data-w="${c.acquired ?? 0}"></i></span>
          </span></div>`).join('')}</div>
        <p class="meta" style="margin-top:10px">線の長さを比べています。両手の変化の大きさ … ${r.change}%</p>`
      : `<p class="r-text">今回は${HAND_JA[palms.innate.hand]}だけで鑑定しました。利き手（${HAND_JA[handOf('acquired', r.saved.profile.dominant)]}）も撮ると、生まれ持った資質と、いまの自分とのちがいから「これからの流れ」をより確かに読めます。</p>`}
    </section>

    <section class="r-card reveal" id="prevSection" hidden></section>

    ${calendarSection(r)}

    <section class="r-card reveal">
      <div class="r-label"><b>08</b><h3>ラッキー</h3></div>
      <div class="lucky-grid">
        <div class="lucky-color" style="background:${lc.hex};color:#3B302C">
          <small>LUCKY COLOR</small><strong>${lc.name}</strong><span>${lc.hex} ・ ${lc.meaning}</span>
        </div>
        <div style="display:grid;gap:12px">
          <div class="lucky-item"><small>LUCKY ITEM</small><strong>${r.lucky.item.name}</strong><p>${r.lucky.item.how}</p></div>
          <div class="lucky-item"><small>LUCKY ACTION</small><strong>${r.lucky.action}</strong></div>
        </div>
      </div>
      <div class="minis" style="margin-top:12px">
        <div class="lucky-item"><small>DAY</small><strong>${r.lucky.day}</strong></div>
        <div class="lucky-item"><small>NUMBER</small><strong>${r.lucky.number}</strong></div>
        <div class="lucky-item"><small>THEME</small><strong>${theme.label}</strong></div>
      </div>
    </section>

    <section class="r-card reveal">
      <div class="r-label"><b>09</b><h3>鑑定のしくみ</h3></div>
      <div class="metrics">
        <div class="metric"><small>読みとれた線</small><b>${detectedCount(palms.innate)}${palms.acquired ? `<span style="font-size:.5em"> / ${detectedCount(palms.acquired)}</span>` : ''}</b><p>6本のうち（${palms.acquired ? '生まれ持った手 / 利き手' : '片手'}）</p></div>
        <div class="metric"><small>ぬくもり</small><b>${Math.round((r.axes.core.p + 1) * 50)}</b><p>感情線から</p></div>
        <div class="metric"><small>躍動</small><b>${Math.round((r.axes.core.a + 1) * 50)}</b><p>生命線・運命線から</p></div>
        <div class="metric"><small>思考の芯</small><b>${Math.round((r.axes.core.d + 1) * 50)}</b><p>頭脳線から</p></div>
      </div>
      ${r.path.length ? `<div class="qpath"><small>あなたに届いた問い</small>
        <ol>${r.path.map((p) => `<li><span class="qp-why">「${esc(p.top[0])}」と「${esc(p.top[1])}」を見分けるために</span><b>${esc(p.question)}</b><span class="qp-ans">→ ${esc(p.answer)}</span></li>`).join('')}</ol></div>` : ''}
      <details class="algo">
        <summary>線の読みとり方（ランドマーク基準の稜線追跡）</summary>
        <ol>
          <li>手の21点の骨格（MediaPipe Hand Landmarker）から、指の付け根と手首を基準にした「掌の座標」を作り、手の大きさや傾きをそろえます。</li>
          <li>肌の色の範囲だけを取り出し、明るさのむらをならしたうえで、3つの太さのしわを強調するフィルター（ヘッセ行列の固有値による稜線検出）で線らしさの地図を作ります。連写した写真は鮮明さで重みをつけて重ねます。</li>
          <li>線ごとに解剖学的な通り道（感情線は小指側から人差し指側へ、生命線は親指の付け根を囲む弧…）を決め、その中で最もつながりのよい道すじを動的計画法で探します。</li>
          <li>見つけた道すじに、その線がとりうる「なめらかな曲線または直線」を当てはめ、線の強さが続く範囲だけを始点・終点として確定します。確からしさが低い線は「見つからず」とします。</li>
          <li>問いは、線から推定した候補のうち「まだ見分けられていない2つ」を最もよく分ける問い（期待情報利得が最大の問い）を選びます。</li>
          <li>線の長さ・濃さ・向き・終わる位置を、日本と英語圏の手相解説で共通する読み方に照らして文章にします。</li>
        </ol>
      </details>
      <details class="algo">
        <summary>参考にした手相の解説</summary>
        <ul class="sources">${(k.sources || []).filter((s) => !/天文台|navy|暦/.test(s.title)).map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join('')}</ul>
      </details>
    </section>

    ${shareSection(saveState)}

    <div class="r-actions">
      <button class="btn btn-primary" id="saveBtn">手相カードを保存</button>
      <button class="btn btn-ghost" id="againBtn">${state.restored && !state.own ? '自分も鑑定する' : 'もう一度鑑定する'}</button>
      <button class="btn btn-ghost" id="recordsBtn">鑑定の記録</button>
    </div>
    <p class="disclaimer">※ 伝統的な手相の読み方にもとづくエンターテインメントです。写真の写り方によって線の見え方は変わります。医学的・心理学的な診断ではありません。</p>
  `;
  show('result');
  $('#progress').classList.remove('show');
  state.stopHero?.();
  requestAnimationFrame(() => { state.stopHero = animatePalm($('#heroPalm'), heroPalm.paths, heroPalm.branches, { hand: heroPalm.hand, scale: 1, cross: heroPalm.features.special_marks?.cross_arms }); });
  state.resultView = 'diagram';
  drawResultHand();
  drawTimeline(r);
  renumberSections();
  fillPrevious(r);

  $('#handTabs')?.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state.resultHand = b.dataset.h;
    $('#handTabs').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    Sound.play(b.dataset.h === 'innate' ? 1 : 4, 0.5);
    drawResultHand();
  }));
  $('#resToggle')?.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state.resultView = b.dataset.view;
    $('#resToggle').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    drawResultHand();
  }));

  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (!en.isIntersecting) return;
    en.target.classList.add('in');
    en.target.querySelectorAll('.bar i').forEach((i) => { i.style.width = i.dataset.w + '%'; });
    io.unobserve(en.target);
  }), { threshold: 0.12 });
  document.querySelectorAll('#result .reveal').forEach((el) => io.observe(el));

  $('#saveBtn').addEventListener('click', async () => {
    let qr = null;
    try { qr = QR.encode(SH.urlFor(state.hash)); } catch { qr = null; }
    const url = await renderCard(r, { paths: heroPalm.paths, branches: heroPalm.branches, hand: heroPalm.hand }, r.saved.profile.name, qr);
    $('#saveImg').src = url;
    $('#saveLink').href = url;
    $('#saveModal').hidden = false;
  });
  $('#againBtn').addEventListener('click', restart);
  $('#recordsBtn').addEventListener('click', renderRecords);
  $('#copyUrl').addEventListener('click', async (e) => {
    const input = $('#shareUrl');
    try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
    e.currentTarget.textContent = 'コピーしました';
  });
  $('#nativeShare')?.addEventListener('click', () => {
    navigator.share({ title: 'てのひら日和 ― 手相鑑定', text: `わたしの手相タイプは「${r.archetype.name}」でした`, url: $('#shareUrl').value }).catch(() => {});
  });
  $('#recordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nm = $('#recordName').value.trim();
    const note = $('#recordNote');
    if (!nm) { note.innerHTML = '<p class="saved-note warn">記録する名前を入れてください。</p>'; return; }
    const res = await SH.saveReading({ name: nm, hash: state.hash, summary: summaryOf(r) }).catch((err) => ({ ok: false, reason: err.message }));
    if (res.ok) {
      state.own = true;
      note.innerHTML = `<p class="saved-note">「${esc(nm)}」さんの記録として、この端末に保存しました。</p>`;
      $('#recordForm').remove();
      Sound.play(5, 0.6);
    } else {
      note.innerHTML = `<p class="saved-note warn">${res.reason === 'full' ? `記録が${SH.MAX_PEOPLE}人に達しています。「鑑定の記録」から整理してください。` : esc(res.reason || '保存できませんでした')}</p>`;
    }
  });
}

function drawResultHand() {
  const r = state.result;
  const which = state.resultHand;
  const p = r.palms[which];
  const photo = state.resultView === 'photo' ? state.hands[which]?.photo : null;
  drawPalm($('#lineCanvas'), p.paths, p.branches, { hand: p.hand, photo, scale: 1, cross: p.features.special_marks?.cross_arms });
  $('#lineList').innerHTML = lineList(r.lines[which] || r.lines.innate);
  requestAnimationFrame(() => $('#lineList').querySelectorAll('.bar i').forEach((i) => { i.style.width = i.dataset.w + '%'; }));
  const t = $('#resToggle');
  if (t) t.hidden = !state.hands[which]?.photo;
}

function restart() {
  state.stopHero?.(); state.stopHero = null;
  if (state.restored && !state.own) state.profile = { name: '', dominant: null, theme: null, birthday: '' };
  Object.assign(state, { step: -1, hands: { innate: null, acquired: null }, skipped: false, answers: {}, qviews: {}, session: null, result: null, restored: false, hash: '' });
  history.replaceState(null, '', location.pathname + location.search);
  updateRecordsLink();
  show('intro');
}

// ---------- 鑑定の記録（この端末・最大20人） ----------
function fmtDate(t) {
  const x = new Date(t);
  return `${x.getFullYear()}年${x.getMonth() + 1}月${x.getDate()}日`;
}

async function updateRecordsLink() {
  const people = await SH.listPeople();
  const a = $('#recordsLink');
  a.hidden = people.length === 0;
  a.textContent = `鑑定の記録（${people.length}人）`;
}

async function renderRecords() {
  const people = await SH.listPeople();
  const ul = $('#recordsList');
  $('#recordsLead').innerHTML = people.length
    ? `ひらきたい鑑定を選んでください。<br>記録はこの端末の中だけに、最大${SH.MAX_PEOPLE}人まで保存されます（いま ${people.length}人）。`
    : `まだ記録はありません。<br>鑑定結果の「この端末に記録」から、最大${SH.MAX_PEOPLE}人まで保存できます。`;
  ul.innerHTML = people.map((p) => {
    const [latest, ...older] = p.readings;
    return `<li class="h-item">
      <button class="h-open" data-h="${esc(latest.h)}">
        <span class="h-swatch" style="background:${esc(latest.color || '#F3C9CF')}"></span>
        <span class="h-text">
          <small>${fmtDate(latest.t)}${p.readings.length > 1 ? ` ・ ${p.readings.length}回の鑑定` : ''}</small>
          <b>${esc(p.name || '名前なし')} さん</b>
          <span>${esc(latest.type || '')}${latest.future ? ` ・ ${esc(latest.future)}` : ''}</span>
        </span>
      </button>
      <button class="h-del" data-id="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="${esc(p.name)}さんの記録を削除">削除</button>
      ${older.length ? `<div class="chips" style="grid-column:1/-1;padding:0 12px 10px">${older.map((o) => `<button class="chip h-open" data-h="${esc(o.h)}">${fmtDate(o.t)}</button>`).join('')}</div>` : ''}
    </li>`;
  }).join('');
  ul.querySelectorAll('.h-open').forEach((b) => b.addEventListener('click', () => restoreFromHash(b.dataset.h)));
  ul.querySelectorAll('.h-del').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`${b.dataset.name || '名前なし'}さんの記録をすべて削除しますか？（元に戻せません）`)) return;
    await SH.removePerson(b.dataset.id);
    renderRecords();
  }));
  $('#exportBtn').disabled = people.length === 0;
  renderCompat(people);
  renderCorrections();
  show('records');
}

/** 記録した2人の、いちばん新しい鑑定から相性を読む */
function renderCompat(people) {
  const box = $('#compatBox');
  if (people.length < 2) { box.hidden = true; return; }
  box.hidden = false;
  const opts = (sel) => people.map((p, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(p.name || '名前なし')} さん</option>`).join('');
  box.innerHTML = `
    <h3 class="compat-title">ふたりの相性</h3>
    <p class="meta">記録した2人の、いちばん新しい鑑定の手相から読みます。</p>
    <div class="compat-pick"><select id="compatA">${opts(0)}</select><span>×</span><select id="compatB">${opts(1)}</select></div>
    <button class="btn btn-primary btn-sm" id="compatGo" type="button">相性を見る</button>
    <div id="compatResult"></div>`;
  $('#compatGo').addEventListener('click', async () => {
    const [i, j] = [Number($('#compatA').value), Number($('#compatB').value)];
    const out = $('#compatResult');
    if (i === j) { out.innerHTML = '<p class="saved-note warn">ちがう2人を選んでください。</p>'; return; }
    await knowledgeReady;
    const who = (p) => {
      const saved = SH.decode(p.readings[0].h);
      if (!saved) return null;
      try { const r = runDiagnosis(saved); return { name: p.name || '名前なし', axes: r.axes.core, type: r.archetype.name }; } catch { return null; }
    };
    const a = who(people[i]), b = who(people[j]);
    if (!a || !b) { out.innerHTML = '<p class="saved-note warn">記録を読みこめませんでした。</p>'; return; }
    const c = compatibility(a, b);
    out.innerHTML = `
      <div class="compat-score"><b>${c.score}</b><small>点</small><span>${esc(c.label)}</span></div>
      <p class="r-text">${esc(c.text)}</p>
      <div class="compare">${c.points.map((pt) => `<div class="compare-row"><span>${esc(pt.label)}</span><span class="bar acquired"><i style="width:${pt.v}%"></i></span></div><p class="compat-note">${esc(pt.text)}</p>`).join('')}</div>
      <p class="meta" style="margin-top:8px">ぬくもり（感情線）と躍動（生命線・運命線）は近いほど通じ合い、思考の芯（頭脳線）はちがうほど補い合う、という見方で読んでいます。</p>`;
    Sound.play(5, 0.6);
  });
}

/** 手で線を直した記録のまとめ（写真は含まない。どの線の読みとりを直すことが多いかを確かめる） */
function renderCorrections() {
  const box = $('#correctBox');
  const log = readCorrections();
  if (!log.length) { box.hidden = true; return; }
  box.hidden = false;
  const pc = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
  box.innerHTML = `
    <h3 class="compat-title">線の手直しの記録</h3>
    <p class="meta">確認画面で線を手で直した回数と、自動で読みとった線とのずれ（掌の幅に対する割合）です。写真は記録していません。</p>
    <table class="correct-table"><thead><tr><th>線</th><th>動かした</th><th>足した</th><th>消した</th><th>平均のずれ</th><th>始点</th><th>終点</th></tr></thead>
    <tbody>${correctionStats(log).map((s) => `<tr><td>${s.name}</td><td>${s.moved}</td><td>${s.added}</td><td>${s.deleted}</td><td>${pc(s.shift)}</td><td>${pc(s.start)}</td><td>${pc(s.end)}</td></tr>`).join('')}</tbody></table>
    <div class="r-actions">
      <button class="btn btn-ghost btn-sm" id="correctExport" type="button">手直しの記録を書き出す</button>
      <button class="btn btn-ghost btn-sm" id="correctClear" type="button">手直しの記録を消す</button>
    </div>`;
  $('#correctExport').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'tenohira-biyori', kind: 'corrections', version: 1, corrections: readCorrections() }, null, 2)], { type: 'application/json' }));
    a.download = `tenohira-corrections-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#correctClear').addEventListener('click', () => {
    if (!confirm('線の手直しの記録をすべて消しますか？（元に戻せません）')) return;
    localStorage.removeItem(CORRECTIONS_KEY);
    renderCorrections();
  });
}

async function exportRecords() {
  const text = await SH.exportPeople();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = `tenohira-records-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- 起動 ----------
function init() {
  Ambient.init($('#ambient'));
  const begin = () => { Sound.ensure(); if (Sound.enabled) Music.start(); };

  $('#startBtn').addEventListener('click', () => {
    begin();
    Sound.play(0, 0.6);
    ensureModel().catch(() => {});
    renderProfile(0);
  });
  $('#pBack').addEventListener('click', () => (state.pstep > 0 ? renderProfile(state.pstep - 1) : show('intro')));
  $('#recordsLink').addEventListener('click', (e) => { e.preventDefault(); begin(); renderRecords(); });
  $('#recordsBack').addEventListener('click', () => { updateRecordsLink(); show(state.result ? 'result' : 'intro'); });
  $('#exportBtn').addEventListener('click', exportRecords);
  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const added = await SH.importPeople(await file.text());
      alert(`${added}人の記録を読みこみました。`);
    } catch (err) { alert(err.message || '読みこめませんでした'); }
    renderRecords();
  });

  // 撮影
  $('#camBtn').addEventListener('click', () => openCamera());
  $('#shutterBtn').addEventListener('click', () => state.capture?.shoot());
  $('#flipBtn').addEventListener('click', () => openCamera(state.capture?.facing === 'user' ? 'environment' : 'user'));
  $('#pickFile').addEventListener('change', (e) => { useFile(e.target.files[0]); e.target.value = ''; });
  $('#nativeCam').addEventListener('change', (e) => { useFile(e.target.files[0]); e.target.value = ''; });
  $('#skipHand').addEventListener('click', () => {
    state.capture?.stop();
    // 追加撮影の途中なら、見つかった線で確認画面へもどる
    if (state.session?.mission) { state.session.mission = null; state.capture?.setMission(null, state.session.baseline); toReview(); return; }
    state.hands.acquired = null;
    state.skipped = true;
    state.session = null;
    next();
  });
  // 確認
  $('#revToggle').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.view = b.dataset.view; drawReview(); }));
  $('#retakeBtn').addEventListener('click', retake);
  $('#searchBtn').addEventListener('click', startMission);
  $('#editBtn').addEventListener('click', () => setEditing(!state.session?.editing));
  $('#editDelete').addEventListener('click', () => editAction('delete'));
  $('#editReset').addEventListener('click', () => editAction('reset'));
  $('#revLines').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-key]');
    if (li && state.session?.editing && li.dataset.key !== 'transverse') selectEditLine(li.dataset.key);
  });
  attachEditor();
  $('#acceptBtn').addEventListener('click', acceptHand);

  $('#logoBtn').addEventListener('click', () => {
    if ($('#screen-intro').hasAttribute('data-active')) return;
    if (state.result || confirm('はじめに戻りますか？（撮った写真と答えはリセットされます）')) restart();
  });
  // 音のON/OFF（BGMと効果音）。設定はこの端末に記憶する
  try { if (localStorage.getItem('tenohira:sound') === 'off') Sound.enabled = false; } catch { /* noop */ }
  $('#soundBtn').setAttribute('aria-pressed', String(Sound.enabled));
  $('#soundBtn').addEventListener('click', (e) => {
    Sound.enabled = !Sound.enabled;
    e.currentTarget.setAttribute('aria-pressed', String(Sound.enabled));
    try { localStorage.setItem('tenohira:sound', Sound.enabled ? 'on' : 'off'); } catch { /* noop */ }
    if (Sound.enabled) { Sound.ensure(); Music.start(); } else Music.stop();
  });
  // ポータル（こころの小部屋）から来たときは、BGMを途切れさせないよう、ひらいた瞬間に鳴らしてみる
  // （同じサイト内の移動ならブラウザが許すことがある。許されなければ下の「最初の操作」で始まる）
  if (Sound.enabled && /\/Portal\//.test(document.referrer)) begin();
  // 最初の操作でBGMを始める（自動再生の制限のため）。トップ画面のタップやキー操作でも始める
  const firstTouch = (e) => {
    if (e.target.closest?.('#soundBtn, #startBtn')) return;
    if (!Music.playing && Sound.enabled) begin();
    window.removeEventListener('pointerdown', firstTouch);
    window.removeEventListener('keydown', firstTouch);
  };
  window.addEventListener('pointerdown', firstTouch);
  window.addEventListener('keydown', firstTouch);
  $('#closeModal').addEventListener('click', () => { $('#saveModal').hidden = true; });
  $('#saveModal').addEventListener('click', (e) => { if (e.target.id === 'saveModal') $('#saveModal').hidden = true; });

  updateRecordsLink();
  if (location.hash.startsWith('#r=')) restoreFromHash(location.hash);
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#r=') && location.hash.slice(1) !== state.hash) restoreFromHash(location.hash); });
}

init();
