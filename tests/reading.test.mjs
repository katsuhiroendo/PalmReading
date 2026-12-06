import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { compareHands, overallReading, topicReadings } from "../public/reading.mjs";

const { topics } = JSON.parse(readFileSync(new URL("../public/knowledge.json", import.meta.url)));
const titles = ["金運", "仕事運", "未来", "財運", "恋愛", "結婚", "健康運", "旅行"];

test("all requested topics remain visible when no line can be assessed", () => {
  const readings = topicReadings(topics, { head_line: { status: "UNRESOLVED", end_zone: "HORIZONTAL" } });
  assert.deepEqual(readings.map(reading => reading.title), titles);
  assert.ok(readings.every(reading => reading.status === "UNRESOLVED" && reading.evidence === null));
  assert.match(readings.find(reading => reading.id === "wellbeing").limitation, /判定できません/);
});

test("specific findings select different interpretations and retain their measurements", () => {
  const readings = topicReadings(topics, {
    life_line: { status: "DETECTED", branch_type: "FORK_OUTWARD", end_zone: "WRIST" },
    head_line: { status: "DETECTED", end_zone: "HORIZONTAL", branch_type: "WRITERS_FORK", start_gap_norm: 0.15 },
    heart_line: { status: "DETECTED", end_zone: "BETWEEN_INDEX_MIDDLE", upward_turn: 0.16 },
  });
  assert.ok(readings.every(reading => reading.status === "INTERPRETED"));
  assert.equal(readings.find(reading => reading.id === "travel").evidence.value, "FORK_OUTWARD");
  assert.equal(readings.find(reading => reading.id === "career").evidence.value, "WRITERS_FORK");
  assert.notEqual(readings.find(reading => reading.id === "money").interpretation,
    readings.find(reading => reading.id === "wealth").interpretation);
});

test("compares the actual length values from each hand and retains unavailable entries", () => {
  const right = { features: { fate_line: { status: "DETECTED", length_norm: 0.34 } } };
  const left = { features: { fate_line: { status: "DETECTED", length_norm: 0.19 } } };
  const comparison = compareHands(right, left);
  assert.deepEqual(comparison.find(line => line.key === "fate_line"),
    { key: "fate_line", title: "運命線", right: 0.34, left: 0.19, difference: 0.15 });
  assert.equal(comparison.find(line => line.key === "sun_line").difference, null);
});

test("overall reading cites a matching combination and retains a single-line reading", () => {
  const knowledge = JSON.parse(readFileSync(new URL("../public/knowledge.json", import.meta.url)));
  const life = { status: "DETECTED", end_zone: "WRIST" };
  const head = { status: "DETECTED", end_zone: "HORIZONTAL" };
  const combined = overallReading(knowledge, { life_line: life, head_line: head });
  assert.equal(combined.status, "INTERPRETED");
  assert.deepEqual(combined.evidence.map(item => item.label), ["生命線", "頭脳線"]);
  assert.equal(overallReading(knowledge, { life_line: life }).status, "INTERPRETED");
  assert.equal(overallReading(knowledge, {}).status, "UNRESOLVED");
});
