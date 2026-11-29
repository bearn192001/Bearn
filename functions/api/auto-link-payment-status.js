import { json, readJson, sameOrigin } from '../_lib.js';

async function db(env, path, options = {}) {
  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Server BEARN belum dikonfigurasi (Supabase).');
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json', ...(options.headers || {}) },
    cache: 'no-store'
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(data?.message || data?.details || `Database gagal (${response.status}).`);
  return data;
}
function unwrap(payload) {
  let current = payload;
  for (let i = 0; i < 4; i++) {
    if (!current || typeof current !== 'object') break;
    if (current.data && typeof current.data === 'object') current = current.data;
    else if (current.result && typeof current.result === 'object') current = current.result;
    else if (current.transaction && typeof current.transaction === 'object') current = current.transaction;
    else break;
  }
  return current || {};
}
function pickAmount(...values) {
  return values.find(value => value !== undefined && value !== null && String(value).trim() !== '');
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ ok: false, message: 'Origin tidak diizinkan.' }, 403);
  try {
    const body = await readJson(request);
    const paymentId = String(body?.paymentId || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(paymentId)) return json({ ok: false, message: 'ID pembayaran tidak valid.' }, 400);
    const rows = await db(env, `auto_link_orders?select=id,gross_amount,status,provider,provider_reference,provider_merchant_reference,provider_payload&id=eq.${encodeURIComponent(paymentId)}&limit=1`);
    const order = Array.isArray(rows) ? rows[0] : null;
    if (!order || order.provider !== 'CASHI' || Number(order.gross_amount) !== 3500) return json({ ok: false, message: 'Transaksi tidak ditemukan atau tidak valid.' }, 404);
    if (order.status === 'paid') return json({ ok: true, status: 'paid', verifiedBy: 'database' });
    if (!env.CASHI_API_KEY) return json({ ok: false, message: 'API Key Cashi belum dipasang pada Cloudflare Pages Secrets.' }, 503);

    const refs = [...new Set([String(order.provider_reference || '').trim(), String(order.provider_merchant_reference || '').trim()].filter(Boolean))];
    if (!refs.length) return json({ ok: true, status: order.status, message: 'Referensi Cashi belum tersimpan.' });
    let tx = null, status = '', lastError = '';
    for (const ref of refs) {
      const response = await fetch(`https://cashi.id/api/check-status/${encodeURIComponent(ref)}`, {
        method: 'GET', headers: { 'x-api-key': env.CASHI_API_KEY, accept: 'application/json' },
        cache: 'no-store', signal: AbortSignal.timeout(15000)
      });
      const raw = await response.text();
      let payload;
      try { payload = raw ? JSON.parse(raw) : {}; } catch { lastError = 'Respons check-status Cashi bukan JSON yang valid.'; continue; }
      const success = payload?.success === true || payload?.data?.success === true || payload?.result?.success === true;
      if (!response.ok || !success) { lastError = payload?.message || payload?.error || `Cashi gagal memeriksa status (HTTP ${response.status}).`; continue; }
      const item = unwrap(payload);
      const returnedId = String(item.order_id ?? item.orderId ?? payload.order_id ?? payload.orderId ?? '').trim();
      if (returnedId && !refs.includes(returnedId)) { lastError = 'Order ID Cashi tidak cocok dengan transaksi BEARN.'; continue; }
      tx = item; status = String(item.status ?? payload.status ?? '').toUpperCase();
      if (status === 'SETTLED') break;
    }
    if (status !== 'SETTLED') {
      if (['FAILED', 'EXPIRED', 'CANCELLED', 'CANCELED'].includes(status)) {
        const localStatus = status === 'EXPIRED' ? 'expired' : 'failed';
        await db(env, `auto_link_orders?id=eq.${encodeURIComponent(order.id)}&status=eq.pending`, {
          method: 'PATCH', body: JSON.stringify({ status: localStatus })
        });
        return json({ ok: true, status: localStatus, gatewayStatus: status });
      }
      if (!status && lastError) return json({ ok: false, status: order.status, message: lastError }, 502);
      return json({ ok: true, status: order.status, gatewayStatus: status || null, message: 'Cashi belum mengonfirmasi pembayaran sebagai SETTLED.' });
    }

    const expected = Number(order.gross_amount);
    const rawPaid = pickAmount(tx?.amount, tx?.paid_amount, tx?.total_amount, order.provider_payload?.amount, order.provider_payload?.data?.amount);
    const paid = Number(rawPaid);
    const maxAllowed = expected + Math.ceil(expected * 0.03) + 100;
    if (!Number.isSafeInteger(paid) || paid < expected || paid > maxAllowed) {
      return json({ ok: false, status: order.status, message: 'Nominal transaksi Cashi tidak cocok dengan tagihan.', expectedAmount: expected, paidAmount: Number.isFinite(paid) ? paid : null }, 409);
    }
    await db(env, `auto_link_orders?id=eq.${encodeURIComponent(order.id)}&status=in.(pending,failed,expired)`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'paid', paid_at: new Date().toISOString() })
    });
    const confirmed = await db(env, `auto_link_orders?select=status&id=eq.${encodeURIComponent(order.id)}&limit=1`);
    return json({ ok: true, status: confirmed?.[0]?.status || 'paid', verifiedBy: 'cashi_check_status' });
  } catch (error) {
    return json({ ok: false, message: error.message || 'Gagal memeriksa status pembayaran.' }, 502);
  }
}
