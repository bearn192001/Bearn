# BEARN Payment Routing Audit — Supabase Edge Functions

## Target architecture
All payment server operations are routed through Supabase Edge Functions. Cloudflare Pages serves the website only; it is no longer the payment API or webhook receiver.

| Flow | Supabase Edge Function |
|---|---|
| Auto Link create | `create-payment` |
| Auto Link verify | `check-payment` |
| Auto Link paid access | `auto-link-payment-access` |
| Payment Link create | `create-payment-link` |
| Payment Link verify | `check-payment-link` |
| Payment Link paid access | `payment-link-payment-access` |
| Cashi webhook | `cashi-webhook` |

## Findings fixed
- Payment Link checkout previously called Cloudflare `/api/payment-link-payment-create` and `/api/payment-link-payment-status`. It now invokes `create-payment-link` and `check-payment-link`.
- Payment Link success previously called Cloudflare `/api/payment-link-payment-access`. It now invokes `payment-link-payment-access`.
- Added Supabase Edge Functions for Payment Link order creation, Cashi status verification, and paid destination release.
- Registered new functions in `supabase/config.toml`.
- Removed Cloudflare payment create/status/access handlers and Cloudflare Cashi webhook handler from the package. Cloudflare public-page routing remains.
- Updated Cashi deployment instructions to use the Supabase webhook URL only.

## Existing payment rules retained
- Auto Link Direct Access: Rp2,500 base price; Rp500 platform fee; Rp2,000 creator earning. Buyer admin fee is added separately to the Cashi order total (Rp2,518 at 0.7%).
- Payment Link: saved link price; tiered platform fee: 30% below Rp10,000; 20% from Rp10,000 through Rp30,000; 15% above Rp30,000 (including above Rp100,000).
- Auto Link verification requires the exact buyer total including the separate 0.7% admin fee; Payment Link keeps its existing gateway-fee tolerance.
- `paid` status requires a signed settled webhook with matching amount or successful Cashi `check-status`.
- Existing `credit_paid_link_order()` trigger remains responsible for idempotent creator wallet credit.

## Deployment requirements
1. Ensure prerequisite migrations including 19, 20, 33, and the new 40_auto_link_price_2500.sql are applied.
2. Set `CASHI_API_KEY` and `CASHI_WEBHOOK_SECRET` in Supabase Secrets.
3. Deploy `create-payment`, `check-payment`, `auto-link-payment-access`, `create-payment-link`, `check-payment-link`, `payment-link-payment-access`, and `cashi-webhook`.
4. Set Cashi webhook to `https://YOUR_PROJECT_REF.supabase.co/functions/v1/cashi-webhook` only.
5. Deploy the website files to Cloudflare Pages. Do not configure payment processing secrets or webhook endpoints in Cloudflare.

## Static verification limits
Source references, JavaScript syntax, and frontend-to-function routing can be checked from this ZIP. Live Cashi transactions, production signatures, deployed Supabase secrets, live RLS, and wallet credits require access to the running services and cannot be certified from the ZIP alone.
