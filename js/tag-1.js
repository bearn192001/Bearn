import { flowSlug, flowToken, guardFlowStage } from '/js/flow-session.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '/js/config.js';

async function completeFlowStage(payload) {
  const baseUrl = String(SUPABASE_URL || '').replace(/\/+$/, '');
  if (!baseUrl || !SUPABASE_ANON_KEY) {
    throw new Error('Konfigurasi koneksi Supabase belum tersedia.');
  }

  const response = await fetch(`${baseUrl}/functions/v1/flow-complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
    },
    cache: 'no-store',
    body: JSON.stringify(payload)
  });

  const responseText = await response.text();
  let result = {};
  if (responseText.trim()) {
    try {
      result = JSON.parse(responseText);
    } catch {
      if (response.ok) {
        throw new Error('Respons server tidak valid. Silakan coba lagi.');
      }
    }
  }

  if (!response.ok || result?.ok === false) {
    throw new Error(result?.message || `Gagal memverifikasi tahap (HTTP ${response.status}).`);
  }
  return result;
}

const sleep = milliseconds => new Promise(resolve => window.setTimeout(resolve, milliseconds));

document.addEventListener('DOMContentLoaded', async () => {
  const slug = flowSlug();
  if (!await guardFlowStage(1, slug)) return;

  const token = flowToken(slug);
  const byId = id => document.getElementById(id);
  const sitekeyNode = byId('tag1Turnstile');
  const turnstileMessage = byId('turnstileMessage');
  const downloadTop = byId('downloadTop');
  const downloadMiddle = byId('downloadMiddle');
  const verifyButton = byId('verifyStage');
  const stageMessage = byId('stageMessage');
  const finishCard = byId('finishCard');
  const saveButton = byId('saveStage');
  const doneButton = byId('doneStage');
  const finishMessage = byId('finishMessage');
  const nextButton = byId('nextTag2');
  const adModal = byId('tag1AdModal');
  const adFloat = byId('tag1AdFloat');
  const timedAd = byId('tag1TimedAd');

  const required = [sitekeyNode, turnstileMessage, downloadTop, downloadMiddle,
    verifyButton, stageMessage, finishCard, saveButton, doneButton,
    finishMessage, nextButton];
  if (required.some(element => !element)) {
    if (turnstileMessage) {
      turnstileMessage.textContent = 'Komponen halaman Tag 1 belum lengkap. Muat ulang halaman atau hubungi admin.';
      turnstileMessage.classList.add('is-error');
    }
    return;
  }

  if (!token) {
    turnstileMessage.textContent = 'Sesi tidak ditemukan. Kembali ke halaman Go untuk memulai lagi.';
    turnstileMessage.classList.add('is-error');
    downloadTop.disabled = downloadMiddle.disabled = verifyButton.disabled = true;
    return;
  }

  const sitekey = sitekeyNode.dataset.sitekey?.trim();
  if (!sitekey) {
    turnstileMessage.textContent = 'Site Key Cloudflare Turnstile belum tersedia.';
    turnstileMessage.classList.add('is-error');
    return;
  }

  let captchaToken = '';
  let turnstileWidgetId = null;
  let verifiedStage = false;
  let saved = false;
  let busy = false;
  let completed = false;
  let downloadClicked = false;
  let floatingAdDismissed = false;
  try {
    floatingAdDismissed = sessionStorage.getItem('bearn_tag1_float_dismissed') === '1';
  } catch {}

  const setStatus = (node, message, isError = false) => {
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('is-error', isError);
    node.classList.toggle('is-loading', /Memverifikasi|Menyelesaikan|Menyimpan/.test(message));
  };

  const updateControls = () => {
    const hasCaptcha = Boolean(captchaToken);
    downloadTop.disabled = !hasCaptcha || busy || verifiedStage;
    downloadMiddle.disabled = !hasCaptcha || busy || verifiedStage;
    verifyButton.disabled = !hasCaptcha || !downloadClicked || busy || verifiedStage;
    saveButton.disabled = !verifiedStage || busy || saved;
    doneButton.disabled = !saved || !hasCaptcha || busy || completed;
  };

  const countdown = async (node, label, seconds) => {
    for (let remaining = seconds; remaining > 0; remaining -= 1) {
      setStatus(node, `${label} ${remaining} detik…`);
      await sleep(1000);
    }
  };

  const renderTurnstile = () => {
    if (!window.turnstile || turnstileWidgetId !== null) return;
    try {
      turnstileWidgetId = window.turnstile.render(sitekeyNode, {
        sitekey,
        theme: 'light',
        size: 'normal',
        callback: value => {
          captchaToken = typeof value === 'string' ? value : '';
          setStatus(turnstileMessage, 'Verifikasi keamanan berhasil. Anda dapat melanjutkan.');
          updateControls();
        },
        'expired-callback': () => {
          captchaToken = '';
          setStatus(turnstileMessage, 'Verifikasi kedaluwarsa. Selesaikan verifikasi kembali untuk melanjutkan.', true);
          updateControls();
        },
        'error-callback': () => {
          captchaToken = '';
          setStatus(turnstileMessage, 'Verifikasi keamanan belum berhasil. Periksa koneksi lalu coba lagi.', true);
          updateControls();
        }
      });
      setStatus(turnstileMessage, 'Verifikasi bahwa Anda benar-benar bukan robot.');
    } catch (error) {
      setStatus(turnstileMessage, 'Widget Turnstile gagal dimuat. Muat ulang halaman dan coba kembali.', true);
    }
  };

  if (window.turnstile) {
    renderTurnstile();
  } else {
    const pollId = window.setInterval(() => {
      if (window.turnstile) {
        window.clearInterval(pollId);
        renderTurnstile();
      }
    }, 150);
    window.setTimeout(() => {
      window.clearInterval(pollId);
      if (!window.turnstile) {
        setStatus(turnstileMessage, 'Widget Turnstile belum termuat. Periksa koneksi atau pemblokir skrip.', true);
      }
    }, 18000);
  }

  // Semua script iklan berada langsung di HTML. JavaScript hanya mengatur tampil/sembunyi.
  document.querySelectorAll('[data-close-ad]').forEach(button => {
    button.addEventListener('click', () => {
      const kind = button.dataset.closeAd;
      if (kind === 'modal' && adModal) adModal.hidden = true;
      if (kind === 'float' && adFloat) {
        adFloat.hidden = true;
        floatingAdDismissed = true;
        try { sessionStorage.setItem('bearn_tag1_float_dismissed', '1'); } catch {}
      }
    });
  });

  const showCenterAd = () => {
    if (!adModal || !adModal.hidden) return;
    adModal.hidden = false;
    window.setTimeout(() => {
      if (adModal) adModal.hidden = true;
    }, 4000);
  };
  window.setTimeout(() => {
    showCenterAd();
    if (adFloat && !floatingAdDismissed) adFloat.hidden = false;
  }, 5000);
  window.setInterval(showCenterAd, 5000);

  window.setTimeout(() => {
    if (!timedAd) return;
    timedAd.hidden = false;
    window.setTimeout(() => { timedAd.hidden = true; }, 5000);
  }, 10000);

  const scrollToMiddle = () => {
    byId('middleAction')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleDownload = () => {
    if (!captchaToken || busy || verifiedStage) return;
    downloadClicked = true;
    updateControls();
    setStatus(stageMessage, 'Download dipilih. Tombol Verify sekarang terbuka.');
    window.setTimeout(scrollToMiddle, 200);
  };

  downloadTop.addEventListener('click', handleDownload);
  downloadMiddle.addEventListener('click', handleDownload);

  verifyButton.addEventListener('click', async () => {
    if (!captchaToken || busy || verifiedStage) return;
    busy = true;
    updateControls();
    try {
      await countdown(stageMessage, 'Memverifikasi tahap 1…', 5);
      if (!captchaToken) throw new Error('Token verifikasi kedaluwarsa. Silakan verifikasi kembali.');
      verifiedStage = true;
      finishCard.hidden = false;
      setStatus(stageMessage, 'Verifikasi tahap selesai. Simpan progres untuk mengaktifkan Done.');
      setStatus(finishMessage, 'Tahap 1 berhasil diperiksa. Tekan Save Progress untuk melanjutkan.');
      finishCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      setStatus(stageMessage, error.message || 'Verifikasi gagal. Silakan coba lagi.', true);
    } finally {
      busy = false;
      updateControls();
    }
  });

  saveButton.addEventListener('click', async () => {
    if (!verifiedStage || busy || saved) return;
    busy = true;
    updateControls();
    try {
      await countdown(finishMessage, 'Menyimpan progres…', 3);
      saved = true;
      try { sessionStorage.setItem(`bearn_tag1_saved_${slug}`, '1'); } catch {}
      setStatus(finishMessage, 'Progres tersimpan di sesi ini. Tekan Done untuk mengirim penyelesaian ke server.');
    } finally {
      busy = false;
      updateControls();
    }
  });

  doneButton.addEventListener('click', async () => {
    if (!saved || !captchaToken || busy || completed) {
      if (saved && !captchaToken) {
        setStatus(finishMessage, 'Verifikasi keamanan kedaluwarsa. Selesaikan Turnstile kembali sebelum Done.', true);
      }
      return;
    }

    busy = true;
    updateControls();
    try {
      await countdown(finishMessage, 'Menyelesaikan tahap 1…', 3);
      if (!captchaToken) throw new Error('Token verifikasi kedaluwarsa. Selesaikan Turnstile kembali.');
      await completeFlowStage({ token, stage: 1, turnstileToken: captchaToken });
      completed = true;
      nextButton.href = `/tag-2.html?slug=${encodeURIComponent(slug)}`;
      nextButton.hidden = false;
      setStatus(finishMessage, 'Tahap 1 berhasil disimpan ke server. Anda sekarang dapat melanjutkan ke Tag 2.');
      nextButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      setStatus(finishMessage, error?.message || 'Gagal menyimpan tahap 1. Silakan coba lagi.', true);
    } finally {
      busy = false;
      updateControls();
    }
  });

  updateControls();
});
