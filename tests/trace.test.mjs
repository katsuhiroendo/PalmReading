import test from "node:test";
import assert from "node:assert/strict";
import { analyze, palmGeometry, SIZE } from "../public/trace.mjs";

const names = ["life_line", "head_line", "heart_line"];

function plane({ shift = 0, lines = true } = {}) {
  const output = new Float32Array(SIZE * SIZE);
  const valley = value => 40 * Math.exp(-(value ** 2) / 2.6);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const heart = lines && x >= 22 && x <= 114 ? valley(y - (19 + x * 0.23 + shift)) : 0;
      const head = lines && x >= 13 && x <= 109 ? valley(y - (42 + x * 0.21 + shift)) : 0;
      const life = lines && y >= 27 && y <= 111 ? valley(x - (25 + 23 * Math.sin(y / SIZE * Math.PI) + shift)) : 0;
      output[y * SIZE + x] = 160 + x * 0.15 - Math.max(heart, head, life);
    }
  }
  return output;
}

test("three continuous creases yield independent paths and stable measurements", () => {
  const { features, paths } = analyze([-1, 0, 1].map(shift => plane({ shift })));
  for (const name of names) {
    assert.equal(features[name].status, "DETECTED", name);
    assert.ok(features[name].agreement > 0.9, name);
    assert.ok(features[name].length_norm > 0.35, name);
  }
  assert.equal(features.special_marks.transverse_crease, "SEPARATE");
  assert.ok(paths.heart_line[0][0] > paths.heart_line.at(-1)[0]);
  assert.ok(features.life_line.end_norm[1] > 0.85);
});

test("plain lighting gradients and one-frame artifacts do not produce a reading", () => {
  const empty = plane({ lines: false });
  assert.deepEqual(analyze([empty]).paths, {});
  assert.deepEqual(analyze([empty, empty, plane()]).paths, {});
});

test("an uploaded photo does not report multi-frame agreement", () => {
  const result = analyze([plane()]);
  assert.equal(result.features.head_line.status, "DETECTED");
  assert.equal(result.features.head_line.agreement, null);
});

test("a shared transverse crease is reported once as a candidate", () => {
  const image = Float32Array.from({ length: SIZE * SIZE }, (_, offset) => {
    const x = offset % SIZE;
    const y = Math.floor(offset / SIZE);
    const delta = y - 42 - x * 0.10;
    return x < 17 || x > 113 ? 160 : 160 - 55 * Math.exp(-(delta ** 2) / 4);
  });
  const { paths, features } = analyze([image, image, image]);
  assert.deepEqual(Object.keys(paths), ["transverse"]);
  assert.equal(features.special_marks.transverse_crease, "CANDIDATE");
  assert.equal(features.head_line.status, "UNRESOLVED");
  assert.equal(features.heart_line.status, "UNRESOLVED");
});

test("rotating and mirroring the hand preserves anatomical coordinates", () => {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  Object.assign(points, { 0: { x: .5, y: .8 }, 9: { x: .5, y: .3 },
    5: { x: .33, y: .31 }, 17: { x: .68, y: .38 } });
  const original = palmGeometry(points, 1000, 1000);
  const transformed = palmGeometry(points.map(({ x, y }) => ({ x: 1 - y, y: 1 - x })), 1000, 1000);
  assert.equal(original.facingHand, "LEFT");
  assert.equal(transformed.facingHand, "RIGHT");
  const [x, y] = original.map(0.23, 0.79);
  const [u, v] = transformed.map(0.23, 0.79);
  assert.ok(Math.abs(u - (1000 - y)) < 1e-8);
  assert.ok(Math.abs(v - (1000 - x)) < 1e-8);
});

test("independent central and finger-side creases can become supplementary candidates", () => {
  const image = Float32Array.from({ length: SIZE * SIZE }, (_, offset) => {
    const x = offset % SIZE;
    const y = Math.floor(offset / SIZE);
    const dark = center => 34 * Math.exp(-((x - center) ** 2) / 2.6);
    const fate = y > 42 && y < 114 ? dark(68) : 0;
    const sun = y > 19 && y < 66 ? dark(91) : 0;
    const mercury = y > 27 && y < 75 ? dark(109) : 0;
    return 170 - Math.max(fate, sun, mercury);
  });
  const { features, paths } = analyze([image, image, image]);
  for (const name of ["fate_line", "sun_line", "mercury_line"]) {
    assert.equal(features[name].status, "DETECTED", name);
    assert.ok(paths[name][0][1] > paths[name].at(-1)[1], name);
  }
});

test("fine zigzags do not carry through to the measured path", () => {
  const image = Float32Array.from({ length: SIZE * SIZE }, (_, offset) => {
    const x = offset % SIZE;
    const y = Math.floor(offset / SIZE);
    return x < 20 || x > 108 ? 175 : 175 - 45 * Math.exp(-((y - 23 - x * 0.12 - 1.4 * Math.sin(x * 1.7)) ** 2) / 6);
  });
  const path = analyze([image]).paths.heart_line;
  assert.ok(path.length > 60);
  const largestTurn = Math.max(...path.slice(2).map((point, index) =>
    Math.abs(point[1] - 2 * path[index + 1][1] + path[index][1])));
  assert.ok(largestTurn < 0.55, String(largestTurn));
});

test("a close view can corroborate the same crease without promoting unrelated marks", () => {
  const full = plane();
  const close = plane({ shift: 1 });
  const unrelated = plane({ shift: 22 });
  assert.equal(analyze([full], undefined, [close]).features.heart_line.detail_confirmed, true);
  const baseline = analyze([full]).features.heart_line;
  const unconfirmed = analyze([full], undefined, [unrelated]).features.heart_line;
  assert.equal(unconfirmed.detail_confirmed, false);
  assert.deepEqual(unconfirmed.end_norm, baseline.end_norm);
});

test("independent captures prefer a repeated crease and still accept a clearly observed single capture", () => {
  const first = plane();
  const corroborating = plane({ shift: 1 });
  const conflict = plane({ shift: 19 });
  const agreed = analyze([first, conflict, corroborating], undefined, [], true).features.heart_line;
  assert.equal(agreed.status, "DETECTED");
  assert.equal(agreed.examined_captures, 3);
  assert.equal(agreed.matching_captures, 2);

  const disagreed = analyze([first, conflict], undefined, [], true).features.heart_line;
  assert.equal(disagreed.status, "DETECTED");
  assert.equal(disagreed.matching_captures, 1);
});

test("a single up-close view can confirm a crease missing in the whole view", () => {
  const first = plane();
  const blank = plane({ lines: false });
  const result = analyze([blank], undefined, [first], true);
  assert.equal(result.features.heart_line.status, "DETECTED");
  assert.equal(result.features.heart_line.matching_captures, 0);
  assert.equal(result.features.heart_line.matching_close_captures, 1);
});

test("six distinct creases are recovered together, including short recurring supplementary lines", () => {
  const image = plane();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const valley = center => 20 * Math.exp(-((x - center) ** 2) / 4);
      const fate = y >= 70 && y <= 99 ? valley(68) : 0;
      const sun = y >= 14 && y <= 37 ? valley(92) : 0;
      const mercury = y >= 53 && y <= 75 ? valley(108) : 0;
      image[y * SIZE + x] -= Math.max(fate, sun, mercury);
    }
  }
  const result = analyze([image, image], undefined, [], true);
  for (const name of [...names, "fate_line", "sun_line", "mercury_line"]) {
    assert.equal(result.features[name].status, "DETECTED", name);
  }
  assert.equal(result.features.fate_line.search_mode, "RECOVERY");
  assert.equal(analyze([image], undefined, [], true).features.fate_line.status, "DETECTED");
});

test("an empty series evaluates every line without fabricating geometry", () => {
  const blank = plane({ lines: false });
  const result = analyze([blank, blank], undefined, [blank], true);
  assert.deepEqual(Object.keys(result.paths), []);
  for (const name of [...names, "fate_line", "sun_line", "mercury_line"]) {
    assert.equal(result.features[name].status, "UNRESOLVED");
  }
});
