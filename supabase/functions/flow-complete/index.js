// Supabase Edge Function: flow-complete
// Cloudflare Turnstile secret is read only from Supabase Secrets.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const validToken = value => typeof value === "string" && /^[A-Za-z0-9_-]{40,100}$/.test(value);

async function sha256(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyTurnstile(secret, responseToken, request) {
  if (!secret) throw new Error("TURNSTILE_SECRET_KEY belum dipasang pada Supabase Secrets.");
  if (typeof responseToken !== "string" || responseToken.length < 10 || responseToken.length > 4096) return false;

  const form = new URLSearchParams({ secret, response: responseToken });
  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const remoteIp = request.headers.get("cf-connecting-ip") || forwardedFor;
  if (remoteIp) form.set("remoteip", remoteIp);

  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) return false;
  const result = await response.json().catch(() => null);
  return result?.success === true;
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ ok: false, message: "Method tidak diizinkan." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ ok: false, message: "Konfigurasi Supabase server belum lengkap." }, 503);
  }
  if (!turnstileSecret) {
    return json({ ok: false, message: "TURNSTILE_SECRET_KEY belum dipasang pada Supabase Secrets." }, 503);
  }

  let body;
  try { body = await request.json(); }
  catch { return json({ ok: false, message: "Data permintaan tidak valid." }, 400); }

  const stage = Number(body?.stage);
  if (!validToken(body?.token) || ![1, 2, 3].includes(stage)) {
    return json({ ok: false, message: "Sesi atau tahap tidak valid." }, 400);
  }

  try {
    if (stage === 1 || stage === 3) {
      const verified = await verifyTurnstile(turnstileSecret, body?.turnstileToken, request);
      if (!verified) {
        return json({ ok: false, message: "Verifikasi Cloudflare Turnstile belum valid. Silakan verifikasi kembali." }, 403);
      }
    }

    const db = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data, error } = await db.rpc("bearn_complete_auto_flow_stage", {
      p_token_hash: await sha256(body.token),
      p_stage: stage
    });
    if (error) throw new Error(`Gagal menyimpan tahap ke Supabase: ${error.message}`);
    if (data !== true) {
      return json({ ok: false, message: "Tahap belum dapat diselesaikan. Pastikan urutannya benar dan sesi belum kedaluwarsa." }, 409);
    }
    return json({ ok: true, stage });
  } catch (error) {
    return json({ ok: false, message: error instanceof Error ? error.message : "Gagal menyimpan tahap." }, 500);
  }
});
