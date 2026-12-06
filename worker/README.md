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
