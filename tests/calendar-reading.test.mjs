import test from "node:test";
import assert from "node:assert/strict";
import { calendarReading } from "../public/calendar-reading.mjs";

test("assigns pillars, and only adds the hour pillar for a supplied time", () => {
  const dateOnly = calendarReading("2000-01-07");
  assert.deepEqual(dateOnly.pillars, { year: "己卯", month: "丁丑", day: "甲子", hour: null });
  assert.equal(dateOnly.sun_sign, "山羊座");
  assert.equal(calendarReading("2000-01-07", "01:15").pillars.hour, "乙丑");
  assert.equal(calendarReading("2000-02-31"), null);
});

test("holds the year and month pillars on a solar-term boundary without an hour", () => {
  const uncertain = calendarReading("2026-02-04");
  assert.equal(uncertain.pillars.year, null);
  assert.equal(uncertain.pillars.month, null);
  assert.equal(calendarReading("2026-02-04", "01:00").pillars.year, "乙巳");
  assert.equal(calendarReading("2026-02-04", "12:00").pillars.year, "丙午");
});

test("holds the Sun sign on a zodiac boundary without an hour", () => {
  assert.equal(calendarReading("2026-03-20").sun_sign, null);
  assert.equal(calendarReading("2026-03-20", "08:00").sun_sign, "魚座");
  assert.equal(calendarReading("2026-03-21", "08:00").sun_sign, "牡羊座");
});
