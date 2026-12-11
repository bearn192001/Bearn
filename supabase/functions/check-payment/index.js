// Supabase Edge Function: check-payment
// Cashi docs: GET /api/check-status/:orderId; SETTLED is accepted only for
// a stored Cashi provider reference and a matching paid amount.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
});

function unwrap(payload) {
  let current = payload;
  for (let i = 0; i < 4; i++) {
    if (!current || typeof current !== "object") break;
    if (current.data && typeof current.data === "object") current = current.data;
    else if (current.result && typeof current.result === "object") current = current.result;
    else if (current.transaction && typeof current.transaction === "object") current = current.transaction;
    else break;
  }
  return current || {};
}
function pickAmount(...values) {
  return values.find(value => value !== undefined && value !== null && String(value).trim() !== "");
}
function pickNonEmptyString(...values) {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}
function parseMoney(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : NaN;
  let text = String(value ?? "").trim().replace(/[\s\u00a0]/g, "").replace(/^(?:IDR|Rp)/i, "");
  if (!text) return NaN;
  // Indonesian thousands format: 3.525 or 3.525,00 -> 3525.
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) {
    text = text.replace(/\./g, "").replace(/,\d{1,2}$/, "");
  // International format: 3,525.00 -> 3525.
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(text)) {
    text = text.replace(/,/g, "").replace(/\.\d{1,2}$/, "");
  // Decimal-only formats (e.g. 3525.00 or 3525,00).
  } else if (/^\d+[.,]\d{1,2}$/.test(text)) {
    text = text.replace(/[.,]\d{1,2}$/, "");
  } else {
    text = text.replace(/[.,]/g, "");
  }
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : NaN;
}
function validCashiPaidAmount(expected, paid) {
  // Cashi's check-status example can report a settled amount above create-order.amount.
  // Trust only the authenticated provider response and matching order reference;
  // the creator/platform split always remains based on the saved base price.
  return Number.isSafeInteger(expected) && Number.isSafeInteger(paid) && paid >= expected;
}
async function checkCashiStatus(orderId, apiKey) {
  const response = await fetch(`https://cashi.id/api/check-status/${encodeURIComponent(orderId)}`, {
    method: "GET", headers: { "x-api-key": apiKey, "Accept": "application/json" },
    cache: "no-store", signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let payload;
  try { payload = raw ? JSON.parse(raw) : {}; }
  catch { return { ok: false, message: "Respons check-status Cashi bukan JSON yang valid." }; }
  const success = payload?.success === true || payload?.data?.success === true || payload?.result?.success === true;
  if (!response.ok || !success) return { ok: false, message: payload?.message || payload?.error || `Cashi check-status gagal (HTTP ${response.status}).` };
  return { ok: true, payload, transaction: unwrap(payload) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cashiApiKey = Deno.env.get("CASHI_API_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);
  if (!cashiApiKey) return json({ ok: false, message: "CASHI_API_KEY belum dipasang pada Supabase Secrets." }, 503);

  let body;
  try { body = await req.json(); } catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }
  const paymentId = String(body?.paymentId || body?.id || "").trim();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(paymentId)) {
    return json({
      ok: false,
      message: "ID pembayaran tidak valid. Gunakan paymentId UUID dari respons create-payment, bukan orderId Cashi.",
      receivedType: paymentId ? "non_uuid" : "missing"
    }, 400);
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: order, error: readError } = await db.from("auto_link_orders")
    .select("id,status,gross_amount,buyer_total_amount,provider,provider_reference,provider_merchant_reference")
    .eq("id", paymentId).maybeSingle();
  if (readError) return json({ ok: false, message: `Gagal membaca order Supabase: ${readError.message}` }, 500);
  if (!order || order.provider !== "CASHI" || !Number.isSafeInteger(Number(order.gross_amount)) || Number(order.gross_amount) < 2000) return json({ ok: false, message: "Transaksi tidak ditemukan atau tidak valid." }, 404);
  if (order.status === "paid") return json({ ok: true, status: "paid", verifiedBy: "database" });

  // Cashi create-order returns its provider ID as `orderId`. That is the ID
  // required in GET /api/check-status/:orderId. The check-status response may
  // echo our merchant ID as `order_id`; it is not necessarily the same value
  // as the provider ID. Prefer the provider ID for the request and retain the
  // merchant reference as an allowed response identifier.
  const providerReference = String(order.provider_reference || "").trim();
  const merchantReference = String(order.provider_merchant_reference || "").trim();
  const allowedReturnedIds = new Set([providerReference, merchantReference].filter(Boolean));
  if (!providerReference && !merchantReference) {
    return json({ ok: true, status: order.status, message: "Referensi transaksi Cashi belum tersimpan pada order BEARN." });
  }

  const lookupReferences = providerReference
    ? [providerReference]
    : [merchantReference];
  let transaction = null, gatewayStatus = "", lastMessage = "";
  for (const lookupReference of lookupReferences) {
    const result = await checkCashiStatus(lookupReference, cashiApiKey);
    if (!result.ok) { lastMessage = result.message; continue; }

    // Cashi's documented response uses `order_id`; some gateway responses
    // expose `orderId`, and wrappers may place either field at different levels.
    // Select the first NON-EMPTY value (not merely the first non-null value).
    const returnedId = pickNonEmptyString(
      result.transaction.order_id,
      result.transaction.orderId,
      result.payload?.data?.order_id,
      result.payload?.data?.orderId,
      result.payload?.result?.order_id,
      result.payload?.result?.orderId,
      result.payload?.order_id,
      result.payload?.orderId
    );

    // If Cashi echoes an identifier, it must match one of the two references
    // saved by BEARN. If it omits the identifier entirely, the response is
    // still bound to the exact provider order ID used in the authenticated
    // check-status request; amount and SETTLED checks below remain mandatory.
    if (returnedId && !allowedReturnedIds.has(returnedId)) {
      lastMessage = "Order ID dari Cashi tidak cocok dengan referensi transaksi BEARN.";
      continue;
    }

    transaction = result.transaction;
    gatewayStatus = pickNonEmptyString(
      transaction.status,
      result.payload?.data?.status,
      result.payload?.result?.status,
      result.payload?.status
    ).toUpperCase();
    if (gatewayStatus === "SETTLED") break;
  }

  if (gatewayStatus !== "SETTLED") {
    if (["FAILED", "EXPIRED", "CANCELLED", "CANCELED"].includes(gatewayStatus)) {
      const localStatus = gatewayStatus === "EXPIRED" ? "expired" : "failed";
      const { error: stateError } = await db.from("auto_link_orders").update({ status: localStatus })
        .eq("id", order.id).eq("status", "pending");
      if (stateError) return json({ ok: false, message: `Gagal memperbarui status transaksi: ${stateError.message}` }, 500);
      return json({ ok: true, status: localStatus, gatewayStatus });
    }
    if (!gatewayStatus && lastMessage) return json({ ok: false, status: order.status, message: lastMessage }, 502);
    return json({ ok: true, status: order.status, gatewayStatus: gatewayStatus || null, message: "Cashi belum mengonfirmasi pembayaran sebagai SETTLED." });
  }

  // Cashi's documented check-status amount can include its own provider-side
  // fee (the docs example: create amount 50000, settled amount 50078).
  // The amount BEARN actually submitted to create-order is gross_amount.
  // Do not compare against buyer_total_amount: an earlier BEARN build added
  // 0.7% locally and double-counted the Cashi fee.
  const expected = Number(order.gross_amount);
  const rawPaid = pickAmount(transaction?.amount, transaction?.paid_amount, transaction?.total_amount);
  const paid = parseMoney(rawPaid);
  if (!validCashiPaidAmount(expected, paid)) {
    return json({ ok: false, status: order.status,
      message: "Nominal penyelesaian Cashi lebih kecil dari total pembayaran order BEARN.",
      expectedAmount: expected, paidAmount: Number.isFinite(paid) ? paid : null }, 409);
  }

  const { error: updateError } = await db.from("auto_link_orders")
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("id", order.id).in("status", ["pending", "failed", "expired"]);
  if (updateError) return json({ ok: false, message: `Cashi menyatakan SETTLED, tetapi Supabase gagal memperbarui order: ${updateError.message}` }, 500);

  const { data: confirmed, error: confirmError } = await db.from("auto_link_orders")
    .select("status").eq("id", order.id).maybeSingle();
  if (confirmError) return json({ ok: false, message: `Status pembayaran gagal dibaca ulang: ${confirmError.message}` }, 500);
  return json({ ok: true, status: confirmed?.status || "paid", verifiedBy: "cashi_check_status" });
});
