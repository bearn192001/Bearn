import { flowSlug, flowToken, guardFlowStage } from '/js/flow-session.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '/js/config.js';

async function completeFlowStage(payload) {
  const baseUrl = String(SUPABASE_URL || '').replace(/\/+$/, '');
  if (!baseUrl || !SUPABASE_ANON_KEY) throw new Error('Konfigurasi koneksi Supabase belum tersedia.');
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
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok || result.ok === false) throw new Error(result.message || 'Gagal memverifikasi tahap melalui Supabase.');
  return result;
}

document.addEventListener('DOMContentLoaded', async () => {
  const slug = flowSlug();
  if (!await guardFlowStage(1, slug)) return;
  const token = flowToken(slug);
  const sitekeyNode = document.getElementById('tag1Turnstile');
  const turnstileMessage = document.getElementById('turnstileMessage');
  const downloadTop = document.getElementById('downloadTop');
  const downloadMiddle = document.getElementById('downloadMiddle');
  const verifyButton = document.getElementById('verifyStage');
  const stageMessage = document.getElementById('stageMessage');
  const finishCard = document.getElementById('finishCard');
  const saveButton = document.getElementById('saveStage');
  const doneButton = document.getElementById('doneStage');
  const finishMessage = document.getElementById('finishMessage');
  const nextButton = document.getElementById('nextTag2');

  const requiredControls = [downloadTop, downloadMiddle, verifyButton, finishCard, saveButton, doneButton, finishMessage, nextButton];
  if (requiredControls.some(node => !node)) {
    setTimeout(() => {
      if (turnstileMessage) {
        turnstileMessage.textContent = 'Komponen halaman Tag 1 belum lengkap. Muat ulang halaman atau hubungi admin.';
        turnstileMessage.classList.add('is-error');
      }
    }, 0);
    return;
  }

  let captchaToken = '';
  let verifiedStage = false;
  let busy = false;
  let saved = false;
  let downloadClicked = false;
  let floatingAdDismissed = false;
  try {
    floatingAdDismissed = sessionStorage.getItem('bearn_tag1_float_dismissed') === '1';
  } catch {}

  const setStatus = (node, message, error = false) => {
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('is-error', error);
    node.classList.toggle('is-loading', /Memverifikasi|Menyelesaikan|Menyimpan|Menyiapkan/.test(message));
  };
  const setCaptchaState = () => {
    downloadTop.disabled = !captchaToken || busy;
    downloadMiddle.disabled = !captchaToken || busy;
    verifyButton.disabled = !captchaToken || !downloadClicked || busy || verifiedStage;
    if (captchaToken) setStatus(turnstileMessage, 'Verifikasi keamanan berhasil. Anda dapat melanjutkan.');
  };

  if (!token) {
    setStatus(turnstileMessage, 'Sesi tidak ditemukan. Kembali ke halaman Go untuk memulai lagi.', true);
    downloadTop.disabled = downloadMiddle.disabled = verifyButton.disabled = true;
    return;
  }

  // Turnstile sitekey is deliberately stored in tag-1.html (data-sitekey), not in this JS file.
  const sitekey = sitekeyNode?.dataset.sitekey?.trim();
  if (!sitekey) {
    setStatus(turnstileMessage, 'Site Key Cloudflare Turnstile belum tersedia.', true);
    return;
  }
  const renderTurnstile = () => {
    if (!window.turnstile || !sitekeyNode || sitekeyNode.dataset.rendered === '1') return;
    sitekeyNode.dataset.rendered = '1';
    window.turnstile.render(sitekeyNode, {
      sitekey,
      theme: 'light',
      size: 'normal',
      callback: value => { captchaToken = typeof value === 'string' ? value : ''; setCaptchaState(); },
      'expired-callback': () => { captchaToken = ''; setStatus(turnstileMessage, 'Verifikasi kedaluwarsa. Silakan verifikasi kembali.', true); setCaptchaState(); },
      'error-callback': code => { captchaToken = ''; setStatus(turnstileMessage, 'Verifikasi keamanan belum berhasil. Periksa koneksi lalu coba lagi.', true); setCaptchaState(); }
    });
    setStatus(turnstileMessage, 'Verifikasi bahwa Anda benar-benar bukan robot.');
  };
  if (window.turnstile) renderTurnstile();
  else {
    const poll = window.setInterval(() => {
      if (window.turnstile) { window.clearInterval(poll); renderTurnstile(); }
    }, 120);
    window.setTimeout(() => {
      window.clearInterval(poll);
      if (!window.turnstile) setStatus(turnstileMessage, 'Widget Turnstile belum termuat. Periksa koneksi atau pemblokir skrip.', true);
    }, 18000);
  }

  // Closeable Adsterra placements shown around the Cloudflare verification step.
  const adModal = document.getElementById('tag1AdModal');
  const adFloat = document.getElementById('tag1AdFloat');
  const loadedAdUnits = new Set();
  function loadAdsterraUnit(targetId, key, height, width) {
    if (loadedAdUnits.has(targetId)) return;
    const target = document.getElementById(targetId);
    if (!target) return;
    loadedAdUnits.add(targetId);
    const config = document.createElement('script');
    config.textContent = `window.atOptions = { key: '${key}', format: 'iframe', height: ${height}, width: ${width}, params: {} };`;
    target.appendChild(config);
    const adScript = document.createElement('script');
    adScript.async = true;
    adScript.dataset.cfasync = 'false';
    adScript.src = `https://biomanos.org/22/${key}`;
    target.appendChild(adScript);
  }
  function showVerificationAd() {
    if (adModal && adModal.hidden) {
      adModal.hidden = false;
      loadAdsterraUnit('tag1Ad300', 'bb5a0e4b12dd6ac1ebaae56168ab03c1', 250, 300);
      window.setTimeout(() => { if (adModal) adModal.hidden = true; }, 4000);
    }
  }
  function showRisingAd() {
    if (!floatingAdDismissed && adFloat && adFloat.hidden) {
      adFloat.hidden = false;
      loadAdsterraUnit('tag1Ad160', '5eda2e1c566d209ff282379442ed7c81', 300, 160);
    }
  }
  document.querySelectorAll('[data-close-ad]').forEach(button => {
    button.addEventListener('click', () => {
      const kind = button.dataset.closeAd;
      if (kind === 'modal' && adModal) {
        adModal.hidden = true;
      }
      if (kind === 'float' && adFloat) {
        adFloat.hidden = true;
        floatingAdDismissed = true;
        try { sessionStorage.setItem('bearn_tag1_float_dismissed', '1'); } catch {}
      }
    });
  });
  // Banner tengah muncul kembali setiap 5 detik; banner samping hanya sekali per sesi.
  const showCenterAd = () => {
    if (adModal && adModal.hidden) showVerificationAd();
  };
  window.setTimeout(() => { showCenterAd(); showRisingAd(); }, 5000);
  window.setInterval(showCenterAd, 5000);

  // Unit iklan biomanos yang diminta: mulai pada detik ke-10, tampil 5 detik, lalu hilang.
  const timedAd = document.getElementById('tag1TimedAd');
  window.setTimeout(() => {
    if (!timedAd) return;
    timedAd.hidden = false;
    const timedScript = document.createElement('script');
    timedScript.async = true;
    timedScript.fetchPriority = 'high';
    timedScript.dataset.cfasync = 'false';
    timedScript.src = 'https://biomanos.org/21/7d20e51ee8e5891803537209418b16b9';
    document.body.appendChild(timedScript);
    window.setTimeout(() => { timedAd.hidden = true; }, 5000);
  }, 10000);

  // Supplemental partner scripts are loaded after an intentional stage action.
  const adScripts = [
    'https://benchform.org/1/5f7494459b4095590d66b48b91714d73',
    'https://biomanos.org/14/215922269410a6b0777eddc27121c71a'
  ];
  const firedActions = new Set();
  function triggerButtonAds(actionName) {
    if (firedActions.has(actionName)) return;
    firedActions.add(actionName);
    for (const src of adScripts) {
      const script = document.createElement('script');
      script.async = true;
      script.dataset.cfasync = 'false';
      script.src = src;
      document.body.appendChild(script);
    }
  }

  function scrollToMiddle() {
    document.getElementById('middleAction')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function handleDownload(actionName) {
    if (!captchaToken || busy) return;
    downloadClicked = true;
    setCaptchaState();
    triggerButtonAds(actionName);
    setStatus(stageMessage, 'Download dipilih. Tombol Verify sekarang terbuka.');
    window.setTimeout(scrollToMiddle, 250);
  }

  async function visibleCountdown(node, label, seconds) {
    for (let remaining = seconds; remaining > 0; remaining--) {
      setStatus(node, `${label} ${remaining} detik…`);
      await new Promise(resolve => window.setTimeout(resolve, 1000));
    }
  }
  downloadTop.addEventListener('click', () => handleDownload('download-top'));
  downloadMiddle.addEventListener('click', () => handleDownload('download-middle'));

  verifyButton.addEventListener('click', async () => {
    if (!captchaToken || busy || verifiedStage) return;
    busy = true;
    verifyButton.disabled = true;
    downloadTop.disabled = downloadMiddle.disabled = true;
    await visibleCountdown(stageMessage, 'Memverifikasi tahap 1…', 5);
    verifiedStage = true;
    busy = false;
    finishCard.hidden = false;
    doneButton.disabled = true;
    setStatus(stageMessage, 'Verifikasi tahap selesai. Simpan progres untuk mengaktifkan Done.');
    setStatus(finishMessage, 'Tahap 1 berhasil diperiksa. Tekan Save untuk melanjutkan.');
    finishCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  saveButton.addEventListener('click', async () => {
    if (!verifiedStage || busy || saved) return;
    busy = true;
    saveButton.disabled = true;
    await visibleCountdown(finishMessage, 'Menyimpan progres…', 3);
    saved = true;
    try { sessionStorage.setItem(`bearn_tag1_saved_${slug}`, '1'); } catch {}
    doneButton.disabled = false;
    setStatus(finishMessage, 'Progres berhasil disimpan. Tekan Done untuk menyelesaikan tahap.');
    busy = false;
  });

  doneButton.addEventListener('click', async () => {
    if (!saved || busy) return;
    busy = true;
    doneButton.disabled = true;
    triggerButtonAds('done');
    await visibleCountdown(finishMessage, 'Menyelesaikan tahap 1…', 3);
    try {
      await completeFlowStage({ token, stage: 1, turnstileToken: captchaToken });
      const nextUrl = `/tag-2.html?slug=${encodeURIComponent(slug)}`;
      nextButton.href = nextUrl;
      nextButton.hidden = false;
      setStatus(finishMessage, 'Tahap 1 selesai. Anda sekarang dapat melanjutkan ke Tag 2.');
      nextButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
      setStatus(finishMessage, error.message || 'Gagal menyimpan tahap 1. Silakan coba lagi.', true);
      doneButton.disabled = false;
    } finally {
      busy = false;
    }
  });
});
