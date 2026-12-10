// Supabase Edge Function: payment-link-content-access
// Re-opens content only for a verified paid buyer (guest token or buyer account).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store, private" }
});
function decodeBase64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function verifyAccessToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, encoded, suppliedSignature] = parts;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encoded)));
  let expectedBinary = "";
  for (const byte of expected) expectedBinary += String.fromCharCode(byte);
  const expectedSignature = btoa(expectedBinary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  if (!safeEqual(expectedSignature, suppliedSignature)) return null;
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64url(encoded)));
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !serviceKey) return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);

  let body;
  try { body = await req.json(); } catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }
  const slug = String(body?.slug || "").trim();
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug)) return json({ ok: false, message: "Payment Link tidak valid." }, 400);

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: link, error: linkError } = await db.from("payment_links")
    .select("id,title,description,destination_url,slug,is_active")
    .eq("slug", slug).eq("is_active", true).maybeSingle();
  if (linkError) return json({ ok: false, message: "Gagal membaca Payment Link." }, 500);
  if (!link) return json({ ok: false, message: "Payment Link tidak ditemukan atau sudah tidak aktif." }, 404);

  let authorized = false;
  const accessSecret = Deno.env.get("PAYMENT_LINK_ACCESS_SECRET") || serviceKey;
  const payload = await verifyAccessToken(body?.accessToken, accessSecret);
  if (payload?.version === 1 && payload.slug === slug && payload.paymentLinkId === link.id && payload.orderId) {
    const { data: order, error: orderError } = await db.from("payment_link_orders")
      .select("id,status,payment_link_id")
      .eq("id", payload.orderId).eq("payment_link_id", link.id).eq("status", "paid").maybeSingle();
    if (orderError) return json({ ok: false, message: "Gagal memverifikasi riwayat pembayaran." }, 500);
    authorized = !!order;
  }

  // A logged-in buyer can restore access on another device without relying on localStorage.
  if (!authorized) {
    const bearer = String(req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
    if (bearer) {
      try {
        const { data: authData } = await db.auth.getUser(bearer);
        const userId = authData?.user?.id;
        if (userId) {
          const { data: order, error: buyerError } = await db.from("payment_link_orders")
            .select("id").eq("payment_link_id", link.id).eq("buyer_user_id", userId)
            .eq("status", "paid").limit(1).maybeSingle();
          if (buyerError) return json({ ok: false, message: "Gagal memeriksa pembelian akun." }, 500);
          authorized = !!order;
        }
      } catch {
        // Invalid/expired login session falls back to the guest access token.
      }
    }
  }

  if (!authorized) return json({ ok: false, message: "Akses belum ditemukan. Silakan lakukan pembelian terlebih dahulu." }, 200);
  return json({
    ok: true,
    title: link.title,
    description: link.description || "",
    destination_url: link.destination_url || null,
    slug: link.slug
  });
});
