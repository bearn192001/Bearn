// BEARN Cashi webhook — deploy as Supabase Edge Function `cashi-webhook`.
// Cashi docs: X-Gateway-Signature = HMAC-SHA256(raw request body, webhook secret).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
});

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function parseMoney(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : NaN;
  let text = String(value ?? "").trim().replace(/[\s\u00a0]/g, "").replace(/^(?:IDR|Rp)/i, "");
  if (!text) return NaN;
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) {
    text = text.replace(/\./g, "").replace(/,\d{1,2}$/, "");
  } else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(text)) {
    text = text.replace(/,/g, "").replace(/\.\d{1,2}$/, "");
  } else if (/^\d+[.,]\d{1,2}$/.test(text)) {
    text = text.replace(/[.,]\d{1,2}$/, "");
  } else {
    text = text.replace(/[.,]/g, "");
  }
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : NaN;
}
function validCashiPaidAmount(expected, paid) {
  // Cashi's signed PAYMENT_SETTLED payload is authoritative; the sample
  // check-status response can exceed create-order.amount. Never credit more
  // than the stored creator_net/platform split when an overpayment is reported.
  return Number.isSafeInteger(expected) && Number.isSafeInteger(paid) && paid >= expected;
}
async function verifySignature(rawBody, signature, secret) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, rawBody);
  return safeEqual(toHex(digest), String(signature).trim().toLowerCase());
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const webhookSecret = Deno.env.get("CASHI_WEBHOOK_SECRET") || "";
  if (!supabaseUrl || !serviceRoleKey || !webhookSecret) {
    console.error("Cashi webhook configuration missing", {
      supabaseUrl: !!supabaseUrl,
      serviceRoleKey: !!serviceRoleKey,
      webhookSecret: !!webhookSecret
    });
    return json({ ok: false, message: "Konfigurasi webhook Supabase belum lengkap." }, 503);
  }

  // Verify the exact raw bytes before parsing JSON (required by Cashi docs).
  const rawBody = await req.arrayBuffer();
  const signature = req.headers.get("x-gateway-signature") || "";
  if (!signature) return json({ ok: false, message: "Missing signature." }, 401);
  try {
    if (!(await verifySignature(rawBody, signature, webhookSecret))) {
      console.warn("Cashi webhook rejected: invalid signature");
      return json({ ok: false, message: "Invalid signature." }, 401);
    }
  } catch (error) {
    console.error("Cashi signature verification error", error);
    return json({ ok: false, message: "Signature verification failed." }, 500);
  }

  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    return json({ ok: false, message: "Invalid JSON." }, 400);
  }

  if (payload?.event !== "PAYMENT_SETTLED") {
    return json({ ok: true, ignored: true, reason: "event_not_payment_settled" });
  }

  const data = payload?.data || {};
  const orderId = String(data.order_id || "").trim();
  const paymentStatus = String(data.status || "").trim().toUpperCase();
  if (!orderId) return json({ ok: false, message: "Webhook tidak menyertakan data.order_id." }, 400);
  // Cashi dashboard may send a signed TEST- order to validate webhook connectivity.
  if (orderId.startsWith("TEST-")) {
    return json({ ok: true, test: true, message: "Test connection successful" });
  }
  if (paymentStatus !== "SETTLED") {
    return json({ ok: true, ignored: true, reason: "payment_not_settled", orderId });
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // Both order types are matched against the immutable amount snapshot saved
  // when the order was created. Auto Link price comes from auto_links.price;
  // Payment Link price comes from payment_links.price.
  let order = null;
  let orderType = "";
  let lookupError = null;
  for (const column of ["provider_merchant_reference", "provider_reference"]) {
    const result = await db.from("auto_link_orders")
      .select("id,status,gross_amount,buyer_total_amount,provider")
      .eq("provider", "CASHI")
      .eq(column, orderId)
      .maybeSingle();
    if (result.error) { lookupError = result.error; break; }
    if (result.data) { order = result.data; orderType = "auto"; break; }
  }
  if (!lookupError && !order) {
    for (const column of ["checkout_reference", "provider_reference"]) {
      const result = await db.from("payment_link_orders")
        .select("id,status,gross_amount,provider")
        .eq("provider", "CASHI")
        .eq(column, orderId)
        .maybeSingle();
      if (result.error) { lookupError = result.error; break; }
      if (result.data) { order = result.data; orderType = "payment"; break; }
    }
  }
  if (lookupError) {
    console.error("Cashi webhook order lookup failed", lookupError);
    return json({ ok: false, message: "Gagal mencari order di Supabase." }, 500);
  }
  if (!order) {
    console.error("Cashi webhook order not found", { orderId });
    return json({ ok: false, message: "Order Cashi tidak ditemukan pada tabel Auto Link maupun Payment Link.", orderId }, 404);
  }
  if (order.status === "paid") return json({ ok: true, alreadyPaid: true, paymentId: order.id, type: orderType });

  // Cashi's documented webhook example guarantees order_id and status, but
  // does not include amount. A valid HMAC + exact stored order reference +
  // PAYMENT_SETTLED/SETTLED is therefore sufficient when amount is omitted.
  // If Cashi does include an amount, reject underpayment; do not infer a fee
  // percentage or cap a higher provider-reported settled amount.
  const rawPaidAmount = [data.amount, data.paid_amount, data.total_amount, payload?.amount]
    .find(value => value !== undefined && value !== null && String(value).trim() !== "");
  const expectedAmount = Number(orderType === "auto"
    ? (order.buyer_total_amount ?? order.gross_amount)
    : order.gross_amount);
  if (rawPaidAmount !== undefined) {
    const paidAmount = parseMoney(rawPaidAmount);
    if (!validCashiPaidAmount(expectedAmount, paidAmount)) {
      console.warn("Cashi webhook amount mismatch", { orderId, expectedAmount, paidAmount: Number.isFinite(paidAmount) ? paidAmount : null });
      return json({ ok: false, message: "Nominal penyelesaian Cashi lebih kecil dari total pembayaran order BEARN." }, 400);
    }
  }

  const table = orderType === "auto" ? "auto_link_orders" : "payment_link_orders";
  const paidAmountForUpdate = rawPaidAmount !== undefined
    ? parseMoney(rawPaidAmount)
    : null;
  const paidUpdate = { status: "paid", paid_at: new Date().toISOString() };
  if (orderType === "auto" && Number.isSafeInteger(paidAmountForUpdate)) {
    paidUpdate.buyer_total_amount = paidAmountForUpdate;
  }
  const { data: updated, error: updateError } = await db.from(table)
    .update(paidUpdate)
    .eq("id", order.id)
    .in("status", ["pending", "failed", "expired"])
    .select("id,status")
    .maybeSingle();

  if (updateError) {
    console.error("Cashi webhook could not mark order paid", updateError);
    return json({ ok: false, message: "Gagal memperbarui status pembayaran di Supabase." }, 500);
  }
  if (!updated) {
    const { data: latest, error: latestError } = await db.from(table)
      .select("id,status").eq("id", order.id).maybeSingle();
    if (latestError || latest?.status !== "paid") {
      return json({ ok: false, message: "Status pembayaran belum berhasil diperbarui." }, 500);
    }
  }
  console.log("Cashi payment settled", { paymentId: order.id, orderId, type: orderType });
  return json({ ok: true, paymentId: order.id, status: "paid", type: orderType });
});
