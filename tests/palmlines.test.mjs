// 合成した手のひら画像で、線の検出が「正しい場所に、なめらかな線として」見つかるかを確かめる
import test from 'node:test';
import assert from 'node:assert/strict';
import { TRUE, makeImage, analyze } from './synthetic-palm.mjs';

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
