import { init, client } from '/js/core.js';

const $ = (selector, root = document) => root.querySelector(selector);
const PAGE_SIZE = 7;
let currentUser = null;
let activityItems = [];
let currentPage = 1;
let activeItem = null;
let announcementItems = [];

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));
const dateLabel = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Waktu tidak tersedia'
    : new Intl.DateTimeFormat('id-ID', {dateStyle:'long',timeStyle:'short'}).format(date);
};
function setStatus(message, error = false) {
  const node = $('#noticeStatus');
  if (!node) return;
  node.textContent = message;
  node.classList.toggle('is-error', error);
}
function iconFor(title = '') {
  const value = title.toLowerCase();
  if (value.includes('withdraw') || value.includes('penarikan')) return 'fa-money-bill-transfer';
  if (value.includes('pembelian') || value.includes('payment') || value.includes('pembayaran')) return 'fa-credit-card';
  if (value.includes('pendapatan') || value.includes('earning') || value.includes('view')) return 'fa-chart-line';
  if (value.includes('saldo') || value.includes('top up')) return 'fa-wallet';
  return 'fa-bell';
}
function cardMarkup(item) {
  const unread = !item.read;
  return `<article class="notice-item ${unread ? 'is-unread' : ''}" data-kind="${item.kind}" data-id="${escapeHTML(item.id)}">
    <span class="notice-icon"><i class="fa-solid ${item.kind === 'announcement' ? 'fa-bullhorn' : item.icon}" aria-hidden="true"></i></span>
    <button type="button" class="notice-open" data-open-notice>
      <span class="notice-heading">${escapeHTML(item.title)}${unread ? '<i class="notice-unread-dot" aria-label="Belum dibaca"></i>' : ''}</span>
      <span class="notice-preview">${escapeHTML(item.body || 'Tidak ada keterangan tambahan.')}</span>
      <time>${escapeHTML(dateLabel(item.created_at))}</time>
    </button>
    ${item.kind === 'announcement'
      ? '<span class="notice-protected">Pengumuman resmi</span>'
      : `<button type="button" class="notice-delete" data-delete-notice ${unread ? 'disabled title="Tandai sudah dibaca sebelum menghapus"' : ''} aria-label="Hapus notifikasi"><i class="fa-solid fa-trash"></i></button>`}
  </article>`;
}
async function fetchAll(queryFactory, size = 500) {
  const rows = [];
  for (let offset = 0; ; offset += size) {
    const {data,error} = await queryFactory().range(offset, offset + size - 1);
    if (error) return {data:rows,error};
    const page = data || [];
    rows.push(...page);
    if (page.length < size) return {data:rows,error:null};
  }
}
function renderAnnouncements(items) {
  $('#announcementList').innerHTML = items.map(cardMarkup).join('');
  $('#announcementEmpty').hidden = items.length !== 0;
}
function renderActivity() {
  const total = activityItems.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  currentPage = Math.min(Math.max(currentPage, 1), pages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageItems = activityItems.slice(start, start + PAGE_SIZE);
  $('#noticeList').innerHTML = pageItems.map(cardMarkup).join('');
  $('#noticeEmpty').hidden = total !== 0;
  $('#activityCount').textContent = `${total} notifikasi`;
  const pagination = $('#noticePagination');
  pagination.hidden = total <= PAGE_SIZE;
  $('#noticePageLabel').textContent = `Halaman ${currentPage} dari ${pages}`;
  $('#noticePrev').disabled = currentPage <= 1;
  $('#noticeNext').disabled = currentPage >= pages;
}
async function loadNotifications() {
  if (!client || !currentUser) return;
  setStatus('Memuat notifikasi…');
  const [notifications, announcements, reads] = await Promise.all([
    fetchAll(() => client.from('notifications').select('id,title,body,read_at,created_at')
      .eq('user_id', currentUser.id).order('created_at',{ascending:false})),
    fetchAll(() => client.from('announcements').select('id,title,body,published_at,created_at')
      .eq('is_published',true).order('published_at',{ascending:false,nullsFirst:false})),
    fetchAll(() => client.from('announcement_reads').select('announcement_id')
      .eq('user_id',currentUser.id))
  ]);
  const failed = [notifications,announcements,reads].filter(result => result.error);
  if (failed.length) {
    console.error('[BEARN notification load]', failed.map(x => x.error));
    const messages = failed.map(x => x.error?.message || '').join(' | ');
    setStatus(`Gagal memuat data notifikasi: ${messages}. Pastikan migrasi SQL pusat notifikasi sudah dijalankan.`, true);
  } else setStatus('');

  const readIds = new Set((reads.data || []).map(row => row.announcement_id));
  announcementItems = (announcements.data || []).map(row => ({
    id:row.id,title:row.title,body:row.body,created_at:row.published_at || row.created_at,
    kind:'announcement',read:readIds.has(row.id)
  }));
  activityItems = (notifications.data || []).map(row => ({
    ...row,kind:'notification',read:!!row.read_at,icon:iconFor(row.title)
  }));
  renderAnnouncements(announcementItems);
  renderActivity();
  if (!failed.length && !announcementItems.length && !activityItems.length) {
    setStatus('Belum ada notifikasi. Pengumuman admin dan aktivitas akun akan muncul di sini.');
  }
}
async function markRead(item) {
  if (item.read) return true;
  let result;
  if (item.kind === 'announcement') {
    result = await client.from('announcement_reads').upsert(
      {user_id:currentUser.id,announcement_id:item.id},
      {onConflict:'user_id,announcement_id'}
    );
  } else {
    result = await client.from('notifications').update({read_at:new Date().toISOString()})
      .eq('id',item.id).eq('user_id',currentUser.id);
  }
  if (result.error) throw result.error;
  return true;
}
async function deleteReadNotification(item) {
  if (item.kind !== 'notification' || !item.read) return;
  const {error} = await client.from('notifications').delete()
    .eq('id',item.id).eq('user_id',currentUser.id).not('read_at','is',null);
  if (error) throw error;
}
function openModal(item) {
  activeItem = item;
  $('#modalKicker').textContent = item.kind === 'announcement' ? 'PENGUMUMAN ADMIN' : 'DETAIL NOTIFIKASI';
  $('#modalTitle').textContent = item.title;
  $('#modalDate').textContent = dateLabel(item.created_at);
  $('#modalBody').textContent = item.body || 'Tidak ada keterangan tambahan.';
  const actions = $('#modalActions');
  actions.innerHTML = '';
  if (item.kind === 'notification') {
    if (!item.read) {
      const readButton = document.createElement('button');
      readButton.className = 'notice-btn notice-btn-primary';
      readButton.textContent = 'Tandai sudah dibaca';
      readButton.addEventListener('click', async () => {
        readButton.disabled = true;
        try { await markRead(item); closeModal(); await loadNotifications(); notifyBadges(); }
        catch (error) { setStatus(`Gagal menandai dibaca: ${error.message}`,true); readButton.disabled=false; }
      });
      actions.append(readButton);
    } else {
      const deleteButton = document.createElement('button');
      deleteButton.className = 'notice-btn notice-btn-danger';
      deleteButton.innerHTML = '<i class="fa-solid fa-trash"></i> Hapus notifikasi';
      deleteButton.addEventListener('click', async () => {
        deleteButton.disabled = true;
        try { await deleteReadNotification(item); closeModal(); currentPage=1; await loadNotifications(); notifyBadges(); }
        catch (error) { setStatus(`Gagal menghapus notifikasi: ${error.message}`,true); deleteButton.disabled=false; }
      });
      actions.append(deleteButton);
    }
  } else if (!item.read) {
    const readButton = document.createElement('button');
    readButton.className = 'notice-btn notice-btn-primary';
    readButton.textContent = 'Tandai sudah dibaca';
    readButton.addEventListener('click', async () => {
      readButton.disabled = true;
      try { await markRead(item); closeModal(); await loadNotifications(); notifyBadges(); }
      catch (error) { setStatus(`Gagal menandai pengumuman: ${error.message}`,true); readButton.disabled=false; }
    });
    actions.append(readButton);
  }
  $('#noticeModal').hidden = false;
  document.body.classList.add('notice-modal-open');
  $('#modalClose').focus();
}
function closeModal() {
  $('#noticeModal').hidden = true;
  document.body.classList.remove('notice-modal-open');
  activeItem = null;
}
function notifyBadges() {
  window.dispatchEvent(new Event('bearn:notifications-updated'));
  try { localStorage.setItem('bearn:notifications-updated',String(Date.now())); } catch (_) {}
}
async function handleCardAction(event) {
  const card = event.target.closest('.notice-item');
  if (!card) return;
  const item = card.dataset.kind === 'announcement'
    ? announcementItems.find(x => x.id === card.dataset.id)
    : activityItems.find(x => x.id === card.dataset.id);
  if (!item) return;
  if (event.target.closest('[data-open-notice]')) {
    try { await markRead(item); item.read = true; await loadNotifications(); notifyBadges(); openModal(item); }
    catch (error) { setStatus(`Gagal membuka notifikasi: ${error.message}`,true); }
  } else if (event.target.closest('[data-delete-notice]') && item.kind === 'notification' && item.read) {
    try { await deleteReadNotification(item); await loadNotifications(); notifyBadges(); }
    catch (error) { setStatus(`Gagal menghapus notifikasi: ${error.message}`,true); }
  }
}
async function markAllRead() {
  const button = $('#markAllRead');
  button.disabled = true;
  try {
    const {error:notificationError} = await client.from('notifications')
      .update({read_at:new Date().toISOString()}).eq('user_id',currentUser.id).is('read_at',null);
    if (notificationError) throw notificationError;
    const {data:announcements,error:announcementError} = await client.from('announcements')
      .select('id').eq('is_published',true);
    if (announcementError) throw announcementError;
    if (announcements?.length) {
      const rows = announcements.map(row => ({user_id:currentUser.id,announcement_id:row.id}));
      const {error} = await client.from('announcement_reads').upsert(rows,{onConflict:'user_id,announcement_id'});
      if (error) throw error;
    }
    currentPage=1; await loadNotifications(); notifyBadges();
  } catch (error) {
    console.error('[BEARN mark all]',error);
    setStatus(`Gagal menandai semua dibaca: ${error.message}`,true);
  } finally { button.disabled=false; }
}
async function deleteAllRead() {
  const button = $('#deleteAllRead');
  button.disabled = true;
  try {
    const {error} = await client.from('notifications').delete()
      .eq('user_id',currentUser.id).not('read_at','is',null);
    if (error) throw error;
    currentPage=1; await loadNotifications(); notifyBadges();
  } catch (error) {
    console.error('[BEARN delete read]',error);
    setStatus(`Gagal menghapus notifikasi yang sudah dibaca: ${error.message}`,true);
  } finally { button.disabled=false; }
}
document.addEventListener('DOMContentLoaded', async () => {
  await init();
  if (!client) { setStatus('Koneksi Supabase belum tersedia. Periksa konfigurasi aplikasi.',true); return; }
  const {data,error} = await client.auth.getUser();
  if (error || !data?.user) { setStatus('Sesi login tidak ditemukan. Silakan masuk kembali.',true); return; }
  currentUser=data.user;
  await loadNotifications();
  $('#announcementList').addEventListener('click',handleCardAction);
  $('#noticeList').addEventListener('click',handleCardAction);
  $('#markAllRead').addEventListener('click',markAllRead);
  $('#deleteAllRead').addEventListener('click',deleteAllRead);
  $('#noticePrev').addEventListener('click',()=>{currentPage--;renderActivity();});
  $('#noticeNext').addEventListener('click',()=>{currentPage++;renderActivity();});
  $('#modalClose').addEventListener('click',closeModal);
  $('#noticeModal').addEventListener('click',event=>{if(event.target.matches('[data-close-modal]'))closeModal();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('#noticeModal').hidden)closeModal();});
});
