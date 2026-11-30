import { init, client } from '/js/core.js';

const $ = (selector, root = document) => root.querySelector(selector);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const dateLabel = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? 'Waktu tidak tersedia' : new Intl.DateTimeFormat('id-ID', { dateStyle:'medium', timeStyle:'short' }).format(date); };

async function fetchAllRows(queryFactory, pageSize = 1000) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await queryFactory().range(offset, offset + pageSize - 1);
    if (error) return { data: rows, error };
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return { data: rows, error: null };
  }
}

function renderItem(item) {
  const unread = !item.read;
  const icon = item.kind === 'announcement' ? 'fa-bullhorn' : item.icon || 'fa-bell';
  return `<article class="notice-item ${unread ? 'is-unread' : ''}" data-kind="${item.kind}" data-id="${escapeHTML(item.id)}">
    <span class="notice-icon"><i class="fa-solid ${icon}" aria-hidden="true"></i></span>
    <div class="notice-content"><div class="notice-heading"><h2>${escapeHTML(item.title)}</h2>${unread ? '<span class="notice-unread-dot" aria-label="Belum dibaca"></span>' : ''}</div>
    <p>${escapeHTML(item.body || '')}</p><time datetime="${escapeHTML(item.created_at)}">${escapeHTML(dateLabel(item.created_at))}</time></div>
    ${unread ? `<button class="notice-read" type="button" data-mark-read aria-label="Tandai sudah dibaca">Tandai dibaca</button>` : ''}
  </article>`;
}

async function loadNotifications() {
  const list = $('#noticeList');
  const empty = $('#noticeEmpty');
  const status = $('#noticeStatus');
  if (!client || !list) return;
  const { data: authData } = await client.auth.getUser();
  const user = authData?.user;
  if (!user) return;
  status.textContent = 'Memuat notifikasi…';
  const [notificationsResult, announcementsResult, readsResult] = await Promise.all([
    fetchAllRows(() => client.from('notifications').select('id,title,body,read_at,created_at').eq('user_id', user.id).order('created_at', { ascending:false })),
    fetchAllRows(() => client.from('announcements').select('id,title,body,published_at,created_at').eq('is_published', true).order('published_at', { ascending:false, nullsFirst:false })),
    fetchAllRows(() => client.from('announcement_reads').select('announcement_id').eq('user_id', user.id))
  ]);
  const errors = [notificationsResult.error, announcementsResult.error, readsResult.error].filter(Boolean);
  if (errors.length) {
    console.error('[BEARN notifications]', errors);
    status.textContent = 'Sebagian notifikasi gagal dimuat. Periksa migrasi database notifikasi.';
  } else status.textContent = '';

  const readAnnouncements = new Set((readsResult.data || []).map(row => row.announcement_id));
  const items = [
    ...(notificationsResult.data || []).map(row => ({ ...row, kind:'notification', read:!!row.read_at, icon:iconFor(row.title) })),
    ...(announcementsResult.data || []).map(row => ({ id:row.id, title:row.title, body:row.body, created_at:row.published_at || row.created_at, kind:'announcement', read:readAnnouncements.has(row.id) }))
  ].sort((a,b) => new Date(b.created_at) - new Date(a.created_at));

  list.innerHTML = items.map(renderItem).join('');
  empty.hidden = items.length > 0;
  if (!items.length && !errors.length) status.textContent = 'Belum ada notifikasi. Pengumuman dan aktivitas akun akan muncul di sini.';
  list.querySelectorAll('[data-mark-read]').forEach(button => button.addEventListener('click', async () => {
    const article = button.closest('.notice-item');
    const id = article?.dataset.id;
    const kind = article?.dataset.kind;
    button.disabled = true;
    let result;
    if (kind === 'announcement') {
      result = await client.from('announcement_reads').upsert({ user_id:user.id, announcement_id:id }, { onConflict:'user_id,announcement_id' });
    } else {
      result = await client.from('notifications').update({ read_at:new Date().toISOString() }).eq('id', id).eq('user_id', user.id);
    }
    if (result.error) {
      console.error('[BEARN mark read]', result.error);
      button.disabled = false;
      status.textContent = 'Tidak dapat memperbarui status notifikasi. Periksa izin database.';
      return;
    }
    await loadNotifications();
    window.dispatchEvent(new Event('bearn:notifications-updated'));
    try { localStorage.setItem('bearn:notifications-updated', String(Date.now())); } catch (_) {}
  }));
}

function iconFor(title = '') {
  const value = title.toLowerCase();
  if (value.includes('withdraw') || value.includes('penarikan')) return 'fa-money-bill-transfer';
  if (value.includes('pembelian') || value.includes('payment') || value.includes('pembayaran')) return 'fa-credit-card';
  if (value.includes('pendapatan') || value.includes('earning') || value.includes('view')) return 'fa-chart-line';
  if (value.includes('saldo') || value.includes('top up')) return 'fa-wallet';
  return 'fa-bell';
}

document.addEventListener('DOMContentLoaded', async () => {
  await init();
  await loadNotifications();
});
