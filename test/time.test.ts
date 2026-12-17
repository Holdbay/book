import { test } from "node:test";
import assert from "node:assert/strict";
import { zonedToUtc, localParts } from "../src/time.ts";

test("New York winter and summer", () => {
  assert.equal(zonedToUtc(2027, 1, 12, 9 * 60, "America/New_York"), Date.UTC(2027, 0, 12, 14, 0));
  assert.equal(zonedToUtc(2027, 7, 12, 9 * 60, "America/New_York"), Date.UTC(2027, 6, 12, 13, 0));
});

test("skipped hour on DST start is not a slot", () => {
  // 14 Mar 2027, 2:30 AM does not exist in New York.
  assert.equal(zonedToUtc(2027, 3, 14, 150, "America/New_York"), null);
  assert.equal(zonedToUtc(2027, 3, 14, 180, "America/New_York"), Date.UTC(2027, 2, 14, 7, 0));
});

test("repeated hour on DST end picks one instant", () => {
  const t = zonedToUtc(2027, 11, 7, 90, "America/New_York");
  assert.ok(t !== null);
  const p = localParts(t!, "America/New_York");
  assert.equal(p.hour * 60 + p.minute, 90);
});

test("half-hour and 45-minute zones", () => {
  assert.equal(zonedToUtc(2027, 1, 12, 9 * 60, "Asia/Kolkata"), Date.UTC(2027, 0, 12, 3, 30));
  assert.equal(zonedToUtc(2027, 1, 12, 9 * 60, "Asia/Kathmandu"), Date.UTC(2027, 0, 12, 3, 15));
  assert.equal(zonedToUtc(2027, 1, 12, 9 * 60, "Asia/Jakarta"), Date.UTC(2027, 0, 12, 2, 0));
});
