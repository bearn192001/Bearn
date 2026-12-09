import { json, readJson, rpc, getAutoLink, verifyAccessToken, sameOrigin } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ ok: false, message: 'Origin tidak diizinkan.' }, 403);
  try {
    const body = await readJson(request);
    const slug = String(body?.slug || '').trim();
    const token = body?.token || '';
    const visitorKey = String(body?.visitor_key || '');
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug) || !/^[0-9a-f-]{36}$/i.test(visitorKey) || !(await verifyAccessToken(env, token, slug))) {
      return json({ ok: false, message: 'Sesi akses tidak valid.' }, 403);
    }
    const link = await getAutoLink(env, slug);
    if (!link || !link.is_published || link.moderation_status === 'blocked' || link.moderation_status === 'deleted' || link.access_mode !== 'instant') {
      return json({ ok: false, message: 'Auto Link tidak tersedia.' }, 404);
    }
    const result = await rpc(env, 'bearn_public_auto_link_view', { p_slug: slug, p_visitor_key: visitorKey });
    return json({ ok: true, view_count: Number(result?.view_count || 0), like_count: Number(result?.like_count || 0), liked: result?.liked === true });
  } catch (error) {
    return json({ ok: false, message: error.message || 'Gagal mencatat kunjungan.' }, 400);
  }
}
