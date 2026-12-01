import { init, client } from '/js/core.js';

const SITE_KEY = '0x4AAAAAAGamHV3PGCupdhbB';
const SAVED_ACCOUNTS_KEY = 'bearn_saved_accounts_v1';

const $ = id => document.getElementById(id);
const form = $('loginForm');
const identifierInput = $('loginIdentifier');
const passwordInput = $('loginPassword');
const submitButton = $('loginSubmit');
const noticeBox = $('loginNotice');
const turnstileBox = $('loginTurnstile');
const turnstileStatus = $('turnstileStatus');

let turnstileWidgetId = null;
let captchaToken = '';
let loginBusy = false;

function showNotice(message, kind = 'error') {
  if (!noticeBox) return;
  noticeBox.textContent = message;
  noticeBox.className = `auth-float-notice is-visible ${kind === 'success' ? 'is-success' : 'is-error'}`;
}
function clearNotice() {
  if (!noticeBox) return;
  noticeBox.textContent = '';
  noticeBox.className = 'auth-float-notice';
}
function setSubmitState() {
  if (!submitButton) return;
  submitButton.disabled = loginBusy || !captchaToken;
}
function setTurnstileStatus(message, isError = false) {
  if (!turnstileStatus) return;
  turnstileStatus.textContent = message;
  turnstileStatus.classList.toggle('is-error', isError);
  turnstileStatus.hidden = !message;
}
function readSavedAccounts() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SAVED_ACCOUNTS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => item && typeof item.username === 'string' && typeof item.email === 'string');
  } catch {
    return [];
  }
}
function renderSavedAccounts() {
  const list = $('savedAccounts');
  const empty = $('emptySavedAccounts');
  const count = $('savedAccountCount');
  if (!list) return;
  const accounts = readSavedAccounts().slice(0, 6);
  list.replaceChildren();
  if (count) count.textContent = accounts.length ? String(accounts.length) : '';
  if (empty) empty.hidden = accounts.length > 0;

  accounts.forEach(account => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'saved-account';
    const avatar = document.createElement('span');
    avatar.className = 'account-avatar';
    avatar.textContent = (account.initial || account.username.charAt(0) || 'U').slice(0, 1).toUpperCase();
    const copy = document.createElement('span');
    copy.className = 'saved-account-copy';
    const username = document.createElement('b');
    username.textContent = account.username;
    const email = document.createElement('small');
    email.textContent = account.email;
    copy.append(username, email);
    const arrow = document.createElement('span');
    arrow.className = 'account-arrow';
    arrow.textContent = '→';
    button.append(avatar, copy, arrow);
    button.addEventListener('click', () => {
      identifierInput.value = account.username;
      passwordInput.focus();
      clearNotice();
    });
    list.append(button);
  });
}
function resolveEmail(identifier) {
  const value = identifier.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return value.toLowerCase();
  const saved = readSavedAccounts().find(item => item.username.toLowerCase() === value.toLowerCase());
  return saved?.email?.trim().toLowerCase() || '';
}
function saveAccount(username, email) {
  try {
    const safeUsername = String(username || email.split('@')[0]).trim().toLowerCase();
    const safeEmail = String(email || '').trim().toLowerCase();
    if (!safeUsername || !safeEmail) return;
    const accounts = readSavedAccounts().filter(item =>
      item.username.toLowerCase() !== safeUsername && item.email.toLowerCase() !== safeEmail
    );
    accounts.unshift({ username: safeUsername, email: safeEmail, initial: safeUsername.charAt(0).toUpperCase() });
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(accounts.slice(0, 6)));
  } catch (error) {
    console.warn('[BEARN login] Tidak dapat menyimpan akun di perangkat:', error);
  }
}
function setBusy(busy) {
  loginBusy = busy;
  submitButton.classList.toggle('is-loading', busy);
  submitButton.innerHTML = busy
    ? '<span>Memproses…</span>'
    : '<span>Masuk</span><span aria-hidden="true">→</span>';
  setSubmitState();
}
function resetCaptcha() {
  captchaToken = '';
  setSubmitState();
  if (window.turnstile && turnstileWidgetId !== null) {
    try { window.turnstile.reset(turnstileWidgetId); }
    catch (error) { console.warn('[BEARN Turnstile] Reset gagal:', error); }
  }
}
function turnstileFailure(message) {
  captchaToken = '';
  setSubmitState();
  setTurnstileStatus(message, true);
  console.error('[BEARN Turnstile]', message);
}
function loadTurnstile() {
  if (turnstileWidgetId !== null) return;
  setTurnstileStatus('Memuat verifikasi keamanan…');

  const renderWidget = () => {
    if (!window.turnstile || turnstileWidgetId !== null) return;
    try {
      window.turnstile.ready(() => {
        if (!turnstileBox || !turnstileBox.isConnected || turnstileWidgetId !== null) return;
        try {
          turnstileWidgetId = window.turnstile.render(turnstileBox, {
            sitekey: SITE_KEY,
            theme: 'light',
            size: 'normal',
            appearance: 'always',
            callback(token) {
              captchaToken = typeof token === 'string' ? token : '';
              setTurnstileStatus(captchaToken ? '' : 'Selesaikan verifikasi keamanan.');
              setSubmitState();
            },
            'expired-callback'() {
              captchaToken = '';
              setTurnstileStatus('Verifikasi kedaluwarsa. Silakan verifikasi kembali.');
              setSubmitState();
            },
            'error-callback'(code) {
              turnstileFailure(`Turnstile gagal diverifikasi${code ? ` (${code})` : ''}. Muat ulang halaman atau periksa konfigurasi Cloudflare.`);
            },
            'timeout-callback'() {
              turnstileFailure('Verifikasi melewati batas waktu. Silakan coba kembali.');
            }
          });
          setTurnstileStatus('');
          if (turnstileWidgetId === undefined || turnstileWidgetId === null) {
            turnstileWidgetId = null;
            turnstileFailure('Cloudflare tidak berhasil membuat widget. Periksa Site Key dan hostname.');
          }
        } catch (error) {
          turnstileWidgetId = null;
          turnstileFailure('Widget Turnstile tidak dapat ditampilkan. Periksa Site Key dan hostname.');
          console.error('[BEARN Turnstile] Render error:', error);
        }
      });
    } catch (error) {
      turnstileFailure('API Cloudflare belum siap. Silakan muat ulang halaman.');
      console.error('[BEARN Turnstile] Ready error:', error);
    }
  };

  const existing = document.querySelector('script[data-bearn-turnstile]');
  if (window.turnstile) {
    renderWidget();
    return;
  }
  if (existing) {
    existing.addEventListener('load', renderWidget, { once: true });
    existing.addEventListener('error', () => turnstileFailure('Skrip Cloudflare gagal dimuat. Periksa koneksi atau pemblokir konten.'), { once: true });
    return;
  }
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.async = true;
  script.defer = true;
  script.dataset.bearnTurnstile = 'true';
  script.onload = renderWidget;
  script.onerror = () => turnstileFailure('Skrip Cloudflare gagal dimuat. Periksa koneksi atau pemblokir konten.');
  document.head.append(script);

  window.setTimeout(() => {
    if (!window.turnstile && turnstileWidgetId === null) {
      turnstileFailure('Cloudflare tidak merespons. Periksa koneksi, DNS, atau pemblokir iklan.');
    }
  }, 20000);
}

$('togglePassword')?.addEventListener('click', () => {
  const show = passwordInput.type === 'password';
  passwordInput.type = show ? 'text' : 'password';
  $('togglePassword').classList.toggle('is-shown', show);
  $('togglePassword').setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
});

form?.addEventListener('submit', async event => {
  event.preventDefault();
  if (loginBusy) return;
  const identifier = identifierInput.value.trim();
  const email = resolveEmail(identifier);
  const password = passwordInput.value;

  if (!identifier) { showNotice('Masukkan username atau Gmail terlebih dahulu.'); identifierInput.focus(); return; }
  if (!email) {
    showNotice('Username ini belum tersimpan di perangkat. Gunakan Gmail atau pilih akun yang tersimpan.');
    identifierInput.focus();
    return;
  }
  if (!password) { showNotice('Masukkan kata sandi terlebih dahulu.'); passwordInput.focus(); return; }
  if (!captchaToken) { showNotice('Selesaikan verifikasi Cloudflare terlebih dahulu.'); return; }
  if (!client) { showNotice('Koneksi autentikasi belum siap. Muat ulang halaman dan coba lagi.'); return; }

  clearNotice();
  setBusy(true);
  const tokenUsed = captchaToken;
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken: tokenUsed }
    });
    if (error) throw error;
    if (!data?.user || !data?.session) throw new Error('Sesi login tidak berhasil dibuat. Silakan coba lagi.');

    let username = data.user.user_metadata?.username || data.user.email?.split('@')[0] || 'member';
    try {
      const { data: profile } = await client.from('profiles').select('username').eq('user_id', data.user.id).maybeSingle();
      username = profile?.username || username;
    } catch (error) {
      console.warn('[BEARN login] Profil username tidak dapat dibaca:', error);
    }
    saveAccount(username, data.user.email || email);

    // The login token is single-use. Clear it before leaving the page.
    captchaToken = '';
    setBusy(false);
    window.location.replace('/dashboard.html');
  } catch (error) {
    console.error('[BEARN login]', error);
    const message = String(error?.message || '');
    if (/invalid login credentials/i.test(message)) {
      showNotice('Username/Gmail atau kata sandi salah. Periksa kembali.');
    } else if (/captcha|turnstile/i.test(message)) {
      showNotice('Verifikasi Cloudflare ditolak. Muat ulang verifikasi lalu coba lagi.');
    } else if (/email not confirmed/i.test(message)) {
      showNotice('Email belum dikonfirmasi. Periksa kotak masuk email kamu.');
    } else {
      showNotice(message || 'Login gagal. Silakan coba lagi.');
    }
    setBusy(false);
    resetCaptcha();
  }
});

renderSavedAccounts();
loadTurnstile();

// Component loading and session initialization are independent of the login form.
init().catch(error => console.warn('[BEARN] Komponen halaman gagal dimuat:', error));
