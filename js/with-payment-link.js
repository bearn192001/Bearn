import { init } from '/js/core.js';
import { param } from '/js/flow-common.js';

const $ = (id) => document.getElementById(id);
const accessKey = (slug) => `bearn:payment-link-access:${slug}`;
let paymentId = '';
let returningSlug = '';
let verifying = false;

function setError(message) {
  $('verificationState').hidden = true;
  $('purchasedContent').hidden = true;
  $('verificationError').hidden = false;
  $('errorDescription').textContent = message || 'Silakan coba verifikasi kembali.';
  $('statusMark').textContent = '!';
  $('statusMark').classList.add('error-mark');
  $('dashboardLink').hidden = false;
}

function appendLinkedText(container, value) {
  container.replaceChildren();
  const text = String(value || '');
  const urlPattern = /https?:\/\/[^\s<>"']+|www\.[^\s<>"']+/gi;
  let cursor = 0;
  for (const match of text.matchAll(urlPattern)) {
    const rawUrl = match[0];
    const start = match.index ?? 0;
    if (start > cursor) container.append(document.createTextNode(text.slice(cursor, start)));
    let cleanUrl = rawUrl;
    let trailing = '';
    while (/[.,!?;:)]$/.test(cleanUrl)) {
      trailing = cleanUrl.slice(-1) + trailing;
      cleanUrl = cleanUrl.slice(0, -1);
    }
    if (cleanUrl) {
      const anchor = document.createElement('a');
      anchor.href = cleanUrl.startsWith('www.') ? `https://${cleanUrl}` : cleanUrl;
      anchor.textContent = cleanUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer nofollow';
      container.append(anchor);
    }
    if (trailing) container.append(document.createTextNode(trailing));
    cursor = start + rawUrl.length;
  }
  if (cursor < text.length) container.append(document.createTextNode(text.slice(cursor)));
}

function showPurchasedContent(data, returning = false) {
  $('verificationState').hidden = true;
  $('verificationError').hidden = true;
  $('purchasedContent').hidden = false;
  $('contentTitle').textContent = data.title || 'Payment Link';
  appendLinkedText($('contentDescription'), data.description || 'Konten untuk Payment Link ini belum ditambahkan.');
  const destination = $('contentDestination');
  if (destination) {
    const url = String(data.destination_url || '').trim();
    let safeUrl = '';
    try {
      const parsed = new URL(url);
      if (['http:', 'https:'].includes(parsed.protocol)) safeUrl = parsed.href;
    } catch {}
    destination.hidden = !safeUrl;
    if (safeUrl) destination.href = safeUrl;
  }
  $('statusMark').textContent = '✓';
  $('statusMark').classList.remove('error-mark');
  $('statusEyebrow').textContent = returning ? 'PURCHASE ACCESS RESTORED' : 'PAYMENT CONFIRMED';
  $('paidTitle').textContent = 'Akses berhasil dibuka';
  $('paidDescription').textContent = returning
    ? 'Pembelian sebelumnya ditemukan. Kamu dapat melihat konten ini kembali.'
    : 'Pembayaran berhasil diverifikasi. Konten Payment Link sudah siap dibuka.';
  $('dashboardLink').hidden = false;
}

async function verifyPaidOrder(client) {
  if (!paymentId) throw new Error('ID transaksi tidak ditemukan.');
  const { data, error } = await client.functions.invoke('payment-link-payment-access', {
    body: { paymentId }
  });
  if (error) {
    let detail = error.message || 'Pembayaran belum terverifikasi.';
    try {
      const payload = await error.context?.json?.();
      if (payload?.message) detail = payload.message;
    } catch {}
    throw new Error(detail);
  }
  if (!data?.ok) throw new Error(data?.message || 'Pembayaran belum terverifikasi.');
  if (data.accessToken && data.slug) {
    try { localStorage.setItem(accessKey(data.slug), data.accessToken); } catch {}
  }
  showPurchasedContent(data, false);
}

async function verifyReturningAccess(client) {
  if (!returningSlug) throw new Error('Slug Payment Link tidak ditemukan.');
  let accessToken = '';
  try { accessToken = localStorage.getItem(accessKey(returningSlug)) || ''; } catch {}
  const { data, error } = await client.functions.invoke('payment-link-content-access', {
    body: { slug: returningSlug, accessToken }
  });
  if (error) {
    let detail = error.message || 'Akses pembelian belum dapat dipulihkan.';
    try {
      const payload = await error.context?.json?.();
      if (payload?.message) detail = payload.message;
    } catch {}
    throw new Error(detail);
  }
  if (!data?.ok) {
    try { localStorage.removeItem(accessKey(returningSlug)); } catch {}
    throw new Error(data?.message || 'Akses pembelian tidak ditemukan.');
  }
  showPurchasedContent(data, true);
}

async function verifyAndShow() {
  if (verifying) return;
  verifying = true;
  $('retryVerification').disabled = true;
  $('verificationError').hidden = true;
  $('verificationState').hidden = false;
  $('purchasedContent').hidden = true;
  $('paidTitle').textContent = 'Memverifikasi pembayaran…';
  $('paidDescription').textContent = 'Mohon tunggu, BEARN sedang memeriksa transaksi.';
  $('statusMark').classList.remove('error-mark');

  try {
    await init();
    const client = window.BEARN?.client;
    if (!client) throw new Error('Koneksi Supabase belum tersedia. Pastikan SDK dan konfigurasi Supabase termuat.');
    if (paymentId) await verifyPaidOrder(client);
    else await verifyReturningAccess(client);
  } catch (error) {
    setError(error?.message || 'Verifikasi pembayaran belum berhasil.');
  } finally {
    verifying = false;
    $('retryVerification').disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  paymentId = param('paid');
  returningSlug = param('slug');
  $('retryVerification')?.addEventListener('click', verifyAndShow);
  verifyAndShow();
});
