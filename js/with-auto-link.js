import { flowSlug, flowToken } from '/js/flow-session.js';
import { init } from '/js/core.js';

function appendLinkedText(container, text) {
  const urlPattern = /https?:\/\/[^\s<>"']+|www\.[^\s<>"']+/gi;
  let cursor = 0, match;
  while ((match = urlPattern.exec(text)) !== null) {
    if (match.index > cursor) container.append(document.createTextNode(text.slice(cursor, match.index)));
    let raw = match[0], suffix = '';
    while (/[),.;!?]$/.test(raw)) { suffix = raw.slice(-1) + suffix; raw = raw.slice(0, -1); }
    try {
      const href = raw.startsWith('www.') ? `https://${raw}` : raw;
      const url = new URL(href);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        const a = document.createElement('a');
        a.href = url.href; a.textContent = raw; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
        container.append(a, document.createTextNode(suffix));
      } else container.append(document.createTextNode(match[0]));
    } catch { container.append(document.createTextNode(match[0])); }
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) container.append(document.createTextNode(text.slice(cursor)));
}

async function readApiJson(response) {
  const text = await response.text();
  if (!text) throw new Error(`Server mengirim respons kosong (HTTP ${response.status}).`);
  try { return JSON.parse(text); }
  catch { throw new Error(`Respons server tidak valid (HTTP ${response.status}).`); }
}

async function showPaidAutoLink(client, paymentId, slug, paidAmount, message, content, button) {
  if (!client) throw new Error('Koneksi Supabase belum siap. Silakan muat ulang halaman.');
  const { data: result, error } = await client.functions.invoke('auto-link-payment-access', {
    body: { paymentId, slug }
  });
  if (error) {
    let detail = error.message || 'Gagal memverifikasi akses pembayaran.';
    try { const payload = await error.context?.json?.(); if (payload?.message) detail = payload.message; } catch {}
    throw new Error(detail);
  }
  if (!result?.ok) throw new Error(result?.message || 'Pembayaran belum terverifikasi.');
  if (result.slug !== slug) throw new Error('Auto Link tidak cocok dengan transaksi pembayaran.');
  document.title = `${result.title || 'Auto Link'} — BEARN`;
  message.textContent = `Pembayaran ${new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(paidAmount || 3500))} terverifikasi. Akses Auto Link berhasil dibuka:`;
  appendLinkedText(content, String(result.content_text || ''));
  content.hidden = false;
  if (result.destination_url) {
    button.href = result.destination_url; button.target = '_blank'; button.rel = 'noopener noreferrer'; button.hidden = false;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  await init();
  const client = window.BEARN?.client;
  const params = new URLSearchParams(location.search);
  const paidPaymentId = params.get('paid');
  const slug = params.get('slug') || flowSlug();
  const token = flowToken(slug);
  const message = document.getElementById('accessMessage');
  const content = document.getElementById('autoLinkContent');
  const button = document.getElementById('openDestination');
  try {
    if (paidPaymentId) {
      await showPaidAutoLink(client, paidPaymentId, slug, Number(params.get('amount')) || 3500, message, content, button);
      return;
    }
    if (!token) { message.textContent = 'Sesi akses tidak ditemukan. Silakan mulai kembali dari halaman Go.'; return; }
    const response = await fetch('/api/auto-content', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }), cache: 'no-store' });
    const result = await readApiJson(response);
    if (!response.ok || !result.ok) throw new Error(result.message || 'Verifikasi akses gagal.');
    message.textContent = 'Akses berhasil. Berikut teks dan tautan yang disediakan:';
    appendLinkedText(content, String(result.content_text || ''));
    content.hidden = false;
    if (result.destination_url) {
      button.href = result.destination_url; button.target = '_blank'; button.rel = 'noopener noreferrer'; button.hidden = false;
    }
  } catch (error) { message.textContent = error.message || 'Verifikasi akses gagal.'; }
});
