// Supabase Edge Function: create-payment-link
// Creates a Cashi order for the saved creator-defined Payment Link price.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" }
});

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
  const slug = String(body?.slug || "").trim();
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug)) return json({ ok: false, message: "Payment Link tidak valid." }, 400);

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  // Public checkout supports guests. A valid signed-in session is optional and
  // is recorded only as buyer metadata; it is never required for payment/access.
  let buyerUserId = null;
  const bearer = String(req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
  if (bearer) {
    try {
      const { data } = await db.auth.getUser(bearer);
      buyerUserId = data?.user?.id || null;
    } catch { buyerUserId = null; }
  }
  const { data: link, error: linkError } = await db.from("payment_links")
    .select("id,title,slug,price,is_active")
    .eq("slug", slug).eq("is_active", true).maybeSingle();
  if (linkError) return json({ ok: false, message: `Gagal membaca Payment Link: ${linkError.message}` }, 500);
  if (!link) return json({ ok: false, message: "Payment Link tidak ditemukan atau sudah tidak aktif." }, 404);

  const amount = Number(link.price);
  if (!Number.isSafeInteger(amount) || amount < 2000 || amount > 10000000) {
    return json({ ok: false, message: "Nominal Payment Link harus Rp2.000 sampai Rp10.000.000." }, 400);
  }

  let order = null;
  try {
    // Migration 33's BEFORE INSERT trigger derives the billed amount and
    // revenue split from payment_links.price. Keep SQL as the single source
    // of truth instead of duplicating the fee formula here.
    const { data, error } = await db.from("payment_link_orders").insert({
      payment_link_id: link.id,
      buyer_user_id: buyerUserId,
      status: "pending",
      provider: "CASHI"
    }).select("id,gross_amount,platform_fee,creator_net").single();
    if (error || !data?.id) throw new Error(`Gagal membuat order di Supabase: ${error?.message || "ID order tidak ditemukan."}`);
    order = data;
    if (Number(order.gross_amount) !== amount || !Number.isSafeInteger(Number(order.platform_fee)) ||
        Number(order.creator_net) !== amount - Number(order.platform_fee)) {
      throw new Error("Nominal atau pembagian pendapatan Payment Link tidak sesuai data database.");
    }

    const merchantOrderId = `BEARNPL-${String(order.id).replaceAll("-", "").toUpperCase()}`;
    const response = await fetch("https://cashi.id/api/create-order", {
      method: "POST",
      headers: { "x-api-key": cashiKey, "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ amount, order_id: merchantOrderId }),
      signal: AbortSignal.timeout(20000)
    });
    const raw = await response.text();
    let gateway = {};
    try { gateway = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error("Respons Cashi bukan JSON yang valid."); }
    if (!response.ok || gateway?.success !== true) {
      throw new Error(gateway?.message || gateway?.error || `Cashi menolak pembayaran (HTTP ${response.status}).`);
    }

    const providerReference = String(gateway.orderId || gateway.order_id || "").trim();
    const qrUrl = typeof gateway.qrUrl === "string" ? gateway.qrUrl : "";
    const checkoutUrl = typeof gateway.checkout_url === "string" ? gateway.checkout_url : "";
    if (!providerReference || (!qrUrl && !checkoutUrl)) {
      throw new Error("Respons Cashi tidak berisi referensi atau QRIS/checkout URL.");
    }

    const { data: saved, error: saveError } = await db.from("payment_link_orders")
      .update({
        provider_reference: providerReference,
        checkout_reference: merchantOrderId,
        provider_payload: gateway
      })
      .eq("id", order.id).eq("status", "pending")
      .select("id").maybeSingle();
    if (saveError || !saved) {
      throw new Error(`Pembayaran dibuat tetapi referensi Cashi gagal disimpan: ${saveError?.message || "Order tidak lagi pending."}`);
    }

    // Cashi's documented create-order response returns the requested amount.
    // The `fee` field is provider metadata, not a documented percentage formula.
    // Do not add an estimated fee to the buyer-facing amount after QRIS creation.
    if (gateway.amount !== undefined && Number(gateway.amount) !== amount) {
      throw new Error("Nominal pada respons create-order Cashi tidak sama dengan harga Payment Link.");
    }

    return json({
      ok: true, paymentId: order.id, orderId: providerReference,
      amount, requestedAmount: amount, adminFee: 0, cashiFee: gateway.fee ?? null,
      platformFee: Number(order.platform_fee), creatorNet: Number(order.creator_net),
      qrUrl, checkoutUrl, expiresAt: gateway.expires_at || null
    }, 201);
  } catch (error) {
    if (order?.id) {
      await db.from("payment_link_orders").update({ status: "failed" })
        .eq("id", order.id).eq("status", "pending");
    }
    return json({ ok: false, message: error?.message || "Gagal membuat pembayaran Payment Link." }, 502);
  }
});
