import { json, readJson, sameOrigin } from '../_lib.js';

async function db(env, path) {
  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Server BEARN belum dikonfigurasi (Supabase).');
  const response = await fetch(`${base}/rest/v1/${path}`, {
    headers: { apikey: key, authorization: `Bearer ${key}`, accept: 'application/json' },
    cache: 'no-store'
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(data?.message || data?.details || `Database gagal (${response.status}).`);
  return data;
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ ok: false, message: 'Origin tidak diizinkan.' }, 403);
  try {
    const body = await readJson(request);
    const paymentId = String(body?.paymentId || '');
    if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return json({ ok: false, message: 'ID pembayaran tidak valid.' }, 400);
    const rows = await db(env, `auto_link_orders?select=id,gross_amount,status,provider&id=eq.${encodeURIComponent(paymentId)}&limit=1`);
    const order = Array.isArray(rows) ? rows[0] : null;
    if (!order || order.provider !== 'CASHI' || Number(order.gross_amount) !== 3500) {
      return json({ ok: false, message: 'Transaksi tidak ditemukan atau tidak valid.' }, 404);
    }
    return json({ ok: true, status: order.status });
  } catch (error) {
    return json({ ok: false, message: error.message || 'Gagal memeriksa status pembayaran.' }, 400);
  }
}
