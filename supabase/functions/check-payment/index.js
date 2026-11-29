// Supabase Edge Function: check-payment
// Uses Cashi's documented GET /api/check-status/:orderId endpoint.
// A successful signed webhook remains supported; this endpoint also reconciles
// payments immediately when the buyer presses "Cek Pembayaran".
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
});

async function checkCashiStatus(orderId, apiKey) {
  const url = `https://cashi.id/api/check-status/${encodeURIComponent(orderId)}`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
      "Accept": "application/json"
    },
    cache: "no-store"
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success !== true) {
    return {
      ok: false,
      httpStatus: response.status,
      message: payload?.message || payload?.error || `Cashi check-status gagal (HTTP ${response.status}).`
    };
  }
  return { ok: true, payload };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cashiApiKey = Deno.env.get("CASHI_API_KEY") || "";
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);
  }
  if (!cashiApiKey) {
    return json({ ok: false, message: "CASHI_API_KEY belum dipasang pada Supabase Secrets." }, 503);
  }

  let body;
  try { body = await req.json(); }
  catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }

  const paymentId = String(body?.paymentId || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) {
    return json({ ok: false, message: "ID pembayaran tidak valid." }, 400);
  }

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: order, error: readError } = await db
    .from("auto_link_orders")
    .select("id,status,gross_amount,provider,provider_reference,provider_merchant_reference")
    .eq("id", paymentId)
    .maybeSingle();

  if (readError) return json({ ok: false, message: `Gagal membaca order Supabase: ${readError.message}` }, 500);
  if (!order || order.provider !== "CASHI" || Number(order.gross_amount) !== 3500) {
    return json({ ok: false, message: "Transaksi tidak ditemukan atau tidak valid." }, 404);
  }
  if (order.status === "paid") return json({ ok: true, status: "paid", verifiedBy: "database" });

  // Cashi's create-order response contains orderId, while the merchant also
  // sends its own order_id. Check both because Cashi may identify either value.
  const candidates = [...new Set([
    String(order.provider_reference || "").trim(),
    String(order.provider_merchant_reference || "").trim()
  ].filter(Boolean))];

  if (!candidates.length) {
    return json({
      ok: true,
      status: order.status,
      message: "Referensi transaksi Cashi belum tersimpan pada order BEARN."
    });
  }

  let settled = false;
  let lastStatus = "";
  let lastMessage = "";

  for (const candidate of candidates) {
    const result = await checkCashiStatus(candidate, cashiApiKey);
    if (!result.ok) {
      lastMessage = result.message;
      continue;
    }

    const gateway = result.payload;
    const returnedOrderId = String(gateway.order_id || "").trim();
    // If Cashi returns an order_id, it must match one of the references
    // created and stored by BEARN before we accept its SETTLED status.
    if (returnedOrderId && !candidates.includes(returnedOrderId)) {
      lastMessage = "Order ID dari Cashi tidak cocok dengan referensi transaksi BEARN.";
      continue;
    }

    lastStatus = String(gateway.status || "").toUpperCase();
    if (lastStatus === "SETTLED") {
      settled = true;
      break;
    }
  }

  if (!settled) {
    return json({
      ok: true,
      status: order.status,
      gatewayStatus: lastStatus || null,
      message: lastMessage || "Cashi belum mengonfirmasi pembayaran sebagai SETTLED."
    });
  }

  // A verified Cashi SETTLED response is authoritative. Update atomically
  // from eligible non-paid states; the database trigger credits the creator once.
  const { error: updateError } = await db
    .from("auto_link_orders")
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("id", order.id)
    .in("status", ["pending", "failed", "expired"]);

  if (updateError) {
    return json({ ok: false, message: `Cashi menyatakan SETTLED, tetapi Supabase gagal memperbarui order: ${updateError.message}` }, 500);
  }

  // Re-read to handle a concurrent webhook/manual check safely.
  const { data: confirmed, error: confirmError } = await db
    .from("auto_link_orders")
    .select("status")
    .eq("id", order.id)
    .maybeSingle();

  if (confirmError) {
    return json({ ok: false, message: `Pembayaran terverifikasi Cashi, tetapi status database gagal dibaca: ${confirmError.message}` }, 500);
  }

  return json({
    ok: true,
    status: confirmed?.status || "paid",
    verifiedBy: "cashi_check_status"
  });
});
