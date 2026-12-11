// Supabase Edge Function: auto-link-payment-access
// Returns AutoLink content only after the matching Cashi order is marked paid.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store, private" }
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ ok: false, message: "Konfigurasi Supabase belum lengkap." }, 503);
  }

  let body;
  try { body = await req.json(); }
  catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }

  const paymentId = String(body?.paymentId || body?.id || "").trim();
  const slug = String(body?.slug || "").trim();
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(paymentId) || !/^[A-Za-z0-9_-]{3,80}$/.test(slug)) {
    return json({ ok: false, message: "ID pembayaran atau slug AutoLink tidak valid." }, 400);
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: order, error: orderError } = await db.from("auto_link_orders")
    .select("id,status,gross_amount,auto_link_id,provider")
    .eq("id", paymentId)
    .maybeSingle();
  if (orderError) return json({ ok: false, message: "Gagal membaca transaksi BEARN." }, 500);
  if (!order || order.provider !== "CASHI" || order.status !== "paid" || !Number.isSafeInteger(Number(order.gross_amount)) || Number(order.gross_amount) < 2000) {
    return json({ ok: false, message: "Pembayaran belum terverifikasi." }, 403);
  }

  const { data: link, error: linkError } = await db.from("auto_links")
    .select("title,slug,destination_url,content_text,is_published,access_mode")
    .eq("id", order.auto_link_id)
    .eq("slug", slug)
    .maybeSingle();
  if (linkError) return json({ ok: false, message: "Gagal membaca data AutoLink." }, 500);
  if (!link || !link.is_published || !["paid_direct", "choice"].includes(link.access_mode)) {
    return json({ ok: false, message: "AutoLink tidak aktif atau tidak cocok dengan transaksi." }, 404);
  }

  return json({
    ok: true,
    title: link.title,
    slug: link.slug,
    content_text: link.content_text || "",
    destination_url: link.destination_url || null,
  });
});
