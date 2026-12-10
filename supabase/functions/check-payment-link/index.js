// Supabase Edge Function: check-payment-link
// Verifies Payment Link transactions directly with Cashi from Supabase.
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
function validPaid(expected, paid) {
  // The Cashi docs show check-status.amount may exceed create-order.amount.
  // Do not invent a percentage cap from the undocumented `fee` field.
  return Number.isSafeInteger(expected) && Number.isSafeInteger(paid) && paid >= expected;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cashiKey = Deno.env.get("CASHI_API_KEY") || "";
  if (!url || !serviceKey) return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);
  if (!cashiKey) return json({ ok: false, message: "CASHI_API_KEY belum dipasang pada Supabase Secrets." }, 503);

  let body;
  try { body = await req.json(); } catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }
  const paymentId = String(body?.paymentId || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return json({ ok: false, message: "ID pembayaran tidak valid." }, 400);

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: order, error: readError } = await db.from("payment_link_orders")
    .select("id,status,gross_amount,provider,provider_reference,checkout_reference,provider_payload")
    .eq("id", paymentId).maybeSingle();
  if (readError) return json({ ok: false, message: `Gagal membaca order Supabase: ${readError.message}` }, 500);
  if (!order || order.provider !== "CASHI") return json({ ok: false, message: "Transaksi tidak ditemukan atau tidak valid." }, 404);
  if (order.status === "paid") return json({ ok: true, status: "paid", verifiedBy: "database" });

  const refs = [...new Set([order.provider_reference, order.checkout_reference]
    .map(v => String(v || "").trim()).filter(Boolean))];
  if (!refs.length) return json({ ok: true, status: order.status, message: "Referensi Cashi belum tersimpan." });

  let transaction = null, gatewayStatus = "", lastMessage = "";
  for (const ref of refs) {
    try {
      const response = await fetch(`https://cashi.id/api/check-status/${encodeURIComponent(ref)}`, {
        method: "GET",
        headers: { "x-api-key": cashiKey, "Accept": "application/json" },
        cache: "no-store", signal: AbortSignal.timeout(15000)
      });
      const raw = await response.text();
      let payload;
      try { payload = raw ? JSON.parse(raw) : {}; }
      catch { lastMessage = "Respons check-status Cashi bukan JSON yang valid."; continue; }
      const success = payload?.success === true || payload?.data?.success === true || payload?.result?.success === true;
      if (!response.ok || !success) {
        lastMessage = payload?.message || payload?.error || `Cashi check-status gagal (HTTP ${response.status}).`;
        continue;
      }
      const tx = unwrap(payload);
      const returnedId = String(tx.order_id ?? tx.orderId ?? payload.order_id ?? payload.orderId ?? "").trim();
      if (!returnedId || !refs.includes(returnedId)) {
        lastMessage = "Order ID dari Cashi kosong atau tidak cocok dengan referensi BEARN.";
        continue;
      }
      transaction = tx;
      gatewayStatus = String(tx.status ?? payload.status ?? "").toUpperCase();
      if (gatewayStatus === "SETTLED") break;
    } catch (error) {
      lastMessage = error?.message || "Tidak dapat menghubungi Cashi.";
    }
  }

  if (gatewayStatus !== "SETTLED") {
    if (["FAILED", "EXPIRED", "CANCELLED", "CANCELED"].includes(gatewayStatus)) {
      const localStatus = gatewayStatus === "EXPIRED" ? "expired" : "failed";
      const { error } = await db.from("payment_link_orders").update({ status: localStatus })
        .eq("id", order.id).eq("status", "pending");
      if (error) return json({ ok: false, message: `Gagal memperbarui status transaksi: ${error.message}` }, 500);
      return json({ ok: true, status: localStatus, gatewayStatus });
    }
    if (!gatewayStatus && lastMessage) return json({ ok: false, status: order.status, message: lastMessage }, 502);
    return json({ ok: true, status: order.status, gatewayStatus: gatewayStatus || null,
      message: "Cashi belum mengonfirmasi pembayaran sebagai SETTLED." });
  }

  const rawPaid = [
    transaction?.amount, transaction?.paid_amount, transaction?.total_amount
  ].find(v => v !== undefined && v !== null && String(v).trim() !== "");
  const expected = Number(order.gross_amount);
  const paid = parseMoney(rawPaid);
  if (!validPaid(expected, paid)) {
    return json({ ok: false, status: order.status,
      message: "Nominal penyelesaian Cashi lebih kecil dari nominal order Payment Link.",
      expectedAmount: expected, paidAmount: Number.isFinite(paid) ? paid : null }, 409);
  }

  const { error: updateError } = await db.from("payment_link_orders")
    .update({ status: "paid", paid_at: new Date().toISOString() })
    .eq("id", order.id).in("status", ["pending", "failed", "expired"]);
  if (updateError) return json({ ok: false, message: `Gagal memperbarui status pembayaran: ${updateError.message}` }, 500);

  const { data: confirmed, error: confirmError } = await db.from("payment_link_orders")
    .select("status").eq("id", order.id).maybeSingle();
  if (confirmError) return json({ ok: false, message: `Gagal membaca ulang status pembayaran: ${confirmError.message}` }, 500);
  return json({ ok: true, status: confirmed?.status || "paid", verifiedBy: "cashi_check_status" });
});
