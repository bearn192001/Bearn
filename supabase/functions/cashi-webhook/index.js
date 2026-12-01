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
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const normalized = String(value ?? "").trim().replace(/[\sRp]/gi, "").replace(/,/g, "");
  return normalized ? Number(normalized) : NaN;
}
function validCashiPaidAmount(expected, paid) {
  const feeCeiling = Math.ceil(expected * 0.007);
  return Number.isSafeInteger(expected) && Number.isSafeInteger(paid) &&
    paid >= expected && paid <= expected + feeCeiling;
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

  // Our create-payment function sends BEARNAL-... as order_id and also stores
  // Cashi's returned orderId. Cashi webhook may echo either reference.
  let order = null;
  let lookupError = null;
  for (const column of ["provider_merchant_reference", "provider_reference"]) {
    const result = await db.from("auto_link_orders")
      .select("id,status,gross_amount,provider")
      .eq("provider", "CASHI")
      .eq("gross_amount", 3500)
      .eq(column, orderId)
      .maybeSingle();
    if (result.error) { lookupError = result.error; break; }
    if (result.data) { order = result.data; break; }
  }

  if (lookupError) {
    console.error("Cashi webhook order lookup failed", lookupError);
    return json({ ok: false, message: "Gagal mencari order di Supabase." }, 500);
  }
  if (!order) {
    // Do not silently return 200: Cashi delivery logs must show an unmatched order.
    console.error("Cashi webhook order not found", { orderId });
    return json({ ok: false, message: "Order Cashi tidak ditemukan di auto_link_orders.", orderId }, 404);
  }

  if (order.status === "paid") {
    return json({ ok: true, alreadyPaid: true, paymentId: order.id });
  }

  // Validate the settled amount when Cashi supplies it. The create-order
  // response is retained as a fallback because webhook docs may omit amount.
  const rawPaidAmount = [data.amount, data.paid_amount, data.total_amount, payload?.amount]
    .find(value => value !== undefined && value !== null && String(value).trim() !== "");
  const expectedAmount = Number(order.gross_amount);
  const paidAmount = parseMoney(rawPaidAmount);
  // Some Cashi webhook payloads only include order_id/status. Do not credit from
  // an amount-less webhook; acknowledge it and let check-payment verify Cashi API.
  if (rawPaidAmount === undefined) {
    return json({ ok: true, pendingVerification: true, reason: "amount_missing_check_status_required", orderId });
  }
  if (!validCashiPaidAmount(expectedAmount, paidAmount)) {
    console.warn("Cashi webhook amount mismatch", { orderId, expectedAmount, paidAmount: Number.isFinite(paidAmount) ? paidAmount : null });
    return json({ ok: false, message: "Nominal transaksi Cashi tidak cocok dengan tagihan setelah memperhitungkan biaya admin maksimal 0,7%." }, 400);
  }

  // This status update fires the existing credit_auto_link_order trigger.
  // The trigger credits creator_net once; duplicate webhooks cannot double-credit.
  const { data: updated, error: updateError } = await db.from("auto_link_orders")
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("id", order.id)
    .neq("status", "paid")
    .select("id,status")
    .maybeSingle();

  if (updateError) {
    console.error("Cashi webhook could not mark order paid", updateError);
    return json({ ok: false, message: "Gagal memperbarui status pembayaran di Supabase." }, 500);
  }
  if (!updated) {
    // A concurrent duplicate delivery may have changed the row to paid first.
    const { data: latest, error: latestError } = await db.from("auto_link_orders")
      .select("id,status").eq("id", order.id).maybeSingle();
    if (latestError || latest?.status !== "paid") {
      return json({ ok: false, message: "Status pembayaran belum berhasil diperbarui." }, 500);
    }
  }

  console.log("Cashi Auto Link payment settled", { paymentId: order.id, orderId });
  return json({ ok: true, paymentId: order.id, status: "paid" });
});
