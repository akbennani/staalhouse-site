# Booking worker

Small Cloudflare Worker that makes staalhouse.com bookable:

- `GET /quote` reads availability, minimum stay and nightly prices live from Hospitable and returns the total incl. Amsterdam tourist tax, the 1/3 deposit and the balance due on arrival.
- `POST /checkout` re-checks the dates and opens Stripe Checkout for the deposit.
- `POST /stripe-webhook` runs after payment: it blocks the nights in Hospitable (which closes them on Airbnb and Booking.com) with the guest's details in the calendar note. If the dates were taken in the meantime, it refunds the deposit in full.

## Setup (one time)

1. **Cloudflare**: create a free account. Create an API token with the "Edit Cloudflare Workers" template. Note your Account ID.
2. **Hospitable**: Settings → Integrations → API access → Access tokens → Add new, with Read and Write.
3. **Stripe**: Developers → API keys → Create restricted key with *Checkout Sessions: Write* and *Refunds: Write*.
4. In GitHub, repo Settings → Secrets and variables → Actions, add `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `HOSPITABLE_TOKEN`, `STRIPE_SECRET_KEY`.
5. Run the "Deploy booking worker" action. Its log shows the worker URL (`https://staalhouse-booking.<name>.workers.dev`).
6. **Stripe webhook**: Developers → Webhooks → Add endpoint `<worker URL>/stripe-webhook`, events `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Add its signing secret as GitHub secret `STRIPE_WEBHOOK_SECRET` and run the action again.
7. Put the worker URL in `<meta name="booking-api" content="...">` in `index.html` and `designer-room.html`. Until then the form keeps working as the old email request.

Prices, tourist tax, an optional direct discount and cleaning fees are set in `wrangler.toml`.

## Nuki door codes

Every 15 minutes the worker also gives each Hospitable reservation of The Staal House its own Nuki Keypad code (`src/nuki.js`):

- 7 days before check-in it makes a 6-digit code in Nuki named `SH <reservation code>`, valid from check-in minus 4 hours until check-out plus 3 hours.
- 47 hours before check-in (just after Hospitable's check-in instructions) it sends the code to the guest in the reservation thread, in the guest's language (EN, NL, FR, DE, ES, IT). It checks the thread first, so a guest never gets it twice. Late bookings get it within 15 minutes.
- When dates change, the code moves along. Codes of cancelled or finished stays are deleted. Codes not starting with `SH ` (your own, the cleaner's) are never touched.
- Direct bookings from the website are calendar blocks, not reservations, so they get no code automatically.

Setup: in Nuki Web (web.nuki.io) go to API, generate an API token with the smart lock and authorization scopes, and add it as GitHub secret `NUKI_API_TOKEN`. Run the deploy action. `NUKI_SEND_MESSAGES = "0"` in `wrangler.toml` is a test mode: codes appear in the Nuki app, but guests get nothing. Set it to `"1"` when the codes look right.

## Minut noise alerts

When the Minut sensor in The Staal House warns about noise, the guest who is staying gets a friendly message in the reservation thread (`src/minut.js`), in their language:

- 1st warning: a friendly "please keep it down a little".
- 2nd warning (10 minutes later, still loud): a firmer message about the neighbours and quiet after 22:00.
- 3rd warning and "It's quiet": nothing to the guest; you already get Minut's own alert.
- Never the same message twice to one stay within an hour, and nothing when nobody is staying.

Minut's API is only in the Pro plan, so this works from Minut's alert emails instead: a Google Apps Script in your Gmail (`../apps-script/minut-to-worker.gs`) checks every minute for new Minut emails and posts them to `POST /minut-alert`. It signs each call with a Google ID token of your account; the worker only accepts your account (`MINUT_GOOGLE_EMAIL_SHA256`). No extra keys or secrets are needed. When a guest gets a message (or would get one in test mode), the script emails you a short summary.

Setup: create a project on script.google.com, paste `minut-to-worker.gs` and `appsscript.json` (show the manifest in the project settings), run `setup()` once and allow access. `MINUT_SEND_MESSAGES = "0"` in `wrangler.toml` is a test mode: you get the summary emails, guests get nothing. Set it to `"1"` when the texts and timing look right.

## Guest is in

The first time a guest opens the front door with their own Keypad code, you get an email: "Gast binnen: <name> (<time>)", with the booking, number of guests and check-out. Only once per stay; the cleaner's and your own codes never trigger it.

The same Apps Script as the Minut alerts asks the worker every 5 minutes (`GET /nuki-arrivals`, `src/arrivals.js`). The worker reads the Nuki activity log for keypad openings by `SH <reservation code>` codes and adds the guest's name from Hospitable; the script remembers which stays it already emailed. Setup: paste the new `minut-to-worker.gs` over the old one and run `setup()` once more. Stays that came in before that get no email.
