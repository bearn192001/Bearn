import { init } from '/js/core.js';
import { param } from '/js/flow-common.js';

const $ = (id) => document.getElementById(id);
let paymentId = '';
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
  // Render plain text only, converting HTTP(S) and www. addresses into safe links.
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
    if (!paymentId) throw new Error('ID transaksi tidak ditemukan.');

    // init() requires the Supabase browser SDK, loaded before this module in the HTML.
    await init();
    const client = window.BEARN?.client;
    if (!client) throw new Error('Koneksi Supabase belum tersedia. Pastikan SDK dan konfigurasi Supabase termuat.');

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

    $('verificationState').hidden = true;
    $('verificationError').hidden = true;
    $('purchasedContent').hidden = false;
    $('contentTitle').textContent = data.title || 'Payment Link';
    appendLinkedText($('contentDescription'), data.description || 'Konten untuk Payment Link ini belum ditambahkan.');
    if (data.destination_url) {
      const destination = $('destinationLink');
      destination.href = data.destination_url;
      destination.hidden = false;
    }
    $('statusMark').textContent = '✓';
    $('statusEyebrow').textContent = 'PAYMENT CONFIRMED';
    $('dashboardLink').hidden = false;
  } catch (error) {
    setError(error?.message || 'Verifikasi pembayaran belum berhasil.');
  } finally {
    verifying = false;
    $('retryVerification').disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  paymentId = param('paid');
  $('retryVerification')?.addEventListener('click', verifyAndShow);
  verifyAndShow();
});
