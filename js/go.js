import { init } from '/js/core.js';
import { param, message } from '/js/flow-common.js';

async function readApiJson(response) {
  const body = await response.text();
  if (!body) throw new Error(`Server mengirim respons kosong (HTTP ${response.status}).`);
  try { return JSON.parse(body); }
  catch { throw new Error(`Respons server bukan JSON yang valid (HTTP ${response.status}).`); }
}
function safeHttpUrl(value) {
  try { const url = new URL(String(value || '').trim()); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; }
  catch { return ''; }
}
function dropboxImageUrl(value) {
  const safe = safeHttpUrl(value);
  if (!safe) return '';
  const url = new URL(safe);
  if (['www.dropbox.com', 'dropbox.com'].includes(url.hostname)) {
    url.searchParams.delete('dl'); url.searchParams.set('raw', '1');
  }
  return url.href;
}
function makeEmptySlot(slot) {
  const panel = document.createElement('div'); panel.className = 'endorse-empty';
  panel.setAttribute('aria-label', `Slot iklan ${slot.dataset.endorseSlot} masih kosong`);
  const icon = document.createElement('span'); icon.className = 'empty-ad-icon';
  icon.innerHTML = '<i class="fa-regular fa-rectangle-ad" aria-hidden="true"></i>';
  const title = document.createElement('strong'); title.textContent = 'Slot iklan masih kosong!!';
  const copy = document.createElement('small'); copy.textContent = 'Mau endorse atau promosi bisnis Anda?';
  const cta = document.createElement('a'); cta.className = 'endorse-cta'; cta.href = '/endorse.html';
  cta.innerHTML = '<i class="fa-solid fa-bullhorn" aria-hidden="true"></i> Endorse';
  panel.append(icon, title, copy, cta); slot.replaceChildren(panel);
}
function renderEndorseSlot(slot, item) {
  const imageUrl = dropboxImageUrl(item.image_url), targetUrl = safeHttpUrl(item.target_url);
  if (!imageUrl || !targetUrl) return makeEmptySlot(slot);
  const link = document.createElement('a'); link.className = 'endorse-image-link'; link.href = targetUrl;
  link.target = '_blank'; link.rel = 'noopener noreferrer sponsored';
  link.setAttribute('aria-label', item.alt_text || item.title || 'Buka promosi');
  const image = document.createElement('img'); image.className = 'endorse-image'; image.src = imageUrl;
  image.alt = item.alt_text || item.title || 'Promosi BEARN';
  image.loading = slot.dataset.endorseSlot === 'top' ? 'eager' : 'lazy'; image.decoding = 'async'; image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => makeEmptySlot(slot), { once: true });
  link.append(image); slot.replaceChildren(link);
}
async function loadGoEndorseSlots() {
  const slots = [...document.querySelectorAll('[data-endorse-slot]')]; slots.forEach(makeEmptySlot);
  const client = window.BEARN?.client; if (!client) return;
  try {
    const { data, error } = await client.from('go_endorse_slots')
      .select('slot_key,title,image_url,target_url,alt_text').eq('is_active', true).order('sort_order', { ascending: true });
    if (error) throw error;
    const rows = new Map((data || []).map(item => [item.slot_key, item]));
    slots.forEach(slot => { const item = rows.get(slot.dataset.endorseSlot); if (item) renderEndorseSlot(slot, item); });
  } catch (error) { console.warn('[BEARN Go Endorse]', error?.message || error); }
}
function passwordFeedback(text, state = 'error') {
  const target = document.getElementById('passwordMessage'); target.className = `password-feedback ${state}`; target.replaceChildren();
  if (!text) return;
  const icon = document.createElement('span'); icon.className = 'feedback-icon'; icon.setAttribute('aria-hidden', 'true');
  icon.textContent = state === 'success' ? '😊' : state === 'locked' ? '⏳' : state === 'info' ? 'ℹ️' : '⚠️';
  const copy = document.createElement('span'); copy.textContent = text; target.append(icon, copy);
}
function goToast(text, type = 'info') {
  if (!text) return;
  let region = document.querySelector('.go-toast-region');
  if (!region) { region = document.createElement('div'); region.className = 'go-toast-region'; region.setAttribute('aria-live', 'polite'); region.setAttribute('aria-atomic', 'false'); document.body.append(region); }
  const item = document.createElement('div'); item.className = `go-toast ${type}`;
  const icon = document.createElement('span'); icon.className = 'go-toast-icon';
  const icons = {success:'fa-circle-check',error:'fa-circle-xmark',warning:'fa-triangle-exclamation',info:'fa-circle-info'};
  icon.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}" aria-hidden="true"></i>`;
  const copy = document.createElement('span'); copy.textContent = text; item.append(icon, copy); region.append(item);
  setTimeout(() => { item.style.opacity = '0'; item.style.transform = 'translateY(8px)'; setTimeout(() => item.remove(), 220); }, 3600);
}
function finishGoLoading() {
  const status = document.getElementById('goStatus');
  if (status) status.classList.add('is-done');
}
function classifyGoError(error) {
  const value = String(error?.message || error || 'Auto Link tidak dapat dibuka.');
  if (/blocked|blockir|diblokir|banned|ban|suspend|ditangguhkan/i.test(value)) return {text:'Link ini sedang diblokir atau ditangguhkan dan tidak dapat diakses.',type:'error'};
  if (/deleted|dihapus|terhapus|not found|tidak ditemukan|404|removed/i.test(value)) return {text:'Link ini sudah dihapus atau tidak tersedia.',type:'error'};
  if (/inactive|nonaktif|dinonaktifkan|tidak aktif|unpublished|belum dipublikasikan/i.test(value)) return {text:'Link ini sedang tidak aktif atau belum tersedia untuk umum.',type:'warning'};
  if (/expired|kedaluwarsa|masa berlaku/i.test(value)) return {text:'Masa berlaku link ini sudah berakhir.',type:'warning'};
  return {text:value,type:'error'};
}
const storageGet = key => { try { return sessionStorage.getItem(key); } catch { return null; } };
const storageSet = (key, value) => { try { sessionStorage.setItem(key, String(value)); } catch {} };
const storageRemove = key => { try { sessionStorage.removeItem(key); } catch {} };

document.addEventListener('DOMContentLoaded', async () => {
  await init(); await loadGoEndorseSlots();
  const slug = param('slug');
  if (!slug) { goToast('Link tidak valid atau alamat link tidak lengkap.', 'error'); message('goMessage', 'Link tidak valid.'); finishGoLoading(); return; }

  const passwordCard = document.getElementById('passwordCard');
  const passwordForm = document.getElementById('passwordForm');
  const passwordInput = document.getElementById('goPassword');
  const passwordButton = passwordForm.querySelector('button');
  const paidOption = document.getElementById('paidOption');
  const freeOption = document.getElementById('freeOption');
  const instantOption = document.getElementById('instantOption');
  let accessToken = '', freeStarting = false;
  let attempts = Number(storageGet(`bearn_password_attempts_${slug}`) || 0);
  let lockUntil = Number(storageGet(`bearn_password_lock_${slug}`) || 0);
  let lockTimer = null;

  function showOptions(mode) {
    paidOption.hidden = !(mode === 'paid_direct' || mode === 'choice');
    freeOption.hidden = !(mode === 'free_tags' || mode === 'choice');
    instantOption.hidden = mode !== 'instant';
    const choiceHint = document.getElementById('accessChoiceHint');
    if (choiceHint) choiceHint.hidden = mode !== 'choice';
    document.getElementById('goSubtitle').textContent = mode === 'instant' ? 'Auto Link ini bisa dibuka langsung. Silakan klik tombol di bawah.' : mode === 'choice' ? 'Metode akses tersedia untuk link ini.' : mode === 'paid_direct' ? 'Selesaikan pembayaran untuk mendapatkan akses langsung.' : 'Selesaikan tahapan Free untuk membuka link.';
  }
  function updateLock() {
    const left = Math.max(0, Math.ceil((lockUntil - Date.now()) / 1000));
    if (left > 0) {
      passwordInput.disabled = true; passwordButton.disabled = true; passwordButton.textContent = 'Tunggu…';
      passwordFeedback(`Terlalu banyak percobaan. Silakan tunggu ${left} detik sebelum memasukkan password lagi.`, 'locked');
      return true;
    }
    if (lockUntil) {
      lockUntil = 0; attempts = 0; storageSet(`bearn_password_lock_${slug}`, 0); storageSet(`bearn_password_attempts_${slug}`, 0);
      passwordInput.disabled = false; passwordButton.disabled = false; passwordButton.textContent = 'Buka Link';
      passwordFeedback('Waktu tunggu selesai. Silakan masukkan password kembali.', 'info');
    }
    return false;
  }
  function startCountdown() {
    if (lockTimer) clearInterval(lockTimer);
    const tick = () => { if (!updateLock()) { clearInterval(lockTimer); lockTimer = null; } };
    tick(); lockTimer = setInterval(tick, 1000);
  }
  async function unlock(password = '') {
    const response = await fetch('/api/auto-access', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug, password }), cache: 'no-store' });
    const result = await readApiJson(response);
    if (!response.ok || !result.ok) throw new Error(result.message || 'Tidak dapat membuka Auto Link.');
    document.getElementById('goTitle').textContent = result.title || 'Auto Link';
    accessToken = result.accessToken;
    finishGoLoading();
    if (password) goToast('Password benar. Link berhasil diverifikasi.', 'success');
    storageRemove(`bearn_password_lock_${slug}`); storageRemove(`bearn_password_attempts_${slug}`); attempts = 0;
    passwordCard.hidden = true;
    showOptions(result.access_mode || 'instant');
    const subtitle = document.getElementById('goSubtitle');
    subtitle.classList.remove('go-success');
    if (password) { subtitle.textContent = '😊 Password benar. Silakan pilih cara membukanya.'; subtitle.classList.add('go-success'); }
    if (result.access_mode === 'instant') {
      // Akses gratis langsung: jangan membuat sesi Tag atau membuka pembayaran.
      document.getElementById('instantStart').href = `/api/auto-direct?slug=${encodeURIComponent(slug)}&token=${encodeURIComponent(accessToken)}`;
    }
    if (result.access_mode === 'paid_direct' || result.access_mode === 'choice') {
      document.getElementById('paidStart').href = `/payment.html?type=auto&slug=${encodeURIComponent(slug)}`;
    }
  }

  async function beginStagedFlow(event) {
    event.preventDefault(); const button = event.currentTarget;
    if (freeStarting || button.getAttribute('aria-disabled') === 'true') return;
    freeStarting = true; button.setAttribute('aria-disabled', 'true');
    const originalText = button.textContent;
    button.textContent = 'Menyiapkan sesi…';
    try {
      const response = await fetch('/api/flow-start', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug, accessToken }), cache: 'no-store' });
      const result = await readApiJson(response);
      if (!response.ok || !result.ok || !result.token) throw new Error(result.message || 'Gagal memulai sesi.');
      sessionStorage.setItem(`bearn_flow_token_${slug}`, result.token);
      location.href = `/tag-1.html?slug=${encodeURIComponent(slug)}`;
    } catch (error) {
      const notice = classifyGoError(error);
      goToast(notice.text || 'Gagal memulai sesi.', notice.type);
      message('goMessage', notice.text || 'Gagal memulai sesi.');
      button.removeAttribute('aria-disabled'); button.textContent = originalText; freeStarting = false;
    }
  }
  document.getElementById('freeStart').addEventListener('click', beginStagedFlow);
  // Langsung akses gratis: tampilkan konten Auto Link tanpa Tag dan tanpa pembayaran.
  document.getElementById('instantStart').addEventListener('click', event => {
    event.preventDefault();
    if (!accessToken) { message('goMessage', 'Akses belum diverifikasi. Silakan muat ulang halaman Go.'); return; }
    location.href = `/api/auto-direct?slug=${encodeURIComponent(slug)}&token=${encodeURIComponent(accessToken)}`;
  });

  passwordForm.addEventListener('submit', async event => {
    event.preventDefault(); if (updateLock()) return;
    const password = passwordInput.value;
    if (!password) { passwordFeedback('Password wajib diisi.', 'error'); passwordInput.focus(); return; }
    passwordButton.disabled = true; passwordInput.disabled = true; passwordButton.textContent = 'Memeriksa…';
    try {
      await unlock(password);
      passwordFeedback('Password benar. Silakan pilih cara membukanya.', 'success');
    } catch (error) {
      if (/password salah/i.test(String(error.message))) {
        attempts += 1; storageSet(`bearn_password_attempts_${slug}`, attempts);
        if (attempts >= 5) {
          lockUntil = Date.now() + 60_000; storageSet(`bearn_password_lock_${slug}`, lockUntil); startCountdown();
        } else {
          passwordInput.disabled = false; passwordButton.disabled = false; passwordButton.textContent = 'Coba Lagi';
          const notice = `Password salah. Percobaan ${attempts} dari 5.`;
          passwordFeedback(notice, 'error'); goToast(notice, 'error');
          passwordInput.select();
        }
      } else {
        passwordInput.disabled = false; passwordButton.disabled = false; passwordButton.textContent = 'Buka Link';
        passwordFeedback(error.message || 'Password tidak dapat diverifikasi.', 'error');
        goToast(error.message || 'Password tidak dapat diverifikasi.', 'error');
      }
    }
  });

  if (lockUntil > Date.now()) startCountdown();
  try { await unlock(''); }
  catch (error) {
    if (String(error.message).includes('PASSWORD_REQUIRED')) {
      finishGoLoading();
      passwordCard.hidden = false;
      document.getElementById('goSubtitle').textContent = 'Link ini dilindungi password. Masukkan password untuk melanjutkan.';
      if (!updateLock()) passwordInput.focus();
    } else {
      finishGoLoading();
      const notice = classifyGoError(error);
      goToast(notice.text, notice.type);
      message('goMessage', notice.text);
    }
  }
});
