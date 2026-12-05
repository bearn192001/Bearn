import { flowSlug, flowToken, guardFlowStage } from '/js/flow-session.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '/js/config.js';

const sleep = ms => new Promise(resolve => window.setTimeout(resolve, ms));
const byId = id => document.getElementById(id);

async function completeStage3(payload) {
  const baseUrl = String(SUPABASE_URL || '').replace(/\/+$/, '');
  if (!baseUrl || !SUPABASE_ANON_KEY) throw new Error('Konfigurasi koneksi Supabase belum tersedia.');
  const response = await fetch(`${baseUrl}/functions/v1/flow-complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    cache: 'no-store',
    body: JSON.stringify(payload)
  });
  const text = await response.text();
  let result = {};
  try { result = text ? JSON.parse(text) : {}; } catch {}
  if (!response.ok || result?.ok === false) throw new Error(result?.message || `Gagal memverifikasi tahap (HTTP ${response.status}).`);
  return result;
}

function getArticleText() {
  const main = document.querySelector('.tag3-shell');
  return (main?.innerText || document.title).replace(/\n{3,}/g, '\n\n').trim();
}

function downloadText() {
  const blob = new Blob([getArticleText()], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'panduan-referral-dan-pendapatan-bearn.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.addEventListener('DOMContentLoaded', async () => {
  const slug = flowSlug();
  if (!await guardFlowStage(3, slug)) return;
  const token = flowToken(slug);
  const startButton = byId('startProcess');
  const verifyButton = byId('openVerification');
  const processMessage = byId('processMessage');
  const processMeter = byId('processMeter');
  const verificationCard = byId('verificationCard');
  const captchaNode = byId('tag3Turnstile');
  const captchaMessage = byId('turnstileMessage');
  const nextWrap = byId('nextWrap');
  const nextLink = byId('nextFinal');
  const saveMessage = byId('saveMessage');
  if (!token) {
    processMessage.textContent = 'Sesi tidak ditemukan. Kembali ke halaman Go untuk memulai lagi.';
    startButton.disabled = true;
    return;
  }

  let processing = false;
  let processReady = false;
  let captchaToken = '';
  let widgetId = null;
  let submitting = false;
  let completed = false;

  startButton.addEventListener('click', async () => {
    if (processing || processReady) return;
    processing = true;
    startButton.disabled = true;
    processMeter.style.width = '0%';
    for (let second = 1; second <= 5; second += 1) {
      processMessage.textContent = `Memproses verifikasi… ${second}/5 detik`;
      processMeter.style.width = `${second * 20}%`;
      await sleep(1000);
    }
    processing = false;
    processReady = true;
    startButton.hidden = true;
    verifyButton.hidden = false;
    processMessage.textContent = 'Proses selesai. Tekan Verifikasi untuk menuju pemeriksaan keamanan.';
  });

  const saveButton = byId('saveArticle');
  saveButton.addEventListener('click', () => {
    try {
      localStorage.setItem('bearn_tag3_saved_article', getArticleText());
      saveMessage.textContent = 'Panduan berhasil disimpan di browser ini.';
    } catch {
      saveMessage.textContent = 'Browser tidak mengizinkan penyimpanan lokal. Gunakan tombol Download.';
    }
  });
  byId('downloadArticle').addEventListener('click', () => {
    downloadText();
    saveMessage.textContent = 'File panduan sedang diunduh.';
  });

  const setCaptchaMessage = (message, error = false) => {
    captchaMessage.textContent = message;
    captchaMessage.classList.toggle('is-error', error);
    captchaMessage.classList.toggle('is-loading', /Memverifikasi|Menyimpan/.test(message));
  };

  const submitVerifiedStage = async value => {
    if (submitting || completed || !value) return;
    submitting = true;
    setCaptchaMessage('Memverifikasi dan menyimpan tahap 3 ke server…');
    try {
      await completeStage3({ token, stage: 3, turnstileToken: value });
      completed = true;
      nextLink.href = `/final.html?slug=${encodeURIComponent(slug)}`;
      nextWrap.hidden = false;
      setCaptchaMessage('Verifikasi berhasil. Task 3 telah disimpan.');
      nextWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      captchaToken = '';
      setCaptchaMessage(error?.message || 'Verifikasi gagal. Silakan coba kembali.', true);
      if (window.turnstile && widgetId !== null) window.turnstile.reset(widgetId);
    } finally {
      submitting = false;
    }
  };

  const renderCaptcha = () => {
    if (!window.turnstile || widgetId !== null || !captchaNode) return;
    try {
      widgetId = window.turnstile.render(captchaNode, {
        sitekey: captchaNode.dataset.sitekey,
        theme: 'light',
        size: 'normal',
        callback: value => {
          captchaToken = typeof value === 'string' ? value : '';
          if (captchaToken) submitVerifiedStage(captchaToken);
        },
        'expired-callback': () => {
          captchaToken = '';
          setCaptchaMessage('Verifikasi kedaluwarsa. Selesaikan Turnstile kembali.', true);
        },
        'error-callback': () => {
          captchaToken = '';
          setCaptchaMessage('Widget keamanan gagal dimuat. Periksa koneksi lalu coba kembali.', true);
        }
      });
      setCaptchaMessage('Selesaikan pemeriksaan Cloudflare Turnstile.');
    } catch {
      setCaptchaMessage('Widget Turnstile gagal dimuat. Muat ulang halaman dan coba kembali.', true);
    }
  };

  verifyButton.addEventListener('click', () => {
    if (!processReady) return;
    verifyButton.disabled = true;
    verifyButton.textContent = 'Membuka verifikasi…';
    verificationCard.hidden = false;
    verificationCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    let attempts = 0;
    const waitForWidget = () => {
      if (window.turnstile) { renderCaptcha(); return; }
      attempts += 1;
      if (attempts < 84) window.setTimeout(waitForWidget, 180);
      else setCaptchaMessage('Cloudflare Turnstile belum termuat. Periksa koneksi atau pemblokir skrip, lalu muat ulang halaman.', true);
    };
    waitForWidget();
  });
});
