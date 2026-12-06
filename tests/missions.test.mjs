// 見つからない線を、撮影条件を変えた追加撮影で探すしくみ
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextMission, remainingPlan, captureChecks, mergeShots, missingLines, MAX_EXTRA_SHOTS } from '../public/missions.mjs';
import { TRUE, makeImage, analyze } from './synthetic-palm.mjs';

const CLOSE_LIFE = { sx: 840, sy: 1040, ox: 100, oy: -127 }; // 親指側を2倍に拡大した写し方

test('missions target the main lines first and change the condition each time', () => {
  const missing = ['life_line', 'sun_line'];
  const tried = new Set();
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const m = nextMission(missing, tried, i);
    if (!m) break;
    seen.push(m.key);
    tried.add(m.key);
  }
  assert.deepEqual(seen, ['life:closeup', 'life:tilt', 'life:light', 'ulnar:closeup', 'ulnar:tilt', 'ulnar:light']);
  assert.equal(nextMission(missing, tried, 6), null);
  // 上限の枚数で終わる
  assert.equal(nextMission(['life_line'], new Set(), MAX_EXTRA_SHOTS), null);
  assert.equal(remainingPlan(['heart_line', 'head_line', 'life_line', 'fate_line', 'sun_line', 'mercury_line'], new Set(), 0), MAX_EXTRA_SHOTS);
  // 見つかったら探さない
  assert.equal(nextMission([], new Set(), 0), null);
  // 向きに合わせた指示（横の線は前後に倒す、縦の線は左右にひねる）
  assert.match(nextMission(['heart_line'], new Set(['heart:closeup']), 1).title, /倒して/);
  assert.match(nextMission(['life_line'], new Set(['life:closeup']), 1).title, /ひねって/);
});

const base = { W: 1000, H: 1000, fill: 0.5, insideFrame: true, edgeTooClose: false, tilt: 3, residual: 0.03, ratio: 0.8,
  regionBox: [300, 300, 700, 700], gradU: 0.02, gradV: 0.01, exposure: { mean: 150, clipped: 0.01, area: 0.5 } };

test('the close-up condition is met only when the target area fills the frame', () => {
  const m = nextMission(['life_line'], new Set(), 0);
  assert.equal(captureChecks(base, m).size, false);
  assert.match(captureChecks(base, m).message, /近づけて/);
  const close = { ...base, fill: 1.4, insideFrame: false, edgeTooClose: true, regionBox: [40, -10, 760, 980] };
  assert.equal(captureChecks(close, m).size, true);
  const cut = { ...close, regionBox: [-200, 0, 700, 980] };
  assert.equal(captureChecks(cut, m).size, false);
  assert.match(captureChecks(cut, m).message, /はみ出し/);
});

test('the tilt condition is measured from the change in the palm shape', () => {
  const h = nextMission(['heart_line'], new Set(['heart:closeup']), 1);
  const v = nextMission(['life_line'], new Set(['life:closeup']), 1);
  const baseline = { ratio: 0.8 };
  assert.equal(captureChecks(base, h, baseline).angle, false); // まだ倒していない
  assert.match(captureChecks(base, h, baseline).message, /奥へ倒して/);
  assert.equal(captureChecks({ ...base, ratio: 0.8 * 1.25 }, h, baseline).angle, true);
  assert.equal(captureChecks({ ...base, ratio: 0.8 * 0.78 }, v, baseline).angle, true);
  assert.equal(captureChecks({ ...base, ratio: 0.8 * 0.5 }, v, baseline).angle, false);
});

test('the light condition needs light across the line, not just brightness', () => {
  const v = nextMission(['life_line'], new Set(['life:closeup', 'life:tilt']), 2);
  assert.equal(v.strategy, 'light');
  assert.equal(captureChecks(base, v).light, false);
  assert.equal(captureChecks({ ...base, gradU: -0.16 }, v).light, true);
  assert.equal(captureChecks({ ...base, gradV: 0.2 }, v).light, false); // 縦の線には横からの光
  assert.equal(captureChecks({ ...base, gradU: 0.2, exposure: { mean: 40, clipped: 0, area: 0.5 } }, v).light, false);
});

test('a close-up of the thumb side finds a faint life line that the full-palm photo misses', () => {
  const faint = { depth: 8, noise: 40, seed: 2 };
  const full = analyze(makeImage(faint));
  assert.ok(missingLines(full.features).includes('life_line'));
  const close = analyze(makeImage({ ...faint, view: CLOSE_LIFE }), CLOSE_LIFE);
  assert.ok(close.paths.life_line, 'close-up should find the life line');
  // 拡大写真の線も、同じ掌の座標で正しい位置にある
  const truth = Array.from({ length: 300 }, (_, k) => TRUE.life_line(k / 299));
  const err = close.paths.life_line.reduce((s, [u, v]) => s + Math.min(...truth.map(([a, b]) => Math.hypot(u - a, v - b))), 0) / close.paths.life_line.length;
  assert.ok(err < 0.035, `mean error ${err.toFixed(3)}`);
  // まとめると、1枚目の線と拡大写真の生命線がそろう
  const merged = mergeShots([{ det: full }, { det: close }]);
  for (const k of ['heart_line', 'head_line', 'life_line']) assert.equal(merged.features[k].status, 'DETECTED', k);
  assert.equal(merged.sources.life_line, 1);
});

test('merging keeps the clearer photo per line and raises confidence when photos agree', () => {
  const a = analyze(makeImage({ seed: 1 }));
  const b = analyze(makeImage({ seed: 9 }));
  const merged = mergeShots([{ det: a }, { det: b }]);
  for (const k of ['heart_line', 'head_line', 'life_line']) {
    assert.equal(merged.features[k].agreement, 2);
    assert.ok(merged.features[k].confidence >= Math.max(a.features[k].confidence, b.features[k].confidence));
  }
  // 別の写真で同じしわを別の線と取りちがえたら、弱い方を外す
  const wrong = { paths: { head_line: a.paths.heart_line }, branches: {}, features: { head_line: { ...a.features.heart_line, confidence: 0.55, clarity: 0.3 } } };
  const onlyHeart = { paths: { heart_line: a.paths.heart_line }, branches: {}, features: { heart_line: a.features.heart_line } };
  const fixed = mergeShots([{ det: onlyHeart }, { det: wrong }]);
  assert.ok(fixed.paths.heart_line);
  assert.equal(fixed.paths.head_line, undefined);
});
