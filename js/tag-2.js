import { flowSlug, flowToken, flowRequest, guardFlowStage } from '/js/flow-session.js';
import { init, client } from '/js/core.js';

const $ = id => document.getElementById(id);
const DEFAULT_AD_TASK = { id: 'ad', title: 'Lihat Iklan', description: 'Buka halaman iklan, lalu kembali ke halaman ini.', button: 'Lihat Iklan', kind: 'ad' };
const LEGACY_WHATSAPP_TASK = { id: 'whatsapp', title: 'Gabung Grup Resmi WhatsApp', description: 'Buka tautan WhatsApp dan ikuti grup atau saluran resmi BEARN.', button: 'Gabung WhatsApp', kind: 'whatsapp' };
let tasks = [];
let completed = new Set();
let pendingTask = null;
let timerRunning = false;
let busy = false;

function safeUrl(value) {
  try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; }
  catch { return ''; }
}
function readDone(slug) {
  try {
    const data = JSON.parse(sessionStorage.getItem(`bearn_tag2_tasks_${slug}`) || '[]');
    return new Set(Array.isArray(data) ? data : []);
  } catch { return new Set(); }
}
function saveDone(slug) {
  try { sessionStorage.setItem(`bearn_tag2_tasks_${slug}`, JSON.stringify([...completed])); } catch {}
}
function render() {
  const host = $('taskList');
  host.replaceChildren();
  tasks.forEach((task, index) => {
    const done = completed.has(task.id);
    const card = document.createElement('article');
    card.className = `task-card${done ? ' is-done' : ''}`;
    const top = document.createElement('div'); top.className = 'task-card-top';
    const number = document.createElement('span'); number.className = 'task-number'; number.textContent = String(index + 1).padStart(2, '0');
    const copy = document.createElement('div'); copy.className = 'task-copy';
    const title = document.createElement('h2'); title.textContent = task.title;
    const desc = document.createElement('p'); desc.textContent = task.description || 'Buka tautan tugas, lalu kembali ke halaman ini.';
    copy.append(title, desc);
    const tick = document.createElement('span'); tick.className = 'task-tick'; tick.textContent = done ? '✓' : '○';
    top.append(number, copy, tick);
    const actions = document.createElement('div'); actions.className = 'task-actions';
    const link = document.createElement('a'); link.className = 'task-open'; link.textContent = done ? 'Tugas selesai' : (task.button || 'Buka Tugas');
    const url = safeUrl(task.url);
    link.href = url || '#'; link.target = '_blank'; link.rel = 'noopener noreferrer';
    if (done || !url || busy) { link.classList.add('is-disabled'); link.setAttribute('aria-disabled', 'true'); }
    else link.addEventListener('click', () => startTask(task.id));
    const status = document.createElement('span'); status.className = 'task-status'; status.textContent = done ? 'Selesai' : (pendingTask === task.id ? 'Menunggu Anda kembali…' : 'Belum selesai');
    actions.append(link, status); card.append(top, actions); host.append(card);
  });
  const count = completed.size;
  const percent = tasks.length ? Math.round(count / tasks.length * 100) : 0;
  $('progressText').textContent = `${count} dari ${tasks.length} tugas selesai`;
  $('progressPercent').textContent = `${percent}%`;
  $('progressFill').style.width = `${percent}%`;
  $('checkAll').disabled = count !== tasks.length || busy || !tasks.length;
  $('checkDescription').textContent = count === tasks.length ? 'Semua tugas sudah ditandai selesai. Periksa dan lanjutkan.' : `Masih ada ${tasks.length - count} tugas yang perlu diselesaikan.`;
}
function message(text, error = false, loading = false) {
  const node = $('tagMessage'); node.textContent = text;
  node.classList.toggle('is-error', error); node.classList.toggle('is-loading', loading);
}
function startTask(id) {
  if (completed.has(id) || pendingTask || busy) return;
  pendingTask = id;
  try { sessionStorage.setItem('bearn_tag2_pending', id); } catch {}
  message('Tautan dibuka. Setelah kembali, proses pemeriksaan 5 detik akan dimulai.');
  render();
}
async function processReturn() {
  if (!pendingTask || timerRunning || document.visibilityState !== 'visible') return;
  timerRunning = true;
  const id = pendingTask;
  for (let left = 5; left > 0; left--) {
    message(`Memeriksa tugas… ${left} detik`, false, true);
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  completed.add(id); pendingTask = null; timerRunning = false;
  try { sessionStorage.removeItem('bearn_tag2_pending'); } catch {}
  saveDone(flowSlug()); render();
  message('Tugas berhasil ditandai selesai. Progress telah diperbarui.');
}
async function boot() {
  await init();
  const slug = flowSlug();
  if (!await guardFlowStage(2, slug)) return;
  const token = flowToken(slug);
  if (!token) { message('Sesi tidak ditemukan. Kembali ke halaman Go untuk memulai lagi.', true); return; }
  if (!client) throw new Error('Koneksi BEARN belum siap.');
  const { data: config, error } = await client.from('auto_link_tag2_settings').select('ad_url,whatsapp_url,extra_tasks,is_active').eq('id', 1).maybeSingle();
  if (error) throw error;
  const configuredCommunityTasks = Array.isArray(config?.extra_tasks) ? config.extra_tasks : [];
  const communityTasks = configuredCommunityTasks.length
    ? configuredCommunityTasks.map((item, i) => ({
        id: String(item.id || `extra-${i + 1}`).slice(0, 100),
        title: String(item.title || `Tugas komunitas ${i + 1}`).slice(0, 90),
        description: String(item.description || '').slice(0, 220),
        button: String(item.button || 'Buka Tautan').slice(0, 40),
        platform: String(item.platform || 'other').slice(0, 24),
        url: safeUrl(item.url)
      }))
    : [{ ...LEGACY_WHATSAPP_TASK, url: safeUrl(config?.whatsapp_url || '') }];
  if (config?.whatsapp_url && !communityTasks.some(task => task.platform === 'whatsapp')) {
    communityTasks.unshift({ ...LEGACY_WHATSAPP_TASK, url: safeUrl(config.whatsapp_url) });
  }
  tasks = [{ ...DEFAULT_AD_TASK, url: safeUrl(config?.ad_url || '') }, ...communityTasks];
  if (config?.is_active === false) {
    $('taskList').innerHTML = '<p class="task-loading">Tugas Tag 2 sedang dinonaktifkan oleh admin.</p>';
    $('checkAll').disabled = true; return;
  }
  completed = readDone(slug);
  // Only retain progress for tasks that still exist in the admin configuration.
  completed = new Set([...completed].filter(id => tasks.some(t => t.id === id)));
  try { pendingTask = sessionStorage.getItem('bearn_tag2_pending'); } catch {}
  if (pendingTask && !tasks.some(t => t.id === pendingTask)) pendingTask = null;
  render();
  if (tasks.some(t => !safeUrl(t.url))) message('Sebagian tautan tugas belum diatur oleh admin. Tombol tugas tersebut akan aktif setelah tautannya disimpan.', true);
  if (pendingTask && document.visibilityState === 'visible') processReturn();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') processReturn(); });
window.addEventListener('focus', processReturn);
$('checkAll')?.addEventListener('click', async () => {
  if (busy || completed.size !== tasks.length || !tasks.length) return;
  const slug = flowSlug(), token = flowToken(slug);
  if (!token) { message('Sesi tidak ditemukan. Mulai kembali dari halaman Go.', true); return; }
  busy = true; render(); message('Memeriksa seluruh tugas dan menyimpan tahap 2…', false, true);
  try {
    await flowRequest('/api/flow-complete', { token, stage: 2 });
    message('Semua tugas selesai. Membuka tahap Final…');
    location.href = `/tag-3.html?slug=${encodeURIComponent(slug)}`;
  } catch (error) {
    busy = false; render(); message(error.message || 'Gagal menyimpan tahap 2.', true);
  }
});
document.addEventListener('DOMContentLoaded', async () => {
  try { await boot(); }
  catch (error) { console.error('[BEARN Tag 2]', error); message(error.message || 'Tag 2 gagal dimuat.', true); }
});
