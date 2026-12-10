// Supabase Edge Function: payment-link-payment-access
// Releases the destination only after the matching order is confirmed paid.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store, private" }
});

function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function signAccessPayload(payload, secret) {
  const encoded = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = base64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded)));
  return `v1.${encoded}.${signature}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !serviceKey) return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);

  let body;
  try { body = await req.json(); } catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }
  const paymentId = String(body?.paymentId || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return json({ ok: false, message: "ID pembayaran tidak valid." }, 400);

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: order, error: orderError } = await db.from("payment_link_orders")
    .select("id,status,gross_amount,payment_link_id,provider")
    .eq("id", paymentId).maybeSingle();
  if (orderError) return json({ ok: false, message: "Gagal membaca transaksi BEARN." }, 500);
  if (!order || order.provider !== "CASHI" || order.status !== "paid") {
    return json({ ok: false, message: "Pembayaran belum terverifikasi." }, 403);
  }

  const { data: link, error: linkError } = await db.from("payment_links")
    .select("id,title,description,destination_url,slug,is_active")
    .eq("id", order.payment_link_id).maybeSingle();
  if (linkError) return json({ ok: false, message: "Gagal membaca Payment Link." }, 500);
  if (!link || !link.is_active) return json({ ok: false, message: "Payment Link tidak ditemukan atau sudah tidak aktif." }, 404);

  const accessSecret = Deno.env.get("PAYMENT_LINK_ACCESS_SECRET") || serviceKey;
  const accessToken = await signAccessPayload({
    orderId: order.id,
    paymentLinkId: link.id,
    slug: link.slug,
    version: 1
  }, accessSecret);

  return json({
    ok: true, title: link.title, description: link.description || "",
    destination_url: link.destination_url || null, slug: link.slug,
    amount: Number(order.gross_amount), accessToken
  });
});
