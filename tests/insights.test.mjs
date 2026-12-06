// 流年法・丘・特別なしるし・前回からの変化・ふたりの相性・手直しの記録
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeImage, analyze } from './synthetic-palm.mjs';
import { encodeHand, decodeHand } from '../public/palmcode.mjs';
import {
  lifeTimeline, fateAgeAt, moundReadings, specialMarks, compareReadings, changeSummary, compatibility, correctionStats, correctionOf,
} from '../public/insights.mjs';

const fate = (t) => [0.5 - 0.1 * t, 0.96 - 0.94 * t];
// 神秘十字線：感情線と頭脳線のあいだの小さな十字
const crossH = (t) => [0.36 + 0.1 * t, 0.29 + 0.01 * t], crossV = (t) => [0.42 - 0.005 * t, 0.24 + 0.1 * t];

test('the fate line scale puts the wrist at 0, the head line at 35 and the middle finger at 90', () => {
  assert.equal(fateAgeAt(1.0, 0.42), 0);
  assert.equal(fateAgeAt(0.42, 0.42), 35);
  assert.equal(fateAgeAt(0.0, 0.42), 90);
  assert.ok(fateAgeAt(0.25, 0.42) > 35 && fateAgeAt(0.25, 0.42) < 90);
});

test('a fate line from the wrist to the middle finger gives its milestones in age order, and the next one from the birthday', () => {
  const hand = decodeHand(encodeHand(analyze(makeImage({ seed: 1, extra: { fate } }))));
  const tl = lifeTimeline(hand, { birthday: '1990-04-01', date: new Date(2026, 11, 15) });
  const ages = tl.events.map((e) => e.age);
  assert.deepEqual(ages, [...ages].sort((a, b) => a - b), 'sorted by age');
  assert.ok(tl.events.some((e) => e.age === 35 && /頭脳線を越える/.test(e.text)), 'crossing the head line at 35');
  assert.ok(tl.events.some((e) => /感情線を越える/.test(e.text) && e.age > 35 && e.age < 90), 'crossing the heart line after 35');
  assert.ok(tl.events[0].age < 10 && /手首の近く/.test(tl.events[0].text), 'starts near the wrist');
  assert.equal(tl.now, 36);
  assert.ok(tl.next && tl.next.age >= 36);
  // 生命線の終わりを寿命とは読まない
  assert.ok(!tl.events.some((e) => /寿命/.test(e.text)));
  // 運命線がなければ、運命線の節目は出さない
  const plain = decodeHand(encodeHand(analyze(makeImage({ seed: 1 }))));
  assert.ok(!lifeTimeline(plain).events.some((e) => e.line === 'fate_line'));
});

test('mounds are read from where the lines reach', () => {
  const m = moundReadings({
    heart_line: { status: 'DETECTED', end_zone: 'UNDER_INDEX' },
    fate_line: { status: 'DETECTED', end_zone: 'UNDER_MIDDLE', start_zone: 'LUNA' },
    sun_line: { status: 'DETECTED' }, mercury_line: { status: 'UNRESOLVED' },
  }).map((x) => x.key);
  assert.deepEqual(m, ['jupiter', 'saturn', 'apollo', 'luna']);
  assert.deepEqual(moundReadings({}), []);
});

test('a mystic cross between the heart and head lines is found, kept in the code, and read', () => {
  for (const seed of [1, 2, 3]) {
    const with_ = analyze(makeImage({ seed, extra: { crossH, crossV } }));
    assert.equal(with_.features.special_marks.mystic_cross, 'CANDIDATE', `cross found (seed ${seed})`);
    const [c] = [with_.features.special_marks.cross_arms];
    const mid = [(c[0][0][0] + c[0][1][0]) / 2, (c[0][0][1] + c[0][1][1]) / 2];
    assert.ok(Math.hypot(mid[0] - 0.415, mid[1] - 0.295) < 0.03, `cross at the drawn place (${mid})`);
    const back = decodeHand(encodeHand(with_));
    assert.equal(back.features.special_marks.mystic_cross, 'CANDIDATE');
    assert.ok(specialMarks(back.features).some((x) => x.name === '神秘十字線'));
    // 十字がない手・1本の短い横線・運命線だけ・荒い肌では、十字にしない
    for (const opts of [{}, { extra: { crossH } }, { extra: { fate } }, { noise: 45 }]) {
      const r = analyze(makeImage({ seed, ...opts }));
      assert.notEqual(r.features.special_marks.mystic_cross, 'CANDIDATE', `no cross from ${JSON.stringify(Object.keys(opts.extra || opts))} (seed ${seed})`);
    }
  }
  // 運命線に短い横線が交わる形も神秘十字線とみなす
  const bar = (t) => [0.4 + 0.08 * t, 0.33];
  assert.equal(analyze(makeImage({ seed: 1, extra: { fate, bar } })).features.special_marks.mystic_cross, 'CANDIDATE');
  // 十字を含まない古い形式の文字列も読める
  const old = encodeHand(analyze(makeImage({ seed: 1 })));
  assert.ok(!old.includes('~'));
  assert.equal(decodeHand(old).features.special_marks.mystic_cross, 'NONE');
});

test('changes since the last reading list only large differences', () => {
  const prev = { fate_line: { status: 'UNRESOLVED' }, heart_line: { status: 'DETECTED', length_norm: 0.5, clarity: 0.5 }, head_line: { status: 'DETECTED', length_norm: 0.4, clarity: 0.6 } };
  const now = { fate_line: { status: 'DETECTED', length_norm: 0.6, clarity: 0.6 }, heart_line: { status: 'DETECTED', length_norm: 0.58, clarity: 0.52 }, head_line: { status: 'DETECTED', length_norm: 0.42, clarity: 0.4 } };
  const c = compareReadings(prev, now);
  assert.deepEqual(c.map((x) => `${x.key}:${x.kind}`), ['heart_line:longer', 'head_line:fainter', 'fate_line:appeared']);
  assert.match(changeSummary(c), /育って/);
  assert.match(changeSummary([]), /大きな変化はありません/);
});

test('compatibility is higher for similar warmth and tempo with complementary thinking', () => {
  const p = (axes) => ({ name: 'A', type: 'T', axes });
  const good = compatibility(p({ p: 0.5, a: 0.3, d: -0.6 }), p({ p: 0.5, a: 0.3, d: 0.6 }));
  const poor = compatibility(p({ p: 0.9, a: 0.9, d: 0.2 }), p({ p: -0.9, a: -0.9, d: 0.2 }));
  assert.ok(good.score > poor.score);
  assert.ok(good.score <= 98 && poor.score >= 40);
  assert.equal(good.points.length, 3);
});

test('manual corrections are summarised per line without photos', () => {
  const auto = [[0, 0], [0.1, 0], [0.2, 0], [0.3, 0], [0.4, 0]];
  const moved = auto.map(([u, v], i) => [u, v + (i === 0 ? 0.05 : 0.01)]);
  const log = [correctionOf('life_line', auto, moved), correctionOf('life_line', null, auto), correctionOf('fate_line', auto, null)];
  assert.deepEqual(log.map((e) => e.kind), ['moved', 'added', 'deleted']);
  assert.equal(log[0].start, 0.05);
  const s = correctionStats(log);
  assert.equal(s[0].line, 'life_line');
  assert.equal(s[0].total, 2);
  assert.equal(s[0].moved, 1);
  assert.equal(s[0].start, 0.05);
  assert.equal(s[1].deleted, 1);
});
