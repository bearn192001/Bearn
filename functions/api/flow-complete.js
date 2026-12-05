import { json, readJson, rpc, sha256, validToken, sameOrigin } from '../_lib.js';

async function verifyTurnstile(secret, responseToken, request) {
  if (!secret) throw new Error('TURNSTILE_SECRET_KEY belum dipasang pada Cloudflare Pages environment.');
  if (typeof responseToken !== 'string' || responseToken.length < 10 || responseToken.length > 4096) return false;
  const form = new URLSearchParams({ secret, response: responseToken });
  const remoteIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (remoteIp) form.set('remoteip', remoteIp);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form,
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) return false;
  const result = await response.json().catch(() => null);
  return result?.success === true;
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ ok: false, message: 'Origin tidak diizinkan.' }, 403);
  try {
    const body = await readJson(request);
    const stage = Number(body?.stage);
    if (!validToken(body?.token) || ![1, 2, 3].includes(stage)) {
      return json({ ok: false, message: 'Sesi atau tahap tidak valid.' }, 400);
    }
    if (stage === 1 || stage === 3) {
      const verified = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, body?.turnstileToken, request);
      if (!verified) return json({ ok: false, message: 'Verifikasi Cloudflare Turnstile belum valid. Silakan verifikasi kembali.' }, 403);
    }
    const ok = await rpc(env, 'bearn_complete_auto_flow_stage', {
      p_token_hash: await sha256(body.token), p_stage: stage
    });
    if (ok !== true) return json({ ok: false, message: 'Tahap belum dapat diselesaikan. Pastikan urutannya benar dan sesi belum kedaluwarsa.' }, 409);
    return json({ ok: true, stage });
  } catch (error) {
    return json({ ok: false, message: error.message || 'Gagal menyimpan tahap.' }, 400);
  }
}
