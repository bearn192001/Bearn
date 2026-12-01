import { init, client } from '/js/core.js';

const SITE_KEY = '0x4AAAAAAGamHV3PGCupdhbB';
const STORAGE_KEY = 'bearn_saved_accounts_v1';
const $ = id => document.getElementById(id);

const form = $('authForm');
const submitButton = $('registerSubmit');
const noticeBox = $('registerNotice');
const turnstileBox = $('registerTurnstile');
const turnstileStatus = $('registerTurnstileStatus');
const passwordInput = $('regPassword');
const confirmInput = $('regConfirm');

let captchaToken = '';
let widgetId = null;
let isSubmitting = false;

function showNotice(message, type = 'error') {
  if (!noticeBox) return;
  noticeBox.textContent = message;
  noticeBox.className = `auth-float-notice is-visible ${type === 'success' ? 'is-success' : 'is-error'}`;
}
function setStatus(message, isError = false) {
  if (!turnstileStatus) return;
  turnstileStatus.textContent = message;
  turnstileStatus.hidden = !message;
  turnstileStatus.classList.toggle('is-error', isError);
}
function updateSubmit() {
  if (submitButton) submitButton.disabled = isSubmitting || !captchaToken;
}
function setBusy(busy) {
  isSubmitting = busy;
  if (!submitButton) return;
  submitButton.classList.toggle('is-loading', busy);
  submitButton.innerHTML = busy
    ? 'Memproses…'
    : 'Daftar sekarang <span aria-hidden="true">→</span>';
  updateSubmit();
}
function readSavedAccounts() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(value) ? value.filter(item => item && item.username && item.email) : [];
  } catch {
    return [];
  }
}
function saveAccount(username, email) {
  try {
    const normalizedUsername = String(username || '').trim().toLowerCase();
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedUsername || !normalizedEmail) return;
    const accounts = readSavedAccounts().filter(item =>
      String(item.username).toLowerCase() !== normalizedUsername &&
      String(item.email).toLowerCase() !== normalizedEmail
    );
    accounts.unshift({
      username: normalizedUsername,
      email: normalizedEmail,
      initial: normalizedUsername.charAt(0).toUpperCase()
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(accounts.slice(0, 6)));
  } catch (error) {
    console.warn('[BEARN register] Akun tidak dapat disimpan pada perangkat:', error);
  }
}
function resetCaptcha() {
  captchaToken = '';
  updateSubmit();
  if (window.turnstile && widgetId !== null) {
    try { window.turnstile.reset(widgetId); }
    catch (error) { console.warn('[BEARN Turnstile] Reset gagal:', error); }
  }
}
function turnstileError(message) {
  captchaToken = '';
  updateSubmit();
  setStatus(message, true);
  console.error('[BEARN Turnstile register]', message);
}
function loadTurnstile() {
  if (!turnstileBox) return;
  const script = document.getElementById('bearn-turnstile-script');
  if (!script) {
    turnstileError('Script Cloudflare tidak ditemukan pada halaman daftar.');
    return;
  }

  let attempts = 0;
  let finished = false;
  let timer = null;

  const fail = message => {
    if (finished) return;
    finished = true;
    if (timer) window.clearInterval(timer);
    turnstileError(message);
  };

  const render = () => {
    if (finished || widgetId !== null || !turnstileBox.isConnected) return;
    const api = window.turnstile;

    // Use explicit rendering once render() is available. No dependency on
    // ready() callbacks, which previously left the widget stuck loading.
    if (typeof api?.render !== 'function') return;

    try {
      turnstileBox.replaceChildren();
      const id = api.render(turnstileBox, {
        sitekey: SITE_KEY,
        theme: 'light',
        size: 'normal',
        appearance: 'always',
        callback(token) {
          captchaToken = typeof token === 'string' ? token : '';
          setStatus(captchaToken ? '' : 'Selesaikan verifikasi keamanan.');
          updateSubmit();
        },
        'expired-callback'() {
          captchaToken = '';
          setStatus('Verifikasi kedaluwarsa. Silakan verifikasi kembali.');
          updateSubmit();
        },
        'error-callback'(code) {
          turnstileError(`Cloudflare gagal memverifikasi${code ? ` (${code})` : ''}. Periksa Site Key dan hostname.`);
        },
        'timeout-callback'() {
          turnstileError('Verifikasi melewati batas waktu. Silakan coba kembali.');
        }
      });
      if (id === undefined || id === null) {
        fail('Cloudflare tidak berhasil membuat widget. Periksa Site Key dan hostname.');
        return;
      }
      widgetId = id;
      finished = true;
      if (timer) window.clearInterval(timer);
      setStatus('');
    } catch (error) {
      console.error('[BEARN Turnstile register] Render error:', error);
      fail('Widget Cloudflare gagal ditampilkan. Periksa Site Key dan hostname.');
    }
  };

  script.addEventListener('error', () => {
    fail('Skrip Cloudflare gagal diunduh. Periksa koneksi atau pemblokir konten.');
  }, { once: true });

  render();
  timer = window.setInterval(() => {
    if (finished) {
      window.clearInterval(timer);
      return;
    }
    attempts += 1;
    render();
    if (attempts >= 200 && !finished) {
      fail('API Turnstile tidak tersedia. Periksa pemuatan script Cloudflare dan hostname.');
    }
  }, 100);
}
function initPasswordControls() {
  document.querySelectorAll('[data-toggle]').forEach(button => {
    button.addEventListener('click', () => {
      const input = $(button.dataset.toggle);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.classList.toggle('is-shown', show);
      button.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
    });
  });
}
function initPasswordStrength() {
  const strengthBar = $('strengthBar');
  const strengthLabel = $('strengthLabel');
  const confirmHint = $('confirmHint');

  const scorePassword = value => {
    let score = 0;
    if (value.length >= 8) score++;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
    if (/\d/.test(value)) score++;
    if (/[^A-Za-z0-9]/.test(value)) score++;
    if (value.length >= 12) score++;
    return value ? (score <= 2 ? 1 : score <= 3 ? 2 : 3) : 0;
  };

  passwordInput?.addEventListener('input', () => {
    const score = scorePassword(passwordInput.value);
    if (strengthBar) strengthBar.className = `strength-level level-${score}`;
    if (strengthLabel) {
      strengthLabel.textContent = ['Belum diisi', 'Lemah', 'Sedang', 'Solid'][score];
      strengthLabel.className = `strength-text strength-${score}`;
    }
    if (confirmInput?.value) updateConfirm();
  });

  function updateConfirm() {
    if (!confirmInput || !confirmHint) return;
    if (!confirmInput.value) {
      confirmHint.textContent = '';
      confirmHint.className = 'field-hint';
      return;
    }
    const match = confirmInput.value === passwordInput.value;
    confirmHint.textContent = match ? 'Kata sandi cocok.' : 'Kata sandi belum cocok.';
    confirmHint.className = `field-hint ${match ? 'match' : 'mismatch'}`;
  }
  confirmInput?.addEventListener('input', updateConfirm);
}
function showCredentialSuccess(username, email, data) {
  saveAccount(username, email);
  $('credentialUsername').textContent = username;
  $('credentialEmail').textContent = email;

  // Never show or store a password in the success card or screenshot.
  const passwordItem = $('credentialPassword')?.closest('.credential-item');
  if (passwordItem) passwordItem.hidden = true;
  $('credentialPassword').textContent = '';

  const description = $('credentialModal')?.querySelector('.credential-dialog > p');
  if (description) {
    description.textContent = data.session
      ? 'Akun berhasil dibuat. Informasi username dan email dapat kamu simpan untuk login berikutnya.'
      : 'Akun berhasil dibuat. Periksa email untuk menyelesaikan konfirmasi sebelum masuk ke BEARN.';
  }
  $('credentialModal').hidden = false;
  document.body.classList.add('modal-open');
}
function initCredentialActions() {
  $('continueToLogin')?.addEventListener('click', () => {
    window.location.href = '/login.html';
  });
  $('saveCredentialImage')?.addEventListener('click', async () => {
    const button = $('saveCredentialImage');
    if (!window.html2canvas) {
      showNotice('Fitur screenshot belum dapat dimuat. Coba lagi.');
      return;
    }
    button.disabled = true;
    button.textContent = 'Menyiapkan screenshot…';
    try {
      const canvas = await window.html2canvas($('credentialCard'), {
        backgroundColor: '#ffffff',
        scale: 2,
        useCORS: true
      });
      const link = document.createElement('a');
      const username = $('credentialUsername').textContent || 'akun';
      link.download = `BEARN-akun-${username}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      button.textContent = 'Screenshot tersimpan';
    } catch (error) {
      console.error('[BEARN register] Screenshot gagal:', error);
      button.textContent = 'Coba simpan screenshot lagi';
      button.disabled = false;
    }
  });
}
function initLanguageToggle() {
  const card = document.querySelector('.auth-card');
  const root = document.querySelector('.auth-shell');
  if (!card || !root || card.querySelector('.auth-language-toggle')) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'auth-language-toggle';
  button.textContent = 'EN';
  button.setAttribute('aria-label', 'Switch language to English');
  card.prepend(button);

  const dictionary = {
    'CREATE YOUR ACCOUNT': 'CREATE YOUR ACCOUNT',
    'GET STARTED': 'GET STARTED',
    'Mulai kelola link dengan cara yang lebih mudah.': 'Manage your links more easily.',
    'Buat akun BEARN dan nikmati semua alat penting dalam satu dashboard.': 'Create a BEARN account and access essential tools in one dashboard.',
    'Buat akun baru': 'Create a new account',
    'Lengkapi data berikut untuk mulai menggunakan BEARN.': 'Complete the details below to start using BEARN.',
    'Username': 'Username',
    '3–24 karakter, gunakan huruf, angka, atau underscore.': '3–24 characters; use letters, numbers, or underscores.',
    'Alamat email akun': 'Account email',
    'Kata sandi': 'Password',
    'Buat kata sandi': 'Create a password',
    'Kekuatan kata sandi': 'Password strength',
    'Belum diisi': 'Not entered',
    'Konfirmasi kata sandi': 'Confirm password',
    'Ulangi kata sandi': 'Re-enter your password',
    'Daftar sekarang': 'Create account',
    'Sudah punya akun?': 'Already have an account?',
    'Masuk': 'Sign in',
    'Data akunmu dijaga dengan aman': 'Your account data is kept secure'
  };

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement?.closest('.auth-language-toggle')) textNodes.push(node);
  }
  const originals = new Map(textNodes.map(node => [node, node.nodeValue]));
  const placeholders = [...root.querySelectorAll('input[placeholder]')].map(input => [input, input.placeholder]);

  button.addEventListener('click', () => {
    const english = button.dataset.language !== 'en';
    button.dataset.language = english ? 'en' : 'id';
    button.textContent = english ? 'ID' : 'EN';
    button.setAttribute('aria-label', english ? 'Ganti bahasa ke Indonesia' : 'Switch language to English');
    document.documentElement.lang = english ? 'en' : 'id';
    textNodes.forEach(node => {
      const original = originals.get(node);
      const key = original.trim();
      if (!key || !dictionary[key]) return;
      node.nodeValue = original.replace(key, english ? dictionary[key] : key);
    });
    const map = {
      'Contoh: saputra123': 'Example: saputra123',
      'nama@gmail.com': 'name@gmail.com',
      'Buat kata sandi': 'Create a password',
      'Ulangi kata sandi': 'Re-enter your password'
    };
    placeholders.forEach(([input, original]) => {
      input.placeholder = english ? (map[original] || original) : original;
    });
  });
}

async function submitRegistration(event) {
  event.preventDefault();
  if (isSubmitting) return;

  const username = $('regUsername').value.trim();
  const email = $('regEmail').value.trim().toLowerCase();
  const password = passwordInput.value;
  const confirmation = confirmInput.value;

  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
    showNotice('Username harus 3–24 karakter dan hanya boleh berisi huruf, angka, atau underscore.');
    $('regUsername').focus();
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showNotice('Masukkan alamat email yang valid.');
    $('regEmail').focus();
    return;
  }
  if (password.length < 8) {
    showNotice('Kata sandi minimal 8 karakter.');
    passwordInput.focus();
    return;
  }
  if (password !== confirmation) {
    showNotice('Konfirmasi kata sandi tidak cocok.');
    confirmInput.focus();
    return;
  }
  if (!client) {
    showNotice('Koneksi Supabase belum siap. Muat ulang halaman dan coba lagi.');
    return;
  }
  if (!captchaToken) {
    showNotice('Selesaikan verifikasi Cloudflare terlebih dahulu.');
    return;
  }

  clearNotice();
  setBusy(true);
  try {
    const result = await client.auth.signUp({
      email,
      password,
      options: {
        captchaToken,
        data: {
          username: username.toLowerCase(),
          full_name: username
        }
      }
    });
    if (result.error) throw result.error;
    const data = result.data;
    if (!data?.user) throw new Error('Supabase tidak mengembalikan data akun. Silakan coba lagi.');
    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Gmail ini sudah terdaftar. Silakan masuk atau gunakan fitur lupa kata sandi.');
    }

    captchaToken = '';
    resetCaptcha();
    showCredentialSuccess(username, email, data);
    setBusy(false);
  } catch (error) {
    console.error('[BEARN register]', error);
    const message = String(error?.message || '');
    if (/already registered|already been registered|user already registered/i.test(message)) {
      showNotice('Gmail ini sudah terdaftar. Silakan masuk.');
    } else if (/captcha|turnstile/i.test(message)) {
      showNotice('Verifikasi Cloudflare ditolak. Silakan selesaikan verifikasi kembali.');
    } else if (/duplicate key|username/i.test(message)) {
      showNotice('Username sudah digunakan. Silakan pilih username lain.');
    } else {
      showNotice(message || 'Pendaftaran gagal. Silakan coba lagi.');
    }
    setBusy(false);
    resetCaptcha();
  }
}
function clearNotice() {
  if (!noticeBox) return;
  noticeBox.textContent = '';
  noticeBox.className = 'auth-float-notice';
}

initPasswordControls();
initPasswordStrength();
initCredentialActions();
initLanguageToggle();
form?.addEventListener('submit', submitRegistration);
loadTurnstile();
updateSubmit();

init().catch(error => console.warn('[BEARN register] Komponen halaman gagal dimuat:', error));
