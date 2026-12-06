import test from "node:test";
import assert from "node:assert/strict";
import { matchesCaptureGuide, nextCapture } from "../public/capture-guidance.mjs";

const ids = ["life_line", "head_line", "heart_line", "fate_line", "sun_line", "mercury_line"];
const detected = Object.fromEntries(ids.map(id => [id, { status: "DETECTED" }]));
const frame = (x, width = 250) => ({
  landmarks: Object.assign([], { 0: { x: 0.5, y: 0.7 }, 9: { x, y: 0.4 } }),
  canvas: { width: 1000, height: 1000 },
  geometry: { palmWidth: width, palmHeight: 300 },
});

test("ends capture when all six lines are detected, and alternates close and tilt while incomplete", () => {
  assert.equal(nextCapture(detected, 1), null);
  const partial = { ...detected, sun_line: { status: "UNRESOLVED" } };
  const close = nextCapture(partial, 1);
  assert.deepEqual(close.missing, ["太陽線"]);
  assert.equal(close.detail, true);
  assert.equal(nextCapture(partial, 2, true).detail, false);
  assert.equal(nextCapture(partial, 3, false).detail, true);
  assert.notEqual(nextCapture(partial, 2, true).tilt, nextCapture(partial, 4, true).tilt);
});

test("unchanged pose does not trigger another automatic capture", () => {
  const upright = frame(0.5);
  assert.equal(matchesCaptureGuide(upright, { tilt: 1 }, upright), false);
  assert.equal(matchesCaptureGuide(frame(0.4), { tilt: 1 }, upright), true);
  assert.equal(matchesCaptureGuide(frame(0.6), { tilt: 1 }, upright), false);
  assert.equal(matchesCaptureGuide(upright, { detail: true }, upright), false);
  assert.equal(matchesCaptureGuide(frame(0.5, 310), { detail: true }, upright), true);
});
