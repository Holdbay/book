// End-to-end check against a running `wrangler dev` (default http://localhost:8787).
// Usage: node scripts/smoke.mjs [baseUrl]
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:8787";
const secret = readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/TOKEN_SECRET=(.+)/)[1].trim();
const tokenFor = (id) => createHmac("sha256", secret).update(`manage:${id}`).digest("base64url");
const H = { "Content-Type": "application/json", Origin: BASE };
let ipN = 0;
const ip = () => ({ "CF-Connecting-IP": `203.0.113.${(ipN++ % 250) + 1}` });
const DAY = 86400000;
let pass = 0;
const ok = (name) => { pass++; console.log(`PASS ${name}`); };

async function slots() {
  const now = Date.now();
  const r = await fetch(`${BASE}/api/slots?event=intro&from=${now}&to=${now + 40 * DAY}`);
  assert.equal(r.status, 200);
  return (await r.json()).slots;
}
const book = (startMs, extra = {}) =>
  fetch(`${BASE}/api/bookings`, {
    method: "POST",
    headers: { ...H, ...ip() },
    body: JSON.stringify({ event: "intro", startMs, name: "Test Guest", email: "guest@example.com", note: "", tz: "Europe/London", ...extra }),
  });

const s0 = await slots();
assert.ok(s0.length > 10, "expected open slots");
assert.ok(s0.every((t) => t > Date.now() + 4 * 3600000 - 60000), "min notice respected");
ok(`slots listed (${s0.length} in 40 days)`);

// Every slot is Mon-Thu 9:00-16:30 New York time.
const ny = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23" });
for (const t of s0) {
  const p = Object.fromEntries(ny.formatToParts(t).map((x) => [x.type, x.value]));
  assert.ok(["Mon", "Tue", "Wed", "Thu"].includes(p.weekday), `weekday ${p.weekday}`);
  const m = Number(p.hour) * 60 + Number(p.minute);
  assert.ok(m >= 540 && m <= 990, `time ${p.hour}:${p.minute}`);
}
ok("slots match weekly hours in host time zone");

let r = await book(s0[0]);
assert.equal(r.status, 201);
const b1 = await r.json();
ok("booking created (201)");

r = await book(s0[0], { email: "other@example.com" });
assert.equal(r.status, 409);
ok("same time again is refused (409)");

// Race: 20 people hit the same slot at once. Exactly one wins.
const target = s0[5];
const results = await Promise.all(Array.from({ length: 20 }, (_, i) => book(target, { email: `racer${i}@example.com` }).then((x) => x.status)));
assert.equal(results.filter((x) => x === 201).length, 1, `statuses ${results}`);
assert.equal(results.filter((x) => x === 409).length, 19);
ok("20 parallel bookings for one slot: 1 booked, 19 refused");

const s1 = await slots();
assert.ok(!s1.includes(s0[0]) && !s1.includes(target));
ok("booked times are gone from the list");

r = await fetch(`${BASE}/api/bookings`, { method: "POST", headers: { ...H, Origin: "https://evil.example" }, body: "{}" });
assert.equal(r.status, 403);
ok("other-site POST blocked (403)");

r = await book(s0[1], { email: "not-an-email", name: "" });
assert.equal(r.status, 400);
assert.deepEqual(Object.keys((await r.json()).fields).sort(), ["email", "name"]);
ok("bad name and email rejected (400)");

r = await book(s0[1] + 60000);
assert.equal(r.status, 409);
ok("off-grid start refused");

r = await book(Date.now() + 3600000);
assert.equal(r.status, 409);
ok("start inside minimum notice refused");

r = await book(s0[1], { website: "http://spam.example" });
assert.equal(r.status, 400);
ok("honeypot field rejected");

// Find booking id via manage page: the id isn't returned, so look it up by token from the DB-free side:
// we know the token is HMAC(id); fetch admin page and pull ids from cancel forms.
const admin = await (await fetch(`${BASE}/admin`)).text();
const ids = [...admin.matchAll(/\/admin\/bookings\/([0-9a-f-]{36})\/cancel/g)].map((m) => m[1]);
assert.ok(ids.length >= 2, "admin lists bookings");
ok(`admin lists ${ids.length} bookings`);

// Pick the booking at s0[0]: it's the earliest, so first in the list.
const id = ids[0];
const token = tokenFor(id);
r = await fetch(`${BASE}/manage/${token}`);
assert.equal(r.status, 200);
assert.match(await r.text(), /Your booking/);
ok("manage link opens");

r = await fetch(`${BASE}/manage/${"x".repeat(43)}`);
assert.equal(r.status, 404);
ok("wrong token gives 404");

r = await fetch(`${BASE}/api/bookings/reschedule`, { method: "POST", headers: { ...H, ...ip() }, body: JSON.stringify({ token, startMs: s0[2], tz: "America/Chicago" }) });
assert.equal(r.status, 200);
let s2 = await slots();
assert.ok(s2.includes(s0[0]) && !s2.includes(s0[2]));
ok("reschedule frees the old time and takes the new one");

r = await fetch(`${BASE}/api/bookings/reschedule`, { method: "POST", headers: { ...H, ...ip() }, body: JSON.stringify({ token, startMs: target, tz: "America/Chicago" }) });
assert.equal(r.status, 409);
ok("reschedule into a taken time refused");

r = await fetch(`${BASE}/manage/${token}/cancel`, { method: "POST", headers: { Origin: BASE, "Content-Type": "application/x-www-form-urlencoded" }, body: "", redirect: "manual" });
assert.equal(r.status, 200);
assert.match(await r.text(), /Cancel this call\?/);
ok("cancel asks to confirm first");

r = await fetch(`${BASE}/manage/${token}/cancel`, { method: "POST", headers: { Origin: BASE, "Content-Type": "application/x-www-form-urlencoded" }, body: "confirm=yes", redirect: "manual" });
assert.equal(r.status, 303);
s2 = await slots();
assert.ok(s2.includes(s0[2]));
ok("cancel frees the time");

r = await fetch(`${BASE}/api/bookings/reschedule`, { method: "POST", headers: { ...H, ...ip() }, body: JSON.stringify({ token, startMs: s0[3], tz: "America/Chicago" }) });
assert.equal(r.status, 404);
ok("cancelled booking can't be moved");

console.log(`\n${pass} checks passed`);
