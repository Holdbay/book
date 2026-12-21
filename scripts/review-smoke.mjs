// End-to-end check of review requests against a running `wrangler dev --test-scheduled`.
// Usage: node scripts/review-smoke.mjs [baseUrl]
// Needs DEV_ADMIN=1, PUBLIC_URL and MAIL_FROM in .dev.vars. Writes test rows to the local D1.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:8787";
const secret = readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/TOKEN_SECRET=(.+)/)[1].trim();
const sig = (purpose, id) => createHmac("sha256", secret).update(`${purpose}:${id}`).digest("base64url");
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
let pass = 0;
const ok = (name) => { pass++; console.log(`PASS ${name}`); };

function sql(q) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--json", "--command", q], { encoding: "utf8" });
  return JSON.parse(out)[0].results;
}

const now = Date.now();
const rows = {
  due: { end: now - 3 * HOUR },
  noShow: { end: now - 3 * HOUR, noShow: 1 },
  optedOut: { end: now - 3 * HOUR, email: "stopped@example.com" },
  old: { end: now - 5 * DAY },
  future: { end: now + 2 * DAY },
  tooRecent: { end: now - 30 * MIN },
  cancelled: { end: now - 3 * HOUR, status: "cancelled" },
};
for (const [name, r] of Object.entries(rows)) {
  r.id = randomUUID();
  const email = r.email ?? `${name.toLowerCase()}@example.com`;
  sql(
    `INSERT INTO bookings (id, event_id, start_ms, end_ms, guest_name, guest_email, guest_tz, status, token_hash, created_ms, no_show)
     VALUES ('${r.id}', 1, ${r.end - 30 * MIN}, ${r.end}, 'Review ${name}', '${email}', 'America/New_York', '${r.status ?? "confirmed"}', 'rv-${r.id}', ${r.end - 3 * DAY}, ${r.noShow ?? 0})`,
  );
}
sql(`INSERT OR IGNORE INTO review_optouts (email, created_ms) VALUES ('stopped@example.com', ${now})`);
ok("test bookings inserted");

const post = (path, form) =>
  fetch(`${BASE}${path}`, { method: "POST", redirect: "manual", headers: { Origin: BASE, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });

let r = await post("/admin/reviews", { enabled: "1", review_url: "http://not-https.example", delay_min: "120", review_line: "x" });
assert.match(r.headers.get("location") ?? "", /bad_review/);
ok("non-https review link refused");

r = await post("/admin/reviews", { enabled: "1", review_url: "https://example.com/review", delay_min: "120", review_line: "A short review helps us a lot." });
assert.match(r.headers.get("location") ?? "", /msg=reviews_saved/);
ok("review settings saved");

const cron = () => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*`);
r = await cron();
assert.equal(r.status, 200);
await new Promise((res) => setTimeout(res, 1500));

const sent = Object.fromEntries(sql("SELECT id, review_sent_ms FROM bookings WHERE guest_name LIKE 'Review %'").map((x) => [x.id, x.review_sent_ms]));
assert.ok(sent[rows.due.id], "due booking claimed");
for (const n of ["noShow", "optedOut", "old", "future", "tooRecent", "cancelled"]) assert.equal(sent[rows[n].id], null, `${n} must not be claimed`);
ok("cron claims only the finished, eligible booking");

const firstSent = sent[rows.due.id];
await cron();
await new Promise((res) => setTimeout(res, 1500));
assert.equal(sql(`SELECT review_sent_ms FROM bookings WHERE id = '${rows.due.id}'`)[0].review_sent_ms, firstSent);
ok("second cron run sends nothing new");

r = await fetch(`${BASE}/r/${rows.due.id}/${sig("optout", rows.due.id)}`, { redirect: "manual" });
assert.equal(r.status, 404);
ok("opt-out signature doesn't work as a review link");

r = await fetch(`${BASE}/r/${rows.due.id}/${sig("review", rows.due.id)}`, { redirect: "manual" });
assert.equal(r.status, 302);
assert.equal(r.headers.get("location"), "https://example.com/review");
assert.ok(sql(`SELECT review_clicked_ms FROM bookings WHERE id = '${rows.due.id}'`)[0].review_clicked_ms);
ok("review link redirects and counts the click");

r = await fetch(`${BASE}/u/${rows.due.id}/${sig("optout", rows.due.id)}`);
assert.equal(r.status, 200);
assert.match(await r.text(), /Stop review emails/);
assert.equal(sql("SELECT COUNT(*) AS n FROM review_optouts WHERE email = 'due@example.com'")[0].n, 0);
ok("opening the stop link only shows a button");

r = await post(`/u/${rows.due.id}/${sig("optout", rows.due.id)}`, {});
assert.equal(r.status, 200);
assert.equal(sql("SELECT COUNT(*) AS n FROM review_optouts WHERE email = 'due@example.com'")[0].n, 1);
ok("pressing the button opts the guest out");

r = await post(`/admin/bookings/${rows.tooRecent.id}/no-show`, { no_show: "1" });
assert.equal(sql(`SELECT no_show FROM bookings WHERE id = '${rows.tooRecent.id}'`)[0].no_show, 1);
ok("host can mark a no-show before the email goes out");

const admin = await (await fetch(`${BASE}/admin`)).text();
assert.match(admin, /Review requests/);
assert.match(admin, /1 sent, 1 opened/);
ok("admin shows the review panel and counts");

console.log(`\n${pass} checks passed`);
