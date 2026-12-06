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
