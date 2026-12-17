import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIcs } from "../src/ics.ts";

const base = {
  uid: "abc@holdbay",
  sequence: 0,
  method: "REQUEST" as const,
  startMs: Date.UTC(2027, 0, 12, 14, 0),
  endMs: Date.UTC(2027, 0, 12, 14, 30),
  summary: "Intro call",
  description: "Video call",
  location: "Video call",
  organizerEmail: "bookings@example.com",
  organizerName: "Host",
  attendeeEmail: "guest@example.com",
  attendeeName: "Guest",
  nowMs: Date.UTC(2027, 0, 1),
};

test("a name can't change the attendee address", () => {
  const out = buildIcs({ ...base, attendeeName: 'Eve:mailto:evil@example.com;X="1"' });
  const line = out.replace(/\r\n /g, "").split("\r\n").find((l) => l.startsWith("ATTENDEE"))!;
  assert.ok(line.startsWith('ATTENDEE;CN="Eve:mailto:evil@example.com;X= 1";'));
  assert.ok(line.endsWith(":mailto:guest@example.com"));
});

test("carriage returns can't start a new calendar line", () => {
  const out = buildIcs({ ...base, description: "a\r\nMETHOD:CANCEL\rb" });
  const lines = out.split("\r\n");
  assert.equal(lines.filter((l) => l.startsWith("METHOD:")).length, 1);
  assert.ok(!out.replace(/\r\n/g, "").includes("\r"));
});
