// 合成した手のひら画像で、線の検出が「正しい場所に、なめらかな線として」見つかるかを確かめる
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TRUE, makeImage, analyze } from './synthetic-palm.mjs';
import { fateStartZone } from '../public/palmlines.mjs';
import { lineReading } from '../public/reading.mjs';
import { encodeHand, decodeHand } from '../public/palmcode.mjs';

const KNOWLEDGE = JSON.parse(readFileSync(new URL('../public/knowledge.json', import.meta.url)));

/** 検出した線の各点から、本物の線までの距離（掌の幅を1とした単位）の平均 */
function meanError(path, key) {
  const truth = Array.from({ length: 400 }, (_, k) => TRUE[key](k / 399));
  const d = path.map(([u, v]) => Math.min(...truth.map(([a, b]) => Math.hypot(u - a, v - b))));
  return d.reduce((s, x) => s + x, 0) / d.length;
}

test('finds the three main lines where they are drawn, as smooth curves', () => {
  const { paths, features } = analyze(makeImage());
  for (const key of Object.keys(TRUE)) {
    assert.ok(paths[key], `${key} should be detected`);
    assert.equal(features[key].status, 'DETECTED');
    const err = meanError(paths[key], key);
    assert.ok(err < 0.035, `${key} mean error ${err.toFixed(3)} should be < 0.035`);
    // なめらかさ：隣り合う区間の向きが急に変わらない
    const p = paths[key];
    for (let i = 2; i < p.length; i++) {
      const a = Math.atan2(p[i - 1][1] - p[i - 2][1], p[i - 1][0] - p[i - 2][0]);
      const b = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]);
      const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      assert.ok(turn < 0.5, `${key} turns sharply (${turn.toFixed(2)} rad) at point ${i}`);
    }
  }
});

test('a line that is not in the picture is reported as not found', () => {
  const { paths, features } = analyze(makeImage({ lines: ['heart_line', 'life_line'], seed: 7 }));
  assert.ok(paths.heart_line && paths.life_line);
  assert.equal(paths.head_line, undefined);
  assert.notEqual(features.head_line.status, 'DETECTED');
});

test('plain skin texture produces no main lines', () => {
  const { paths } = analyze(makeImage({ lines: [], seed: 3 }));
  for (const key of Object.keys(TRUE)) assert.ok(!paths[key], `${key} should not be invented from noise`);
});

test('line ends match the drawn creases, so the coloured line has the same length', () => {
  for (const seed of [1, 4]) {
    const { paths } = analyze(makeImage({ seed }));
    for (const key of Object.keys(TRUE)) {
      const p = paths[key];
      const ends = [TRUE[key](0), TRUE[key](1)];
      for (const end of [p[0], p[p.length - 1]]) {
        const d = Math.min(...ends.map(([a, b]) => Math.hypot(end[0] - a, end[1] - b)));
        assert.ok(d < 0.07, `${key} (seed ${seed}) end is ${d.toFixed(3)} away from the real end`);
      }
    }
  }
});

test('the head line never runs above the heart line', () => {
  for (const seed of [1, 2, 5]) {
    const { paths } = analyze(makeImage({ seed }));
    const heart = paths.heart_line, head = paths.head_line;
    for (const [u, v] of head) {
      const near = heart.reduce((b, p) => (Math.abs(p[0] - u) < Math.abs(b[0] - u) ? p : b));
      if (Math.abs(near[0] - u) < 0.02) assert.ok(v > near[1], `head line crosses the heart line at u=${u.toFixed(2)} (seed ${seed})`);
    }
  }
});

/** 線の両端が本物の両端からどれだけ離れているか（大きい方） */
function endError(path, key) {
  const ends = [TRUE[key](0), TRUE[key](1)];
  return Math.max(...[path[0], path[path.length - 1]].map((p) => Math.min(...ends.map(([a, b]) => Math.hypot(p[0] - a, p[1] - b)))));
}

test('a line broken in the middle is joined into one smooth line from its start to its end', () => {
  const gaps = { life_line: [[0.42, 0.56]], head_line: [[0.45, 0.58]] };
  for (const seed of [1, 3]) {
    const { paths, features } = analyze(makeImage({ seed, gaps }));
    for (const key of Object.keys(gaps)) {
      assert.ok(paths[key], `${key} (seed ${seed}) should be found`);
      assert.equal(features[key].status, 'DETECTED');
      const e = endError(paths[key], key);
      assert.ok(e < 0.07, `${key} (seed ${seed}) should run past the gap to its real end (end off by ${e.toFixed(3)})`);
      assert.ok(meanError(paths[key], key) < 0.035, `${key} stays on the crease`);
    }
  }
});

test('a line made of short, slightly offset pieces is read as one line', () => {
  for (const seed of [1, 6]) {
    const { paths } = analyze(makeImage({ seed, fragments: ['heart_line', 'life_line'] }));
    for (const key of ['heart_line', 'life_line']) {
      assert.ok(paths[key], `${key} (seed ${seed}) should be found`);
      const e = endError(paths[key], key);
      assert.ok(e < 0.07, `${key} (seed ${seed}) end off by ${e.toFixed(3)}`);
      assert.ok(meanError(paths[key], key) < 0.035, `${key} mean error ${meanError(paths[key], key).toFixed(3)}`);
    }
  }
});

test('vertical lines on the little-finger side never cross, and a slanted crease is not taken for the sun line', () => {
  const lerp = (a, b) => (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const extra = {
    fate: lerp([0.5, 0.95], [0.43, 0.3]),
    mercury: lerp([0.7, 0.85], [0.84, 0.14]),
    diagonal: lerp([0.86, 0.22], [0.46, 0.88]), // 両方を斜めに横切るしわ
  };
  const crosses = (a, b) => {
    const uAt = (p, v) => p.reduce((best, q) => (Math.abs(q[1] - v) < Math.abs(best[1] - v) ? q : best))[0];
    const lo = Math.max(Math.min(...a.map((p) => p[1])), Math.min(...b.map((p) => p[1])));
    const hi = Math.min(Math.max(...a.map((p) => p[1])), Math.max(...b.map((p) => p[1])));
    if (hi - lo < 0.05) return false;
    const signs = new Set();
    for (let v = lo; v <= hi; v += 0.01) signs.add(Math.sign(uAt(a, v) - uAt(b, v)));
    return signs.has(1) && signs.has(-1);
  };
  for (const seed of [1, 2, 4]) {
    const { paths } = analyze(makeImage({ seed, extra }));
    const keys = ['fate_line', 'sun_line', 'mercury_line'].filter((k) => paths[k]);
    // 斜めのしわの一部を太陽線（薬指へほぼまっすぐ上る線）と取りちがえない
    if (paths.sun_line) {
      const a = paths.sun_line[0], b = paths.sun_line[paths.sun_line.length - 1];
      assert.ok(Math.abs(b[0] - a[0]) <= 0.45 * Math.abs(b[1] - a[1]), `a slanted crease was read as the sun line (seed ${seed})`);
    }
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      assert.ok(!crosses(paths[keys[i]], paths[keys[j]]), `${keys[i]} and ${keys[j]} cross (seed ${seed})`);
    }
  }
});

test('plain skin texture produces no secondary lines either', () => {
  for (const seed of [3, 8, 11]) {
    const { paths } = analyze(makeImage({ lines: [], seed, noise: 22 }));
    for (const key of ['fate_line', 'sun_line', 'mercury_line']) assert.ok(!paths[key], `${key} invented from noise (seed ${seed})`);
  }
});

test('the life line starts where the head line starts, even when its curved top is broken', () => {
  // 頭脳線と同じ点から始まり、上のほうで強く曲がる生命線。始まってすぐのところが途切れている（以前の版は途切れの先から始めていた）
  const head0 = TRUE.head_line(0);
  const life2 = (t) => [head0[0] + 0.31 * (1 - (1 - t) ** 2.2), head0[1] + 0.6 * t];
  for (const seed of [1, 2, 5]) {
    const { paths } = analyze(makeImage({ seed, lines: ['heart_line', 'head_line'], extra: { life2 }, gaps: { life2: [[0.03, 0.2]] } }));
    const p = paths.life_line;
    assert.ok(p, `life line found (seed ${seed})`);
    const d = Math.hypot(p[0][0] - head0[0], p[0][1] - head0[1]);
    assert.ok(d < 0.05, `life line starts ${d.toFixed(3)} away from its real start (seed ${seed})`);
    assert.ok(meanError2(p, life2) < 0.03, 'the joined start follows the curve');
  }
});

function meanError2(path, f) {
  const truth = Array.from({ length: 400 }, (_, k) => f(k / 399));
  return path.reduce((s, [u, v]) => s + Math.min(...truth.map(([a, b]) => Math.hypot(u - a, v - b))), 0) / path.length;
}

test('the head line starts at the index-side palm edge even when its start is broken', () => {
  // 掌のふち（u = -0.01）から始まる頭脳線。始まってすぐのところが途切れている（以前の版は途切れの先 u≈0.06 から始めていた）
  const head2 = (t) => { const u = -0.01 + 0.82 * t; return [u, 0.3 + 0.2 * Math.max(0, u)]; };
  for (const seed of [1, 2, 5]) {
    const { paths } = analyze(makeImage({ seed, edgeU: -0.01, lines: ['heart_line', 'life_line'], extra: { head2 }, gaps: { head2: [[0.02, 0.1]] } }));
    const p = paths.head_line;
    assert.ok(p, `head line found (seed ${seed})`);
    assert.ok(p[0][0] <= 0.05, `head line starts at u=${p[0][0].toFixed(3)}, short of the palm edge (seed ${seed})`);
    assert.ok(meanError2(p, head2) < 0.03, 'the joined start follows the crease');
  }
});

test('the heart line is followed to its end as it curves up between the index and middle fingers', () => {
  // 小指側から始まり、終わりで急に指のほうへ上がる感情線（以前の版は上がり始めで止まり、終点が 0.15 ずれていた）
  const heart3 = (t) => [0.95 - 0.65 * t, 0.25 - 0.05 * t - 2.2 * Math.max(0, t - 0.7) ** 2];
  const end = heart3(1);
  for (const seed of [1, 2, 5]) {
    const { paths } = analyze(makeImage({ seed, lines: ['head_line', 'life_line'], extra: { heart3 } }));
    const p = paths.heart_line;
    assert.ok(p, `heart line found (seed ${seed})`);
    const e = p[p.length - 1];
    const d = Math.hypot(e[0] - end[0], e[1] - end[1]);
    assert.ok(d < 0.04, `heart line ends ${d.toFixed(3)} away from its real end (seed ${seed})`);
    assert.ok(Math.hypot(p[0][0] - heart3(0)[0], p[0][1] - heart3(0)[1]) < 0.05, 'and starts on the little-finger side');
    assert.ok(meanError2(p, heart3) < 0.03, 'the joined end follows the crease');
  }
});

test('the fate line runs from near the wrist across the head and heart lines up to the middle finger', () => {
  // 掌の中央を手首の近くから中指のつけ根（土星丘）まで上る運命線（以前の版は感情線で止めていた）
  const fate = (t) => [0.5 - 0.1 * t, 0.96 - 0.94 * t];
  // 頭脳線のあたりで終わる運命線は、その先へのばさない
  const shortFate = (t) => [0.5 - 0.05 * t, 0.96 - 0.56 * t];
  for (const seed of [1, 2, 5]) {
    const full = analyze(makeImage({ seed, extra: { fate } }));
    const p = full.paths.fate_line;
    assert.ok(p, `fate line found (seed ${seed})`);
    const [bottom, top] = [p[0], p[p.length - 1]];
    assert.ok(top[1] < 0.06 && Math.abs(top[0] - 0.4) < 0.04, `fate line reaches the middle finger (top at ${top.map((v) => v.toFixed(2))}, seed ${seed})`);
    assert.ok(bottom[1] > 0.88, `fate line starts near the wrist (bottom at ${bottom.map((v) => v.toFixed(2))})`);
    assert.equal(full.features.fate_line.end_zone, 'UNDER_MIDDLE');
    assert.equal(full.features.fate_line.start_zone, 'WRIST');
    // 鑑定には「手首の近くから」「中指のつけ根まで」の読み方が入る
    const text = lineReading(KNOWLEDGE.rules.fate_line, full.features.fate_line);
    assert.match(text, /手首の近く/);
    assert.match(text, /中指のつけ根/);
    // URL・QR から組み立て直しても、始まりと終わりは変わらない
    const back = decodeHand(encodeHand(full));
    assert.equal(back.features.fate_line.start_zone, 'WRIST');
    assert.equal(back.features.fate_line.end_zone, 'UNDER_MIDDLE');
    assert.ok(meanError2(p, fate) < 0.03, 'the fate line stays on the crease');
    const short = analyze(makeImage({ seed, extra: { fate: shortFate } })).paths.fate_line;
    assert.ok(short, 'short fate line found');
    assert.ok(Math.abs(short[short.length - 1][1] - 0.4) < 0.05, `a fate line ending near the head line is not extended (top v=${short[short.length - 1][1].toFixed(2)}, seed ${seed})`);
  }
});

test('the start of the fate line is named from where it begins', () => {
  const life = Array.from({ length: 40 }, (_, k) => { const t = k / 39; return [0.06 + 0.25 * t - 0.1 * t * t, 0.15 + 0.8 * t]; });
  assert.equal(fateStartZone([[0.45, 0.95], [0.42, 0.3]], life), 'WRIST');
  assert.equal(fateStartZone([[0.66, 0.8], [0.45, 0.3]], life), 'LUNA');
  assert.equal(fateStartZone([[0.45, 0.65], [0.42, 0.3]], life), 'MID_PALM');
  assert.equal(fateStartZone([life[30], [0.42, 0.3]], life), 'LIFE_LINE');
  assert.equal(fateStartZone(null), 'UNASSESSED');
});
