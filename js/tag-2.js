import { flowSlug, flowToken, flowRequest, guardFlowStage } from '/js/flow-session.js';
import { init, client } from '/js/core.js';

const $ = id => document.getElementById(id);
const AD_URL = 'https://apiguinee.org/4/d4e06d5124363287acd3932856dc220a';
const VIDEO_URL = '/assets/tag2-read-video.mp4';
const TASK_IDS = ['verify', 'read', 'sub4unlock'];
let completed = new Set();
let verifyOpened = false;
let sub4Pending = false;
let timerRunning = false;
let busy = false;
let sub4Url = '';
let watchedSeconds = 0;
let lastVideoTime = 0;
let sub4PageWasHidden = false;
let videoQualified = false;
let skipRunning = false;
let actionLoadingTimer = null;

function showActionLoading(text='Memproses…', duration=650) {
  const overlay=$('tag2ActionLoading'); if(!overlay)return;
  $('tag2ActionLoadingText').textContent=text; overlay.hidden=false;
  if(actionLoadingTimer)clearTimeout(actionLoadingTimer);
  if(duration>0)actionLoadingTimer=setTimeout(()=>{overlay.hidden=true;actionLoadingTimer=null;},duration);
}
function hideActionLoading() { if(actionLoadingTimer)clearTimeout(actionLoadingTimer);actionLoadingTimer=null;const overlay=$('tag2ActionLoading');if(overlay)overlay.hidden=true; }

function safeUrl(value) { try { const u = new URL(value, location.origin); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } }
function readState(slug) {
  try { const d = JSON.parse(sessionStorage.getItem(`bearn_tag2_tasks_${slug}`) || '{}'); return d && typeof d === 'object' ? d : {}; } catch { return {}; }
}
function saveState() {
  try { sessionStorage.setItem(`bearn_tag2_tasks_${flowSlug()}`, JSON.stringify({ completed: [...completed], verifyOpened })); } catch {}
}
function message(text, error=false, loading=false) {
  const node=$('tagMessage'); node.textContent=text; node.classList.toggle('is-error',error); node.classList.toggle('is-loading',loading);
}
function makeCard({id,number,title,description,button,disabled,onClick,status}) {
  const done=completed.has(id); const card=document.createElement('article'); card.className=`task-card${done?' is-done':''}${disabled?' is-locked':''}`;
  const top=document.createElement('div');top.className='task-card-top';
  const n=document.createElement('span');n.className='task-number';n.textContent=number;
  const copy=document.createElement('div');copy.className='task-copy';const h=document.createElement('h2');h.textContent=title;const p=document.createElement('p');p.textContent=description;copy.append(h,p);
  const tick=document.createElement('span');tick.className='task-tick';tick.textContent=done?'✓':'○';top.append(n,copy,tick);
  const actions=document.createElement('div');actions.className='task-actions';const b=document.createElement('button');b.type='button';b.className='task-open';b.textContent=done?'Tugas selesai':button;b.disabled=done||disabled||busy;b.addEventListener('click',onClick);
  const s=document.createElement('span');s.className='task-status';s.textContent=done?'Selesai':status;actions.append(b,s);card.append(top,actions);return card;
}
function render() {
  const host=$('taskList');host.replaceChildren();
  host.append(makeCard({id:'verify',number:'01',title:'Verify',description:'Klik tombol untuk membuka halaman sponsor. Setelah tab terbuka, klik Verify untuk memulai pemeriksaan 3 detik.',button:verifyOpened?'Verify':'Klik 2x to continue',disabled:false,status:verifyOpened?'Siap diverifikasi':'Langkah pertama',onClick:()=>verifyOpened?runVerify():openVerify()}));
  host.append(makeCard({id:'read',number:'02',title:'Read',description:'Tonton video setidaknya 10 detik atau tekan Lewati video. Setelah hitung mundur 5 detik, tombol Tutup akan muncul.',button:'View Iklan',disabled:!completed.has('verify'),status:completed.has('verify')?'Siap dibuka':'Selesaikan Verify terlebih dahulu',onClick:openRead}));
  host.append(makeCard({id:'sub4unlock',number:'03',title:'Sub4Unlock',description:'Buka akun atau kanal resmi yang diatur admin. Setelah kembali ke halaman ini, tekan tombol konfirmasi untuk pemeriksaan 5 detik.',button:'Buka & Lanjutkan',disabled:!completed.has('read')||!sub4Url,status:!completed.has('read')?'Selesaikan Read terlebih dahulu':(!sub4Url?'Admin belum mengatur tautan':'Buka tautan platform'),onClick:openSub4}));
  const count=completed.size, percent=Math.round(count/3*100);
  $('progressText').textContent=`${count} dari 3 tugas selesai`;$('progressPercent').textContent=`${percent}%`;$('progressFill').style.width=`${percent}%`;
  $('checkAll').disabled=count!==3||busy;
  $('checkDescription').textContent=count===3?'Semua tugas selesai. Klik Next untuk membuka tahap Final.':`Masih ada ${3-count} tugas yang perlu diselesaikan.`;
  ['stepVerify','stepRead','stepFinal'].forEach((id,i)=>$(id).classList.toggle('completed',i===0?completed.has('verify'):i===1?completed.has('read'):completed.has('sub4unlock')));
  $('stepVerify').classList.toggle('active',!completed.has('verify'));$('stepRead').classList.toggle('active',completed.has('verify')&&!completed.has('read'));$('stepFinal').classList.toggle('active',completed.has('read')&&!completed.has('sub4unlock'));
  $('lineOne').classList.toggle('done',completed.has('verify'));$('lineTwo').classList.toggle('done',completed.has('read'));
}
function markDone(id) { completed.add(id);saveState();render(); }
function openVerify() {
  if(verifyOpened||completed.has('verify'))return;
  showActionLoading('Membuka halaman sponsor…',0);
  // Do not pass noopener/noreferrer in window.open's feature string:
  // browsers may then return null even when the new tab was opened successfully.
  const tab=window.open(AD_URL,'_blank');
  if(!tab){hideActionLoading();message('Popup diblokir browser. Izinkan pop-up untuk bearn.my.id, lalu klik tombol lagi.',true);return;}
  try{tab.opener=null;}catch{}
  verifyOpened=true;saveState();render();setTimeout(hideActionLoading,550);message('Halaman sponsor sudah dibuka. Kembali ke Tag 2, lalu klik Verify untuk pemeriksaan 3 detik.');
}
async function runVerify() {
  if(timerRunning||completed.has('verify'))return;timerRunning=true;showActionLoading('Memverifikasi tugas…',0);
  for(let n=3;n>0;n--){message(`Memverifikasi… ${n} detik`,false,true);$('tag2ActionLoadingText').textContent=`Memverifikasi… ${n}`;await new Promise(r=>setTimeout(r,1000));}
  timerRunning=false;hideActionLoading();markDone('verify');message('Verify berhasil. Tugas Read sekarang terbuka.');
}
function openRead() {
  if(!completed.has('verify'))return;
  const modal=$('readModal'),video=$('readVideo'),close=$('readClose');
  video.pause();video.currentTime=0;videoQualified=false;watchedSeconds=0;lastVideoTime=0;skipRunning=false;close.hidden=true;$('readSkip').hidden=false;$('readSkip').disabled=false;$('readSkip').textContent='Lewati video';$('readSkipHint').textContent='atau tonton video sampai selesai';$('readVideoNote').textContent='Tonton video atau pilih Lewati video. Setelah 5 detik, tombol Tutup akan muncul.';$('readVideoLoading').hidden=false;modal.hidden=false;document.body.classList.add('tag2-modal-open');
  showActionLoading('Menyiapkan video…',900);
  video.play().catch(()=>{$('readVideoLoading').hidden=true;message('Tekan Play pada video untuk memulai pemutaran.',true);});
}
function closeRead() {
  if(!videoQualified)return;
  const video=$('readVideo');video.pause();$('readModal').hidden=true;document.body.classList.remove('tag2-modal-open');
  if(videoQualified){markDone('read');message('Read selesai. Tugas Sub4Unlock sekarang terbuka.');}
}
async function skipRead() {
  if(skipRunning||videoQualified)return;
  skipRunning=true;const button=$('readSkip');button.disabled=true;
  for(let n=5;n>0;n--){button.textContent=`Tunggu ${n} detik…`;message(`Menyiapkan tombol tutup video… ${n} detik`,false,true);await new Promise(r=>setTimeout(r,1000));}
  videoQualified=true;skipRunning=false;button.hidden=true;$('readSkipHint').textContent='';$('readClose').hidden=false;$('readClose').textContent='Tutup';$('readClose').setAttribute('aria-label','Tutup video dan selesaikan Read');$('readVideoNote').textContent='Kamu bisa menutup video sekarang.';message('Tombol Tutup sudah tersedia.');
}
function openSub4() {
  if(!completed.has('read')||!sub4Url)return;
  // Open from the click handler, then detach the opener after confirming success.
  const tab=window.open(sub4Url,'_blank');
  if(!tab){message('Popup diblokir browser. Izinkan pop-up untuk bearn.my.id, lalu coba lagi.',true);return;}
  try{tab.opener=null;}catch{}
  sub4Pending=true;sub4PageWasHidden=false;$('sub4Return').hidden=false;$('sub4Return').disabled=false;$('sub4Return').textContent='Jika pemeriksaan otomatis tidak berjalan, klik di sini';
  message('Selesaikan kunjungan di tab yang terbuka. Pemeriksaan 5 detik dimulai saat kamu kembali ke halaman ini. Jika tidak terdeteksi, tombol konfirmasi akan tersedia.');
}
async function confirmSub4Return() {
  if(!sub4Pending||timerRunning)return;timerRunning=true;$('sub4Return').disabled=true;
  for(let n=5;n>0;n--){message(`Memeriksa kunjungan… ${n} detik`,false,true);await new Promise(r=>setTimeout(r,1000));}
  timerRunning=false;sub4Pending=false;$('sub4Return').hidden=true;markDone('sub4unlock');message('Sub4Unlock selesai. Semua tugas sudah lengkap.');
}
async function boot() {
  await init();const slug=flowSlug();if(!await guardFlowStage(2,slug))return;
  if(!flowToken(slug))throw new Error('Sesi tidak ditemukan. Kembali ke halaman Go untuk memulai lagi.');
  if(!client)throw new Error('Koneksi BEARN belum siap.');
  const {data:config,error}=await client.from('auto_link_tag2_settings').select('extra_tasks,whatsapp_url,is_active').eq('id',1).maybeSingle();
  if(error)throw error;if(config?.is_active===false)throw new Error('Tugas Tag 2 sedang dinonaktifkan oleh admin.');
  const state=readState(slug);completed=new Set(Array.isArray(state.completed)?state.completed.filter(x=>TASK_IDS.includes(x)):[]);verifyOpened=!!state.verifyOpened;
  const list=Array.isArray(config?.extra_tasks)?config.extra_tasks:[];const target=list.find(x=>x&&safeUrl(x.url))||null;
  sub4Url=safeUrl(target?.url||config?.whatsapp_url||'');
  $('sub4Platform').textContent=target?.platform?`Platform tujuan: ${String(target.platform).toUpperCase()}`:'Platform tujuan diatur admin BEARN';
  if(!sub4Url)$('sub4AdminNotice').hidden=false;
  render();
}
$('readClose').addEventListener('click',closeRead);
$('readSkip').addEventListener('click',skipRead);
$('readVideo').addEventListener('playing',()=>{$('readVideoLoading').hidden=true;hideActionLoading();lastVideoTime=$('readVideo').currentTime;});
$('readVideo').addEventListener('waiting',()=>{$('readVideoLoading').hidden=false;});
$('readVideo').addEventListener('play',()=>{lastVideoTime=$('readVideo').currentTime;});
$('readVideo').addEventListener('click',()=>{location.href='/register.html';});
$('readVideo').addEventListener('timeupdate',()=>{const v=$('readVideo');const delta=v.currentTime-lastVideoTime;if(!v.paused&&delta>0&&delta<=1.5)watchedSeconds+=delta;lastVideoTime=v.currentTime;if(watchedSeconds>=10&&!videoQualified){videoQualified=true;$('readSkip').hidden=true;$('readSkipHint').textContent='';$('readClose').hidden=false;$('readClose').textContent='Tutup';$('readClose').setAttribute('aria-label','Tutup video dan selesaikan Read');$('readVideoNote').textContent='Durasi tonton terpenuhi. Kamu bisa menutup video sekarang.';}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&sub4Pending)sub4PageWasHidden=true;else if(document.visibilityState==='visible'&&sub4Pending&&sub4PageWasHidden){$('sub4Return').hidden=false;confirmSub4Return();}});
window.addEventListener('focus',()=>{if(sub4Pending&&sub4PageWasHidden){$('sub4Return').hidden=false;confirmSub4Return();}});
$('sub4Return').addEventListener('click',confirmSub4Return);
$('checkAll').addEventListener('click',async()=>{
  if(completed.size!==3||busy)return;const slug=flowSlug(),token=flowToken(slug);if(!token){message('Sesi tidak ditemukan. Mulai kembali dari halaman Go.',true);return;}
  busy=true;render();message('Menyimpan tahap 2…',false,true);
  try{await flowRequest('/api/flow-complete',{token,stage:2});message('Tahap 2 selesai. Membuka Tag 3…');location.href=`/tag-3.html?slug=${encodeURIComponent(slug)}`;}
  catch(e){busy=false;render();message(e.message||'Gagal menyimpan tahap 2.',true);}
});
document.addEventListener('DOMContentLoaded',async()=>{try{await boot();}catch(e){console.error('[BEARN Tag 2]',e);$('taskList').innerHTML='';message(e.message||'Tag 2 gagal dimuat.',true);}});
