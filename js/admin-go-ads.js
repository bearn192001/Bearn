import { init, client, user, logout } from '/js/core.js';
const $ = id => document.getElementById(id);
const slots = ['top', 'middle', 'bottom'];
let currentUser = null;
const savedRows = new Map();
function say(message, error = false) {
  const node = $('adminMessage'); node.hidden = !message; node.textContent = message;
  node.classList.toggle('is-error', error);
}
function validHttpUrl(value) {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol); }
  catch { return false; }
}
function extractEmbedUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const match = raw.match(/(?:src|href)\s*=\s*["']([^"']+)["']/i) || raw.match(/https?:\/\/[^\s"'<>]+/i);
  return (match?.[1] || match?.[0] || raw).replace(/&amp;/g, '&').trim();
}
function normalizeDropbox(value) {
  const extracted = extractEmbedUrl(value);
  let url;
  try { url = new URL(extracted); } catch { throw new Error('Masukkan tautan gambar Dropbox atau kode embed Dropbox yang valid.'); }
  const host = url.hostname.toLowerCase();
  const isDropbox = host === 'dropbox.com' || host === 'www.dropbox.com' || host === 'dl.dropboxusercontent.com' || host.endsWith('.dropboxusercontent.com');
  if (!isDropbox || url.protocol !== 'https:') throw new Error('Sumber gambar harus berasal dari Dropbox dan menggunakan HTTPS.');
  if (host === 'www.dropbox.com' || host === 'dropbox.com') {
    url.searchParams.delete('dl'); url.searchParams.set('raw', '1');
  }
  return url.href;
}
function updatePreview(slot) {
  const host = $(`preview-${slot}`); host.replaceChildren();
  const value = $(`image-${slot}`).value.trim();
  if (!value) { const note = document.createElement('small'); note.textContent = 'Pratinjau akan tampil di sini.'; host.append(note); return; }
  try {
    const imageUrl = normalizeDropbox(value);
    const image = document.createElement('img'); image.src = imageUrl; image.alt = 'Pratinjau iklan'; image.loading = 'lazy';
    image.addEventListener('error', () => { host.replaceChildren(); const note = document.createElement('small'); note.textContent = 'Gambar tidak dapat dimuat. Periksa izin berbagi Dropbox.'; host.append(note); }, { once: true });
    host.append(image);
  } catch (error) { const note = document.createElement('small'); note.textContent = error.message; host.append(note); }
}
function setStatus(slot, active, exists) {
  const node = $(`status-${slot}`);
  node.textContent = exists ? (active ? 'Aktif' : 'Nonaktif') : 'Belum diatur';
  node.classList.toggle('is-active', Boolean(exists && active));
}
function fillSlot(slot, row) {
  savedRows.set(slot, row || null);
  $(`title-${slot}`).value = row?.title || '';
  $(`image-${slot}`).value = row?.image_url || '';
  $(`target-${slot}`).value = row?.target_url || '';
  $(`alt-${slot}`).value = row?.alt_text || '';
  $(`active-${slot}`).checked = row?.is_active === true;
  setStatus(slot, row?.is_active === true, Boolean(row));
  updatePreview(slot);
}
async function boot() {
  await init(); currentUser = await user();
  if (!currentUser || !client) throw new Error('Sesi login tidak tersedia.');
  const { data: profile, error: profileError } = await client.from('profiles').select('role').eq('user_id', currentUser.id).maybeSingle();
  if (profileError) throw profileError;
  if (profile?.role !== 'admin') { $('accessDenied').hidden = false; say(''); return; }
  const { data, error } = await client.from('go_endorse_slots').select('*').order('sort_order', { ascending: true });
  if (error) throw error;
  for (const slot of slots) fillSlot(slot, (data || []).find(row => row.slot_key === slot) || null);
  $('adminContent').hidden = false; say('Pengaturan tiga slot iklan siap digunakan.');
}
async function saveSlot(slot, button) {
  const title = $(`title-${slot}`).value.trim();
  const imageInput = $(`image-${slot}`).value.trim();
  const targetUrl = $(`target-${slot}`).value.trim();
  const altText = $(`alt-${slot}`).value.trim();
  const active = $(`active-${slot}`).checked;
  if (!imageInput) throw new Error('Link gambar Dropbox wajib diisi.');
  const imageUrl = normalizeDropbox(imageInput);
  if (!validHttpUrl(targetUrl)) throw new Error('Link tujuan wajib berupa URL https:// atau http:// yang valid.');
  const previous = savedRows.get(slot);
  const payload = {
    slot_key: slot, title: title || `Iklan ${slot}`, image_url: imageUrl, target_url: targetUrl,
    alt_text: altText || title || 'Iklan BEARN', is_active: active,
    sort_order: slots.indexOf(slot), updated_at: new Date().toISOString(), created_by: currentUser.id
  };
  button.disabled = true; say(`Menyimpan slot iklan ${slot}…`);
  try {
    const { data, error } = await client.from('go_endorse_slots').upsert(payload, { onConflict: 'slot_key' }).select('*').single();
    if (error) throw error;
    fillSlot(slot, data || { ...previous, ...payload });
    say(`Iklan ${slot} berhasil disimpan${active ? ' dan diaktifkan' : ' dalam keadaan nonaktif'}.`);
  } finally { button.disabled = false; }
}
async function deleteSlot(slot, button) {
  const row = savedRows.get(slot);
  if (!row?.id) { fillSlot(slot, null); say(`Slot iklan ${slot} belum memiliki data.`); return; }
  if (!window.confirm(`Hapus pengaturan iklan ${slot}?`)) return;
  button.disabled = true; say(`Menghapus iklan ${slot}…`);
  try {
    const { error } = await client.from('go_endorse_slots').delete().eq('id', row.id);
    if (error) throw error;
    fillSlot(slot, null); say(`Pengaturan iklan ${slot} berhasil dihapus.`);
  } finally { button.disabled = false; }
}
for (const slot of slots) {
  $(`image-${slot}`)?.addEventListener('input', () => updatePreview(slot));
  $(`active-${slot}`)?.addEventListener('change', () => setStatus(slot, $(`active-${slot}`).checked, Boolean(savedRows.get(slot))));
}
document.querySelectorAll('.save-slot').forEach(button => button.addEventListener('click', async () => {
  try { await saveSlot(button.dataset.slot, button); }
  catch (error) { say(error.message || 'Gagal menyimpan iklan.', true); button.disabled = false; }
}));
document.querySelectorAll('.delete-slot').forEach(button => button.addEventListener('click', async () => {
  try { await deleteSlot(button.dataset.slot, button); }
  catch (error) { say(error.message || 'Gagal menghapus iklan.', true); button.disabled = false; }
}));
$('adminLogout')?.addEventListener('click', logout);
document.addEventListener('DOMContentLoaded', async () => {
  try { await boot(); }
  catch (error) { console.error('[BEARN Go Ads Admin]', error); say(error.message || 'Panel iklan Go gagal dimuat.', true); }
});
