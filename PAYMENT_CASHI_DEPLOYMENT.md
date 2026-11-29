# BEARN Cashi payment update — deployment notes

## Database
Apply `supabase/20_cashi_payment_payload.sql` in the Supabase SQL Editor. It adds `provider_payload`, which stores the Cashi create-order response for reliable amount reconciliation. Migration 19 also includes this column for fresh installations.

## Supabase Edge Functions
Set these Cashi secrets in Supabase:
- `CASHI_API_KEY`
- `CASHI_WEBHOOK_SECRET` (the webhook signing secret from Cashi Dashboard)

Deploy `create-payment`, `check-payment`, and `cashi-webhook`.

Configure Cashi's webhook URL to:
`https://YOUR_PROJECT_REF.supabase.co/functions/v1/cashi-webhook`

Configure only one Cashi webhook destination for the merchant (Supabase or Cloudflare). Duplicate delivery is handled idempotently by the payment status/credit trigger.

## Cloudflare Pages alternative
The `functions/api/` handlers are also updated. Set:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CASHI_API_KEY`
- `CASHI_WEBHOOK_SECRET`

If using the Cloudflare webhook endpoint, configure Cashi to call:
`https://YOUR_SITE_DOMAIN/api/cashi-webhook`

## Verification
Changed JavaScript files pass `node --check` syntax validation. A live payment cannot be verified from this package alone; test with a Cashi sandbox/test order or a low-value merchant test transaction after deployment and secret configuration.
