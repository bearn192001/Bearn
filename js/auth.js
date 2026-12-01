import { client } from '/js/core.js';

const STORAGE_KEY = 'bearn_saved_accounts_v1';
const TURNSTILE_SITE_KEY = '0x4AAAAAAGamHV3PGCupdhbB';
const loginCaptchaTokens = { authForm: '', emailLoginForm: '' };
const loginCaptchaWidgets = { authForm: null, emailLoginForm: null };
let registerCaptchaToken = '';
let registerCaptchaWidget = null;

function setCaptchaButtonState(containerId, token) {
  const selectors = {
    registerTurnstile: ['#registerSubmit'],
    loginSavedTurnstile: ['#authForm button[type="submit"]'],
    loginEmailTurnstile: ['#emailLoginForm button[type="submit"]']
  };
  (selectors[containerId] || []).forEach(selector => {
    document.querySelectorAll(selector).forEach(button => {
      if (!button.classList.contains('is-loading')) button.disabled = !token;
    });
  });
}

function resetTurnstile(widgetId) {
  if (widgetId === null || !window.turnstile) return;
  try { window.turnstile.reset(widgetId); }
  catch (error) { console.warn('[BEARN Turnstile] Gagal mereset widget:', error); }
}

function initTurnstile(containerId, onToken) {
  const node = document.getElementById(containerId);
  if (!node || node.dataset.widgetReady === '1' || node.dataset.widgetLoading === '1') return;

  const noticeId = containerId === 'registerTurnstile'
    ? 'registerNotice'
    : containerId === 'loginSavedTurnstile' ? 'passwordNotice' : 'emailNotice';
  const script = document.getElementById('bearn-turnstile-script');
  let attempts = 0;
  let finished = false;
  let timer = null;

  const showLoadError = message => {
    const target = document.getElementById(noticeId);
    if (target) notice(target, message || 'Verifikasi Cloudflare gagal dimuat. Periksa koneksi, pemblokir konten, dan Site Key/domain Turnstile.');
  };

  const mount = () => {
    if (finished || !node.isConnected || !node.getClientRects().length || !window.turnstile) return;
    if (node.dataset.widgetLoading === '1') return;
    node.dataset.widgetLoading = '1';
    node.querySelector('.turnstile-loading')?.remove();
    try {
      window.turnstile.ready(() => {
        if (finished || !node.isConnected || !node.getClientRects().length) {
          node.dataset.widgetLoading = '0';
          return;
        }
        try {
          const widgetId = window.turnstile.render(node, {
            sitekey: TURNSTILE_SITE_KEY,
            theme: 'light',
            callback: token => {
              onToken(typeof token === 'string' ? token : '');
              setCaptchaButtonState(containerId, !!token);
            },
            'expired-callback': () => {
              onToken('');
              setCaptchaButtonState(containerId, false);
            },
            'error-callback': code => {
              onToken('');
              setCaptchaButtonState(containerId, false);
              showLoadError(code ? `Cloudflare Turnstile error (${code}). Periksa Site Key dan domain yang diizinkan.` : '');
            },
            'timeout-callback': () => {
              onToken('');
              setCaptchaButtonState(containerId, false);
              showLoadError('Verifikasi Cloudflare melewati batas waktu. Silakan coba lagi.');
            }
          });
          finished = true;
          node.dataset.widgetReady = '1';
          node.dataset.widgetLoading = '0';
          if (containerId === 'loginSavedTurnstile') loginCaptchaWidgets.authForm = widgetId;
          if (containerId === 'loginEmailTurnstile') loginCaptchaWidgets.emailLoginForm = widgetId;
          if (containerId === 'registerTurnstile') registerCaptchaWidget = widgetId;
          if (timer) window.clearInterval(timer);
        } catch (error) {
          node.dataset.widgetLoading = '0';
          node.textContent = 'Verifikasi keamanan belum dapat ditampilkan.';
          console.error('[BEARN Turnstile] Widget gagal dirender:', error);
          showLoadError('Widget Cloudflare tidak dapat dirender. Periksa Site Key dan domain yang diizinkan.');
        }
      });
    } catch (error) {
      node.dataset.widgetLoading = '0';
      console.warn('[BEARN Turnstile] API belum siap:', error);
    }
  };

  onToken('');
  setCaptchaButtonState(containerId, false);
  mount();

  timer = window.setInterval(() => {
    if (finished) { window.clearInterval(timer); return; }
    attempts += 1;
    mount();
    if (attempts >= 120 && !finished) {
      window.clearInterval(timer);
      node.textContent = 'Verifikasi keamanan gagal dimuat.';
      showLoadError('Skrip Cloudflare tidak tersedia setelah 30 detik. Periksa koneksi atau pemblokir konten.');
    }
  }, 250);

  if (script) {
    script.addEventListener('load', mount, { once: true });
    script.addEventListener('error', () => {
      if (timer) window.clearInterval(timer);
      onToken('');
      setCaptchaButtonState(containerId, false);
      node.textContent = 'Skrip verifikasi Cloudflare gagal dimuat.';
      showLoadError('Skrip Cloudflare gagal diunduh. Periksa koneksi atau pemblokir konten.');
      console.error('[BEARN Turnstile] Skrip Cloudflare gagal dimuat.');
    }, { once: true });
  } else {
    if (timer) window.clearInterval(timer);
    showLoadError('Elemen script Cloudflare tidak ditemukan pada halaman.');
  }
}

function activateLoginTurnstile(formId) {
  const map = {
    authForm: 'loginSavedTurnstile',
    emailLoginForm: 'loginEmailTurnstile'
  };
  const containerId = map[formId];
  const form = document.getElementById(formId);
  if (!containerId || !form || form.hidden) return;
  const node = document.getElementById(containerId);
  if (!node || node.dataset.widgetReady === '1') return;
  initTurnstile(containerId, token => {
    loginCaptchaTokens[formId] = token;
  });
}

const $ = (id) => document.getElementById(id);
const readAccounts = () => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]').filter(x => x && x.username && x.email); }
  catch { return []; }
};
function saveAccount(username, email) {
  const accounts = readAccounts().filter(x => x.username.toLowerCase() !== username.toLowerCase());
  accounts.unshift({ username, email, initial: username.trim().charAt(0).toUpperCase() || 'U' });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(accounts.slice(0, 6)));
}
function notice(node, message, type = 'error') {
  if (!node) return;
  clearTimeout(node._hideTimer);
  node.textContent = message;
  node.className = `auth-float-notice is-visible ${type === 'success' ? 'is-success' : 'is-error'}`;
  node._hideTimer = setTimeout(() => {
    node.classList.remove('is-visible');
    setTimeout(() => { if (!node.classList.contains('is-visible')) node.textContent = ''; }, 220);
  }, 2000);
}
function togglePasswordButtons() {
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
function friendlyError(error) {
  const msg = String(error?.message || '').toLowerCase();
  if (msg.includes('invalid login credentials') || msg.includes('invalid email or password')) return 'Username atau kata sandi tidak sesuai.';
  if (msg.includes('email not confirmed')) return 'Email akun belum dikonfirmasi. Periksa pengaturan autentikasi.';
  if (msg.includes('already registered') || msg.includes('already been registered')) return 'Gmail ini sudah terdaftar. Silakan masuk.';
  if (msg.includes('duplicate key') || msg.includes('username')) return 'Username sudah digunakan. Silakan pilih username lain.';
  return error?.message || 'Terjadi kesalahan. Silakan coba lagi.';
}
async function getUsername(user, fallback = '') {
  if (!user || !client) return fallback || user?.email?.split('@')[0] || 'member';
  const { data } = await client.from('profiles').select('username').eq('user_id', user.id).maybeSingle();
  return data?.username || user.user_metadata?.username || fallback || user.email?.split('@')[0] || 'member';
}
function setBusy(button, busy, label) {
  if (!button) return;
  button.classList.toggle('is-loading', busy);
  if (busy) {
    button.dataset.oldLabel = button.innerHTML;
    button.disabled = true;
  } else {
    button.innerHTML = button.dataset.oldLabel || label;
    const formId = button.closest('form')?.id;
    button.disabled = formId === 'authForm' || formId === 'emailLoginForm'
      ? !loginCaptchaTokens[formId]
      : button.id === 'registerSubmit' ? !registerCaptchaToken : false;
  }
  if (busy) button.innerHTML = 'Memproses…';
}

function showSelectedAccount(account) {
  $('selectedUsername').textContent = account.username;
  $('selectedEmail').textContent = account.email;
  $('selectedAvatar').textContent = account.initial || account.username.charAt(0).toUpperCase();
  $('authForm').querySelector('[name="email"]').value = account.email;
  $('accountPicker').hidden = true;
  $('emailLoginForm').hidden = true;
  $('authForm').hidden = false;
  activateLoginTurnstile('authForm');
  $('loginPassword').value = '';
  $('loginPassword').focus();
}
function renderAccounts(filter = '') {
  const list = $('savedAccounts');
  const allAccounts = readAccounts();
  const normalized = filter.toLowerCase();
  const accounts = allAccounts.filter(x => x.username.toLowerCase().includes(normalized) || x.email.toLowerCase().includes(normalized));
  if (!list) return;
  list.innerHTML = '';
  $('emptyAccounts').hidden = accounts.length > 0;
  accounts.forEach(account => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'saved-account';
    button.innerHTML = `<span class="account-avatar">${(account.initial || account.username.charAt(0)).replace(/[<>&"']/g, '')}</span><span class="saved-account-copy"><b></b><small></small></span><span class="account-arrow">→</span>`;
    button.querySelector('b').textContent = account.username;
    button.querySelector('small').textContent = account.email;
    button.addEventListener('click', () => showSelectedAccount(account));
    list.append(button);
  });
}
async function completeLogin(email, password, usernameHint, noticeNode, button, formId) {
  const captchaToken = loginCaptchaTokens[formId] || '';
  const captchaWidget = loginCaptchaWidgets[formId];
  if (!client) { notice(noticeNode, 'Supabase belum siap. Muat ulang halaman dan coba lagi.'); return; }
  if (!email || !email.includes('@')) { notice(noticeNode, 'Alamat email akun tidak valid. Pilih akun tersimpan atau gunakan email.'); return; }
  if (!password) { notice(noticeNode, 'Masukkan kata sandi terlebih dahulu.'); return; }
  if (!captchaToken) { notice(noticeNode, 'Selesaikan verifikasi Cloudflare terlebih dahulu.'); return; }

  setBusy(button, true, 'Masuk');
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
      options: { captchaToken }
    });
    loginCaptchaTokens[formId] = '';
    resetTurnstile(captchaWidget);
    setCaptchaButtonState(formId === 'authForm' ? 'loginSavedTurnstile' : 'loginEmailTurnstile', false);
    if (error) throw error;
    if (!data?.user || !data?.session) throw new Error('Sesi login tidak berhasil dibuat. Silakan coba lagi.');

    // Confirm the persisted session before leaving this page. This prevents a
    // successful-looking login followed by an immediate redirect back to login.
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData?.session?.access_token || sessionData.session.user.id !== data.user.id) {
      throw new Error('Sesi belum tersimpan di perangkat ini. Periksa izin cookie/storage browser lalu coba lagi.');
    }

    let username = usernameHint || data.user.user_metadata?.username || data.user.email?.split('@')[0] || 'member';
    try { username = await getUsername(data.user, username); } catch (profileError) {
      console.warn('[BEARN login] Profil username belum dapat dibaca:', profileError);
    }
    try { saveAccount(username, data.user.email || email); }
    catch (storageError) { console.warn('[BEARN login] Akun tidak dapat disimpan ke perangkat:', storageError); }

    notice(noticeNode, 'Login berhasil. Membuka dashboard…', 'success');
    setBusy(button, false, 'Masuk');
    window.location.replace('/dashboard.html');
  } catch (error) {
    console.error('[BEARN login]', error);
    const message = friendlyError(error);
    notice(noticeNode, message.includes('Username atau kata sandi') ? 'Username/email atau kata sandi salah. Periksa kembali.' : message);
    loginCaptchaTokens[formId] = '';
    setBusy(button, false, 'Masuk');
    resetTurnstile(captchaWidget);
    setCaptchaButtonState(formId === 'authForm' ? 'loginSavedTurnstile' : 'loginEmailTurnstile', false);
  }
}


function initAuthLanguage() {
  const card = document.querySelector('.auth-card');
  const root = document.querySelector('.auth-shell');
  if (!card || !root || card.querySelector('.auth-language-toggle')) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'auth-language-toggle';
  button.textContent = 'EN';
  button.setAttribute('aria-label', 'Switch language to English');
  card.prepend(button);

  const translations = {
    login: {
      'WELCOME BACK': 'WELCOME BACK',
      'ACCOUNT ACCESS': 'ACCOUNT ACCESS',
      'Semua link dan penghasilanmu, dalam satu tempat.': 'All your links and earnings, in one place.',
      'Masuk kembali dan lanjutkan pekerjaanmu dengan pengalaman yang lebih praktis.': 'Sign in and continue your work with a smoother experience.',
      'Selamat datang kembali': 'Welcome back',
      'Pilih akunmu untuk melanjutkan.': 'Choose your account to continue.',
      'Username atau akun tersimpan': 'Username or saved account',
      'Cari username yang pernah digunakan di perangkat ini': 'Search a username previously used on this device',
      'Belum ada akun tersimpan': 'No saved accounts yet',
      'Untuk perangkat baru, gunakan email akun terlebih dahulu. Username tersimpan setelah berhasil masuk.': 'On a new device, use your account email first. Your username will be saved after a successful login.',
      'Masuk menggunakan email': 'Sign in using email',
      'Kata sandi': 'Password',
      'Masukkan kata sandi': 'Enter your password',
      'Lupa kata sandi?': 'Forgot password?',
      'Masuk': 'Sign in',
      'Belum punya akun?': "Don't have an account?",
      'Daftar sekarang': 'Create an account',
      'Koneksi aman dan terenkripsi': 'Secure and encrypted connection',
      'Alamat email akun': 'Account email',
      'Kembali ke daftar username': 'Back to saved accounts',
      'Ganti': 'Change'
    },
    register: {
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
    }
  };

  const page = card.querySelector('#authForm[data-mode="register"]') ? 'register' : 'login';
  const dictionary = translations[page];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest('.auth-language-toggle')) continue;
    textNodes.push(node);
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
      const translated = english ? dictionary[key] : key;
      node.nodeValue = original.replace(key, translated);
    });

    const placeholderMap = {
      'Masukkan kata sandi': 'Enter your password',
      'nama@gmail.com': 'name@gmail.com',
      'Cari username yang pernah digunakan di perangkat ini': 'Search a username used on this device',
      'Contoh: saputra123': 'Example: saputra123',
      'Buat kata sandi': 'Create a password',
      'Ulangi kata sandi': 'Re-enter your password'
    };
    placeholders.forEach(([input, original]) => {
      input.placeholder = english ? (placeholderMap[original] || original) : original;
    });
  });
}

export function bindAuth() {
  // A capture-phase guard prevents native GET navigation even if another
  // listener is attached later. Passwords must never be serialized in URLs.
  if (!window.__bearnAuthSubmitGuard) {
    document.addEventListener('submit', event => {
      if (event.target?.matches('#authForm, #emailLoginForm')) event.preventDefault();
    }, true);
    window.__bearnAuthSubmitGuard = true;
  }
  togglePasswordButtons();
  initAuthLanguage();
  const loginForm = $('authForm');
  if (loginForm && loginForm.dataset.mode !== 'register') {
    renderAccounts();
    const switchEmail = new URLSearchParams(location.search).get('email');
    if (new URLSearchParams(location.search).get('switch') === '1' && switchEmail) {
      const saved = readAccounts().find(x => x.email.toLowerCase() === switchEmail.toLowerCase());
      if (saved) showSelectedAccount(saved);
      else if ($('loginEmail')) {
        $('accountPicker').hidden = true; $('authForm').hidden = true; $('emailLoginForm').hidden = false;
        activateLoginTurnstile('emailLoginForm');
        $('loginEmail').value = switchEmail;
      }
    }
    $('accountSearch')?.addEventListener('input', e => renderAccounts(e.target.value.trim()));
    $('accountSearch')?.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const value = e.currentTarget.value.trim();
      const match = readAccounts().find(x => x.username.toLowerCase() === value.toLowerCase() || x.email.toLowerCase() === value.toLowerCase());
      if (match) showSelectedAccount(match);
      else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        $('accountPicker').hidden = true; $('authForm').hidden = true; $('emailLoginForm').hidden = false;
        activateLoginTurnstile('emailLoginForm');
        $('loginEmail').value = value; $('emailPassword').focus();
      } else notice($('usernameNotice'), 'Username belum tersimpan di HP. Masukkan Gmail atau pilih akun yang tersimpan.');
    });
    $('accountSearch')?.addEventListener('change', e => {
      const value = e.target.value.trim();
      if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !readAccounts().some(x => x.username.toLowerCase() === value.toLowerCase()))
        notice($('usernameNotice'), 'Username belum tersimpan di perangkat ini. Coba masuk menggunakan email.');
    });
    $('useEmailLogin')?.addEventListener('click', () => {
      const value = $('accountSearch')?.value.trim() || '';
      const saved = readAccounts().find(x => x.username.toLowerCase() === value.toLowerCase() || x.email.toLowerCase() === value.toLowerCase());
      $('accountPicker').hidden = true;
      $('authForm').hidden = true;
      $('emailLoginForm').hidden = false;
      activateLoginTurnstile('emailLoginForm');
      $('loginEmail').value = saved?.email || value;
      $('loginEmail').focus();
    });
    const back = () => {
      $('authForm').hidden = true;
      $('emailLoginForm').hidden = true;
      $('accountPicker').hidden = false;
      $('loginPassword').value = '';
      $('emailPassword').value = '';
      if ($('accountSearch')) $('accountSearch').value = '';
      renderAccounts();
    };
    $('backToAccounts')?.addEventListener('click', back);
    $('changeAccount')?.addEventListener('click', back);
    $('backFromEmail')?.addEventListener('click', back);
    loginForm.addEventListener('submit', async e => {
      e.preventDefault();
      const email = loginForm.querySelector('[name="email"]').value;
      await completeLogin(email, $('loginPassword').value, $('selectedUsername').textContent, $('passwordNotice'), loginForm.querySelector('button[type="submit"]'), 'authForm');
    });
    $('emailLoginForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const form = e.currentTarget;
      const identifier = $('loginEmail').value.trim();
      const saved = readAccounts().find(x => x.username.toLowerCase() === identifier.toLowerCase() || x.email.toLowerCase() === identifier.toLowerCase());
      const email = saved?.email || identifier;
      if (!email.includes('@')) { notice($('emailNotice'), 'Username ini belum tersimpan di HP. Masukkan alamat email yang terdaftar atau pilih username dari daftar akun.'); return; }
      await completeLogin(email, $('emailPassword').value, saved?.username || '', $('emailNotice'), form.querySelector('button[type="submit"]'), 'emailLoginForm');
    });
    return;
  }
  if (!loginForm || loginForm.dataset.mode !== 'register') return;
  const form = loginForm;
  initTurnstile('registerTurnstile', token => { registerCaptchaToken = token; });
  const password = $('regPassword');
  const confirm = $('regConfirm');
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
  password.addEventListener('input', () => {
    const score = scorePassword(password.value);
    strengthBar.className = `strength-level level-${score}`;
    strengthLabel.textContent = ['Belum diisi', 'Lemah', 'Sedang', 'Solid'][score];
    strengthLabel.className = `strength-text strength-${score}`;
    if (confirm.value) updateConfirm();
  });
  function updateConfirm() {
    if (!confirm.value) { confirmHint.textContent = ''; confirmHint.className = 'field-hint'; return; }
    const match = confirm.value === password.value;
    confirmHint.textContent = match ? 'Kata sandi cocok.' : 'Kata sandi belum cocok.';
    confirmHint.className = `field-hint ${match ? 'match' : 'mismatch'}`;
  }
  confirm.addEventListener('input', updateConfirm);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const username = $('regUsername').value.trim();
    const email = $('regEmail').value.trim().toLowerCase();
    const pass = password.value;
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) { notice($('registerNotice'), 'Username harus 3–24 karakter dan hanya boleh berisi huruf, angka, atau underscore.'); $('regUsername').focus(); return; }
    if (pass.length < 8) { notice($('registerNotice'), 'Kata sandi minimal 8 karakter.'); password.focus(); return; }
    if (pass !== confirm.value) { notice($('registerNotice'), 'Konfirmasi kata sandi tidak cocok.'); confirm.focus(); return; }
    if (!client) { notice($('registerNotice'), 'Konfigurasi Supabase belum diisi.'); return; }
    if (!registerCaptchaToken) { notice($('registerNotice'), 'Selesaikan verifikasi Cloudflare terlebih dahulu.'); return; }
    const submit = $('registerSubmit');
    setBusy(submit, true, 'Daftar sekarang');
    let data;
    try {
      const result = await client.auth.signUp({
        email, password: pass,
        options: { captchaToken: registerCaptchaToken, data: { username: username.toLowerCase(), full_name: username } }
      });
      data = result.data;
      if (result.error) throw result.error;
      if (!data?.user) throw new Error('Supabase tidak mengembalikan data akun. Silakan coba lagi.');
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new Error('Gmail ini sudah terdaftar. Silakan masuk atau gunakan fitur lupa kata sandi.');
      }
    } catch (error) {
      console.error('[BEARN register]', error);
      notice($('registerNotice'), friendlyError(error));
      registerCaptchaToken = '';
      setBusy(submit, false, 'Daftar sekarang');
      resetTurnstile(registerCaptchaWidget);
      setCaptchaButtonState('registerTurnstile', false);
      return;
    }
    registerCaptchaToken = '';
    resetTurnstile(registerCaptchaWidget);
    setCaptchaButtonState('registerTurnstile', false);
    // Persist only the non-secret account identifier; never store the password.
    saveAccount(username.toLowerCase(), email);
    $('credentialUsername').textContent = username;
    $('credentialEmail').textContent = email;
    // Never expose a live password in the success dialog or its screenshot.
    const passwordItem = $('credentialPassword')?.closest('.credential-item');
    if (passwordItem) passwordItem.hidden = true;
    $('credentialPassword').textContent = '';
    const credentialDescription = $('credentialModal').querySelector('.credential-dialog > p');
    if (credentialDescription) {
      credentialDescription.textContent = data.session
        ? 'Akun berhasil dibuat. Informasi username dan email dapat kamu simpan untuk login berikutnya.'
        : 'Akun berhasil dibuat. Periksa email untuk menyelesaikan konfirmasi sebelum masuk ke BEARN.';
    }
    $('credentialModal').hidden = false;
    document.body.classList.add('modal-open');
    setBusy(submit, false, 'Daftar sekarang');
    $('continueToLogin').addEventListener('click', () => { location.href = '/login.html'; }, { once: true });
    $('saveCredentialImage').addEventListener('click', async () => {
      const saveButton = $('saveCredentialImage');
      if (!window.html2canvas) { notice($('registerNotice'), 'Fitur screenshot belum dapat dimuat. Coba lagi.'); return; }
      saveButton.disabled = true;
      saveButton.textContent = 'Menyiapkan screenshot…';
      try {
        const canvas = await window.html2canvas($('credentialCard'), { backgroundColor: '#ffffff', scale: 2, useCORS: true });
        const link = document.createElement('a');
        link.download = `BEARN-akun-${username}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        saveButton.textContent = 'Screenshot tersimpan';
      } catch {
        saveButton.textContent = 'Coba simpan screenshot lagi';
        saveButton.disabled = false;
      }
    }, { once: true });
  });
}
