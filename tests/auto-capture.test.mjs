import test from "node:test";
import assert from "node:assert/strict";
import { createHoldDetector, isOpenHand } from "../public/auto-capture.mjs";

function frame(x = 0.5) {
  const landmarks = Array.from({ length: 21 }, () => ({ x, y: 0.75 }));
  for (const index of [5, 9, 13, 17]) {
    landmarks[index + 1] = { x, y: 0.45 };
    landmarks[index + 3] = { x, y: 0.28 };
  }
  return { landmarks, canvas: { width: 1000, height: 800 }, geometry: { palmWidth: 250, palmHeight: 200 } };
}

test("a closed finger prevents automatic capture", () => {
  const open = frame();
  assert.equal(isOpenHand(open), true);
  open.landmarks[8].y = 0.52;
  assert.equal(isOpenHand(open), false);
});

test("three frames from a steady hold are required", () => {
  const detector = createHoldDetector();
  assert.equal(detector.add(frame(), 0), null);
  assert.equal(detector.add(frame(0.502), 450), null);
  assert.equal(detector.add(frame(0.498), 899), null);
  const last = frame();
  const captured = detector.add(last, 925);
  assert.equal(captured.length, 3);
  assert.equal(captured.at(-1), last);
});

test("motion or losing the hand restarts the hold", () => {
  const detector = createHoldDetector();
  detector.add(frame(), 0);
  detector.add(frame(), 450);
  assert.equal(detector.add(frame(0.53), 900), null);
  assert.equal(detector.add(frame(0.53), 1350), null);
  detector.reset();
  assert.equal(detector.add(frame(0.53), 1800), null);
  assert.equal(detector.add(frame(0.53), 2250), null);
  assert.equal(detector.add(frame(0.53), 2700).length, 3);
});
