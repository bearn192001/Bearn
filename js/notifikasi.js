import { init, client, user, toast } from '/js/core.js';
const $ = id => document.getElementById(id);
const PAGE_SIZE = 7;
let currentUser = null, notices = [], announcements = [], page = 1, activeNotice = null;
const dateText = value => value ? new Intl.DateTimeFormat('id-ID',{dateStyle:'full',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(new Date(value)) : 'Tanggal tidak tersedia';
function empty(host, text) { host.replaceChildren(); const el=document.createElement('div'); el.className='empty-state'; el.textContent=text; host.append(el); }
function makeNoticeCard(row, isAnnouncement=false) {
  const card=document.createElement('article'); card.className=`notice-card${row.read_at?' is-read':''}`;
  const top=document.createElement('div'); top.className='notice-card-top';
  const label=document.createElement('span'); label.className=isAnnouncement?'notice-label announcement-label':'notice-label'; label.textContent=isAnnouncement?(row.read_at?'PENGUMUMAN · DIBACA':'PENGUMUMAN ADMIN'):(row.read_at?'SUDAH DIBACA':'BARU');
  const date=document.createElement('time'); date.textContent=dateText(isAnnouncement?(row.published_at||row.created_at):row.created_at); top.append(label,date);
  const title=document.createElement('h3'); title.textContent=row.title||'Notifikasi';
  const preview=document.createElement('p'); preview.textContent=String(row.body||'').slice(0,180)+(String(row.body||'').length>180?'…':'');
  const actions=document.createElement('div'); actions.className='notice-card-actions';
  const open=document.createElement('button'); open.type='button'; open.className='open-notice'; open.textContent='Lihat detail'; open.addEventListener('click',()=>openDetail(row,isAnnouncement)); actions.append(open);
  if(!isAnnouncement && row.read_at){const del=document.createElement('button');del.type='button';del.className='delete-notice';del.innerHTML='<i class="fa-solid fa-trash"></i> Hapus';del.addEventListener('click',()=>deleteOne(row));actions.append(del);}
  card.append(top,title,preview,actions); return card;
}
function render() {
  const announcementHost=$('announcementList'); announcementHost.replaceChildren();
  if(!announcements.length) empty(announcementHost,'Belum ada pengumuman admin.');
  else announcements.forEach(row=>announcementHost.append(makeNoticeCard(row,true)));
  const host=$('notificationList'); host.replaceChildren();
  if(!notices.length) empty(host,'Belum ada notifikasi aktivitas.');
  const totalPages=Math.max(1,Math.ceil(notices.length/PAGE_SIZE)); page=Math.min(page,totalPages);
  notices.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE).forEach(row=>host.append(makeNoticeCard(row,false)));
  const pagination=$('notificationPagination'); pagination.hidden=notices.length<=PAGE_SIZE;
  $('pageInfo').textContent=`Halaman ${page} dari ${totalPages}`;
  $('previousPage').disabled=page<=1; $('nextPage').disabled=page>=totalPages;
  const unreadNotices=notices.filter(row=>!row.read_at).length;
  const unreadAnnouncements=announcements.filter(row=>!row.read_at).length;
  const unread=unreadNotices+unreadAnnouncements;
  $('notificationCount').textContent=`${unread} belum dibaca · ${notices.length+announcements.length} total`;
  const navBadge=$('navNotificationCount'); if(navBadge){navBadge.hidden=unread===0;navBadge.textContent=unread>999?'999+':String(unread);}
  const navDot=$('menuNotificationDot'); if(navDot) navDot.hidden=unread===0;
  $('markAllRead').disabled=unread===0; $('deleteReadAll').disabled=!notices.some(row=>!!row.read_at);
}
async function load() {
  const [noticeResult,announcementResult,readResult]=await Promise.all([
    client.from('notifications').select('id,title,body,read_at,created_at').eq('user_id',currentUser.id).order('created_at',{ascending:false}).limit(1000),
    client.from('announcements').select('id,title,body,published_at,created_at').eq('is_published',true).order('published_at',{ascending:false}).limit(50),
    client.from('announcement_reads').select('announcement_id,read_at').eq('user_id',currentUser.id)
  ]);
  if(noticeResult.error) throw noticeResult.error;
  if(announcementResult.error) console.warn('[BEARN announcements]',announcementResult.error.message);
  if(readResult.error) console.warn('[BEARN announcement reads]',readResult.error.message);
  const readMap=new Map((readResult.data||[]).map(item=>[item.announcement_id,item.read_at]));
  notices=noticeResult.data||[];
  announcements=(announcementResult.data||[]).map(item=>({...item,read_at:readMap.get(item.id)||null}));
  render();
}
function openDetail(row,isAnnouncement) {
  activeNotice={...row,isAnnouncement};
  $('dialogTitle').textContent=row.title||'Notifikasi';
  $('dialogDate').textContent=dateText(isAnnouncement?(row.published_at||row.created_at):row.created_at);
  $('dialogBody').textContent=row.body||'Tidak ada detail tambahan.';
  $('dialogDelete').hidden=isAnnouncement||!row.read_at;
  $('notificationDialog').showModal();
  if(isAnnouncement && !row.read_at) markAnnouncementRead(row.id);
  else if(!isAnnouncement && !row.read_at) markRead(row.id);
}
async function markRead(id) {
  const {error}=await client.from('notifications').update({read_at:new Date().toISOString()}).eq('id',id).eq('user_id',currentUser.id).is('read_at',null);
  if(error){toast(error.message||'Gagal menandai notifikasi.');return;}
  const row=notices.find(item=>item.id===id); if(row) row.read_at=new Date().toISOString();
  if(activeNotice?.id===id) { activeNotice.read_at = row?.read_at || new Date().toISOString(); $('dialogDelete').hidden=false; }
  render();
}
async function markAnnouncementRead(id) {
  const {error}=await client.rpc('mark_announcement_read',{p_announcement_id:id});
  if(error){toast(error.message||'Gagal menandai pengumuman.');return;}
  const row=announcements.find(item=>item.id===id); if(row) row.read_at=new Date().toISOString();
  if(activeNotice?.id===id) activeNotice.read_at=row?.read_at;
  render();
}
async function markAllRead() {
  const unread=notices.some(row=>!row.read_at)||announcements.some(row=>!row.read_at); if(!unread)return;
  const {error}=await client.rpc('mark_all_notifications_read');
  if(error){toast(error.message||'Gagal menandai semua notifikasi.');return;}
  const now=new Date().toISOString();
  notices=notices.map(row=>({...row,read_at:row.read_at||now}));
  announcements=announcements.map(row=>({...row,read_at:row.read_at||now}));
  render(); toast('Semua notifikasi dan pengumuman ditandai sudah dibaca.');
}
async function deleteOne(row) {
  if(!row.read_at){toast('Notifikasi harus dibaca sebelum dihapus.');return;}
  if(!window.confirm('Hapus notifikasi ini?'))return;
  const {error}=await client.from('notifications').delete().eq('id',row.id).eq('user_id',currentUser.id).not('read_at','is',null);
  if(error){toast(error.message||'Gagal menghapus notifikasi.');return;}
  notices=notices.filter(item=>item.id!==row.id); $('notificationDialog').close(); activeNotice=null; render(); toast('Notifikasi dihapus.');
}
async function deleteReadAll() {
  const count=notices.filter(row=>!!row.read_at).length; if(!count)return;
  if(!window.confirm(`Hapus ${count} notifikasi yang sudah dibaca? Notifikasi yang belum dibaca tidak akan dihapus.`))return;
  const {error}=await client.from('notifications').delete().eq('user_id',currentUser.id).not('read_at','is',null);
  if(error){toast(error.message||'Gagal menghapus notifikasi.');return;}
  notices=notices.filter(row=>!row.read_at); page=1; render(); toast('Semua notifikasi yang sudah dibaca dihapus.');
}
$('markAllRead')?.addEventListener('click',markAllRead);
$('deleteReadAll')?.addEventListener('click',deleteReadAll);
$('previousPage')?.addEventListener('click',()=>{page=Math.max(1,page-1);render();});
$('nextPage')?.addEventListener('click',()=>{page=Math.min(Math.ceil(notices.length/PAGE_SIZE),page+1);render();});
$('closeNotification')?.addEventListener('click',()=>$('notificationDialog').close());
$('dialogCloseBottom')?.addEventListener('click',()=>$('notificationDialog').close());
$('dialogDelete')?.addEventListener('click',()=>{if(activeNotice&&!activeNotice.isAnnouncement)deleteOne(activeNotice);});
document.addEventListener('DOMContentLoaded',async()=>{
  try{await init();currentUser=await user();if(!currentUser||!client)throw new Error('Sesi login tidak tersedia.');await load();}
  catch(error){console.error('[BEARN notifications]',error);empty($('notificationList'),error.message||'Notifikasi gagal dimuat. Periksa migrasi database.');}
});
