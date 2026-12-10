# BEARN Cashi Payment — Supabase Edge Functions Only

All payment processing runs through Supabase Edge Functions. Cloudflare Pages serves the website only; it must not create orders, check Cashi status, release paid content, or receive the Cashi webhook.

## Database
For an existing database, ensure migrations `19_cashi_auto_link_payments.sql`, `20_cashi_payment_payload.sql`, and `33_payment_link_cashi_checkout.sql` are applied after their prerequisite migrations. Do not rerun the master SQL on a database that already received incremental migrations.

## Supabase Secrets
Set `CASHI_API_KEY` and `CASHI_WEBHOOK_SECRET` in Supabase Secrets. Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to deployed Edge Functions. Never put service-role or Cashi API keys in browser JavaScript or Cloudflare Pages.

## Deploy Edge Functions
Deploy these functions:
- `create-payment` — Auto Link order creation.
- `check-payment` — Auto Link status verification.
- `auto-link-payment-access` — Auto Link paid access.
- `create-payment-link` — creator-priced Payment Link order creation.
- `check-payment-link` — Payment Link status verification.
- `payment-link-payment-access` — release destination only after payment is paid.
- `cashi-webhook` — validates Cashi signature and updates Supabase orders.

```bash
supabase functions deploy create-payment
supabase functions deploy check-payment
supabase functions deploy auto-link-payment-access
supabase functions deploy create-payment-link
supabase functions deploy check-payment-link
supabase functions deploy payment-link-payment-access
supabase functions deploy cashi-webhook
```

## Cashi webhook
Configure exactly this URL in Cashi:
`https://YOUR_PROJECT_REF.supabase.co/functions/v1/cashi-webhook`

Do not configure Cloudflare `/api/cashi-webhook` and do not configure two destinations for the same merchant. The function validates `X-Gateway-Signature` against the raw request body using HMAC-SHA256 and `CASHI_WEBHOOK_SECRET`. If webhook amount is omitted, the order stays pending until Cashi `check-status` confirms `SETTLED` and the amount.

## Frontend routing
The browser invokes Supabase Edge Functions using `supabase.functions.invoke()`:
- Auto Link: `create-payment`, `check-payment`, `auto-link-payment-access`.
- Payment Link: `create-payment-link`, `check-payment-link`, `payment-link-payment-access`.

No payment flow should call Cloudflare `/api/*` handlers. The old Cloudflare payment create/status/access and webhook handlers are removed from this package.

## Production checklist
1. Deploy all seven functions above.
2. Set both Cashi secrets in Supabase.
3. Configure the Cashi webhook to the Supabase URL above only.
4. Test Auto Link Rp3,500; confirm creator earning Rp2,000 exactly once.
5. Test Payment Link at its saved price; confirm creator earning 90% exactly once.
6. Test pending, settled, failed, expired, and repeated webhook delivery.
7. Confirm unpaid orders cannot access destination URLs.
8. Confirm browser create/check/access calls go to `*.supabase.co/functions/v1/*`, not Cloudflare `/api/*`.

A live Cashi transaction, production webhook signature, Supabase secrets, and wallet credit cannot be proven from this ZIP alone; those checks require the deployed Supabase and Cashi environments.

## Cashi admin fee and IDR amount handling
The checkout now keeps the saved Auto Link / Payment Link price as the base amount and displays Cashi's documented fee rate (up to 0.7%) as a separate buyer-side admin fee. The browser receives `requestedAmount`, `adminFee`, and `amount` (the buyer-facing total) from the create-order Edge Function response. The platform fee / creator net calculations remain separate and are not increased by the Cashi admin fee.

Both status verifiers and the signed webhook parse Indonesian and international formatted IDR strings (for example `3.525`, `3.525,00`, `3,525.00`, and `Rp 3.525`) as integer Rupiah. Payment Link status verification uses the amount returned by Cashi `check-status`; it does not treat the original create-order amount as proof that the buyer paid.

No new SQL migration is required for this code-only fix. Redeploy the five changed functions (`create-payment`, `check-payment`, `create-payment-link`, `check-payment-link`, and `cashi-webhook`) and publish the updated `payment.html`, `js/payment.js`, and `css/payment.css` to Cloudflare Pages.
