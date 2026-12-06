import test from "node:test";
import assert from "node:assert/strict";
import { balancePalmContrast, luminance } from "../public/vision.mjs";

test("low but usable luminance contrast is lifted with a bounded gain", () => {
  const input = new Float32Array([100, 110, 120]);
  assert.ok(luminance(255, 0, 0) < luminance(0, 255, 0));
  assert.deepEqual([...balancePalmContrast(input, [100, 110, 120])], [95.5, 110, 124.5]);
  assert.equal(balancePalmContrast(input, [110, 111, 112]), input);
});
