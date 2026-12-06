// 保存（文字列化）・問いの選び方・鑑定・URL の往復を確かめる
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeHand, decodeHand } from '../public/palmcode.mjs';
import { chooseQuestion, diagnose } from '../public/engine.mjs';
import { POOLS, ARCHETYPES } from '../public/data.mjs';
import { encode, decode } from '../public/share.mjs';
import { makeImage, analyze } from './synthetic-palm.mjs';

const knowledge = JSON.parse(readFileSync(new URL('../public/knowledge.json', import.meta.url)));
const full = analyze(makeImage());
const partial = analyze(makeImage({ lines: ['heart_line', 'life_line'], seed: 5 }));

test('a hand survives encoding: same lines, shapes within quantisation error', () => {
  const code = encodeHand(full);
  assert.match(code, /^[A-Za-z0-9_*-]+$/);
  const back = decodeHand(code);
  for (const key of ['heart_line', 'head_line', 'life_line']) {
    assert.equal(back.features[key].status, 'DETECTED');
    const a = full.paths[key], b = back.paths[key];
    assert.ok(Math.hypot(a[0][0] - b[0][0], a[0][1] - b[0][1]) < 0.03, `${key} start moved`);
    assert.ok(Math.hypot(a.at(-1)[0] - b.at(-1)[0], a.at(-1)[1] - b.at(-1)[1]) < 0.03, `${key} end moved`);
    assert.ok(Math.abs(full.features[key].length_norm - back.features[key].length_norm) < 0.05);
  }
  // 文字列 → 測定値 → 文字列 でも、ずれは量子化の1目盛り程度（鑑定は常に文字列から組み立て直した値で行う）
  const again = encodeHand(back);
  assert.equal(again.length, code.length);
  assert.ok([...again].filter((c, i) => c !== code[i]).length <= 2);
});

test('a missing line stays missing after encoding', () => {
  const back = decodeHand(encodeHand(partial));
  assert.notEqual(back.features.head_line.status, 'DETECTED');
  assert.equal(back.paths.head_line, undefined);
  assert.throws(() => decodeHand(encodeHand(partial) + 'A'));
});

test('questions come from the right pool and the most useful one ranks first', () => {
  const innate = decodeHand(encodeHand(full)).features;
  for (const slot of ['q1', 'q2', 'q3']) {
    const sel = chooseQuestion(slot, { innate, acquired: null, answers: {} });
    assert.ok(POOLS[slot].includes(sel.question));
    assert.equal(sel.top.length, 2);
    for (let i = 1; i < sel.ranking.length; i++) assert.ok(sel.ranking[i - 1].ig >= sel.ranking[i].ig);
  }
  // 乱数を与えると、最近出た問いは（ほかに役立つ問いがあれば）避ける
  const base = chooseQuestion('q1', { innate, acquired: null, answers: {} });
  const recent = [base.ranking[0].id];
  for (const u of [0, 0.3, 0.6, 0.99]) {
    const sel = chooseQuestion('q1', { innate, acquired: null, answers: {} }, { rand: () => u, recent });
    assert.notEqual(sel.question.id, recent[0]);
  }
});

test('diagnosis is deterministic and restored from the URL identically', () => {
  const innateCode = encodeHand(full), acquiredCode = encodeHand(partial);
  const answers = { q1: `${POOLS.q1[0].id}.${POOLS.q1[0].options[1].id}`, q3: `${POOLS.q3[2].id}.${POOLS.q3[2].options[0].id}` };
  const profile = { name: 'さくら', dominant: 'R', theme: 'love', birthday: '1990-05-12' };
  const hash = encode({ profile, innateCode, acquiredCode, answers, date: new Date(2026, 11, 15) });
  const saved = decode('#' + hash);
  assert.deepEqual(saved.profile, profile);
  assert.deepEqual(saved.answers, answers);
  assert.equal(saved.innateCode, innateCode);
  assert.equal(saved.acquiredCode, acquiredCode);
  const run = () => diagnose({
    innate: decodeHand(saved.innateCode).features, acquired: decodeHand(saved.acquiredCode).features,
    answers: saved.answers, profile: saved.profile, date: saved.date, code: `${saved.innateCode}.${saved.acquiredCode}`,
  }, knowledge);
  const a = run(), b = run();
  assert.deepEqual(a, b);
  assert.ok(ARCHETYPES[a.archetype.key]);
  assert.equal(a.topics[0].id, 'love');
  assert.equal(a.traits.length, 5);
  assert.ok(a.fortunes.every((f) => f.v >= 1 && f.v <= 5));
  assert.equal(a.comparison.length, 6);
  assert.equal(a.path.length, 2);
});

test('one-hand readings and broken links are handled', () => {
  const hash = encode({ profile: { dominant: 'L', theme: 'any' }, innateCode: encodeHand(full), acquiredCode: null, answers: {}, date: new Date(2026, 0, 15) });
  const saved = decode(hash);
  assert.equal(saved.acquiredCode, null);
  assert.equal(saved.profile.name, '');
  const r = diagnose({ innate: decodeHand(saved.innateCode).features, acquired: null, answers: {}, profile: saved.profile, date: saved.date }, knowledge);
  assert.equal(r.comparison, null);
  assert.equal(decode('#r=9.x'), null);
  assert.equal(decode('#something-else'), null);
});
