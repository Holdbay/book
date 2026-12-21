# HoldBay Book

A small booking page that runs on Cloudflare Workers. Guests pick a time, get a confirmation email with a calendar file, and can reschedule or cancel from a link in that email. You manage hours, days off and the meeting type from `/admin`.

Built for the HoldBay video "We Let an AI Agent Rebuild Calendly." Shared as-is.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Holdbay/book)

## What it does

- One meeting type per page, with weekly hours, minimum notice and days off.
- Times shown in the guest's own time zone.
- Two people can't book the same time: each 15-minute block is a row in D1 with a unique key, so the second booking fails cleanly.
- Confirmation, reschedule and cancel emails with an `.ics` file, plus reminders 24 hours and 1 hour before.
- Signed reschedule and cancel links, no guest accounts.
- `/admin` behind Cloudflare Access.
- Optional review requests: after a call ends, the guest gets one email with a summary of the call and a link to your Google review page. Off until you paste your review link in `/admin` and turn it on.

No Google Calendar sync. Bookings don't check your calendar for conflicts, so block your busy days in `/admin`.

## Stack

Workers, TypeScript, Hono with server-rendered JSX, D1, a Cron Trigger every 5 minutes for reminders, Email Service for sending, the Workers rate limiting binding, and static assets.

## Deploy with the button

The button copies this repo to your GitHub or GitLab account, creates the D1 database, runs the migrations and deploys the Worker. On the setup page it asks for:

- `TOKEN_SECRET`: run `openssl rand -hex 32` and paste the result.
- The variables below. You can leave them empty for now and set them later under the Worker's Settings.

The page works right after deploy. Email and `/admin` need the steps below.

## After deploy

### 1. Email

1. In the Cloudflare dashboard, go to Compute > Email Service > Email Sending and onboard a domain you own.
2. Set `MAIL_FROM` to an address on that domain, like `bookings@example.com`, and `MAIL_FROM_NAME` to the sender name.
3. Set `HOST_EMAIL` to the inbox that should get new booking notices.

With `MAIL_FROM` empty the app still takes bookings and sends nothing. On the Workers Free plan, Email Service only delivers to verified destination addresses, so emailing any guest needs Workers Paid.

### 2. Admin

1. In Zero Trust, add a self-hosted Access application for `your-domain/admin` and allow only yourself.
2. Copy the application's Audience (AUD) tag into `ACCESS_AUD`.
3. Set `ACCESS_TEAM_DOMAIN` to your team domain, like `yourteam.cloudflareaccess.com`.

Until both are set, `/admin` refuses everyone.

### 3. Your address

Add a custom domain to the Worker if you want one, then set `PUBLIC_URL` to it with no slash at the end. Reminder emails only include the reschedule link when `PUBLIC_URL` is set.

### 4. Your hours

The first migration seeds one 30-minute "Intro call", Monday to Thursday 9:00 to 17:00 New York time. Change the meeting, time zone, hours and days off in `/admin`.

## Variables

| Name | What it's for |
| --- | --- |
| `TOKEN_SECRET` | Secret. Signs the reschedule and cancel links. Changing it breaks links already sent. |
| `PUBLIC_URL` | Your booking page address. |
| `MAIL_FROM` | Sender address on a domain onboarded in Email Service. |
| `MAIL_FROM_NAME` | Sender name. |
| `HOST_EMAIL` | Where booking notices go. Empty skips them. |
| `ACCESS_TEAM_DOMAIN` | Cloudflare Access team domain for `/admin`. |
| `ACCESS_AUD` | Audience tag of the Access application for `/admin`. |

## Deploy from your machine

```sh
npm install
npx wrangler d1 create holdbay-book
npx wrangler secret put TOKEN_SECRET
npm run deploy
```

`npm run deploy` applies the migrations, then deploys. Recent Wrangler versions fill in the database id for you; if yours doesn't, add the `database_id` that `d1 create` printed to `wrangler.jsonc`.

## Run it locally

```sh
npm install
cp .dev.vars.example .dev.vars   # then put a random TOKEN_SECRET in it
npm run db:migrate:local
npm run dev
```

Add `DEV_ADMIN=1` to `.dev.vars` to open `/admin` on localhost without Access. It only works for `localhost` and `127.0.0.1`.

Checks:

```sh
npm run typecheck
npm test
node scripts/smoke.mjs   # against a running `npm run dev`
```

Guest addresses ending in `.invalid` are never emailed, which makes them handy for load tests.

## Known limits

- The reschedule and cancel token is part of the URL, so it shows up in your Worker's request logs. Only people with access to your Cloudflare account can see those.
- No bot check on the booking form beyond the rate limit (10 bookings a minute per IP) and a cap of 3 upcoming bookings per email address.
- One host, one calendar, no payments.
- Review requests go by email only, no SMS. Every guest is asked the same way, once, with a stop link; there's no second reminder. The app counts clicks on the review link, not reviews actually posted. Some mail scanners open links, so the click count can run high.

## License

MIT. See [LICENSE](LICENSE).
