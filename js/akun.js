import { init, client, user, money, toast } from '/js/core.js';
const $ = id => document.getElementById(id);
const PAGE_LINKS = 7, PAGE_DEVICES = 3;
const BEARN_PUBLIC_ORIGIN = 'https://bearn.my.id';
const pageState = { auto: 1, payment: 1, devices: 1 };
let allDevices = [];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function relativeTime(value) {
  const ms=Date.now()-new Date(value).getTime();
  if (!Number.isFinite(ms)||ms<60000) return 'Baru saja aktif';
  const mins=Math.floor(ms/60000);
  if(mins<60)return `${mins} menit lalu`;
  const hrs=Math.floor(mins/60);
  if(hrs<24)return `${hrs} jam ${mins%60} menit lalu`;
  const days=Math.floor(hrs/24);
  return `${days} hari lalu`;
}
function dateTime(value) {
  if(!value) return 'Tanggal tidak tersedia';
  const date=new Date(value);
  if(!Number.isFinite(date.getTime())) return 'Tanggal tidak tersedia';
  return new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(date).replace(/\./g,':')+' WIB';
}
function deviceIsActive(d) { return !d.revoked && (Date.now()-new Date(d.last_seen).getTime()) < 120000; }
function pageControls(kind,total,page,size) {
  const pages=Math.ceil(total/size);
  if(pages<=1)return '';
  let buttons='';
  for(let i=1;i<=pages;i++) buttons+=`<button type="button" class="profile-page-btn" data-page-kind="${kind}" data-page="${i}" ${i===page?'aria-current="page"':''}>${i}</button>`;
  return `<nav class="profile-pagination" aria-label="Halaman ${kind}"><button type="button" class="profile-page-btn" data-page-kind="${kind}" data-page="${page-1}" ${page<=1?'disabled':''} aria-label="Halaman sebelumnya"><i class="fa-solid fa-chevron-left"></i></button>${buttons}<button type="button" class="profile-page-btn" data-page-kind="${kind}" data-page="${page+1}" ${page>=pages?'disabled':''} aria-label="Halaman berikutnya"><i class="fa-solid fa-chevron-right"></i></button><span class="profile-page-info">${page}/${pages}</span></nav>`;
}
function renderLinks(hostId, rows, kind) {
  const host=$(hostId);
  if(!rows?.length){host.innerHTML=`<div class="profile-empty">Belum ada ${kind==='auto'?'Auto Link':'Payment Link'}.</div>`;return;}
  const page=Math.min(pageState[kind],Math.max(1,Math.ceil(rows.length/PAGE_LINKS)));
  pageState[kind]=page;
  const shown=rows.slice((page-1)*PAGE_LINKS,page*PAGE_LINKS);
  host.innerHTML=shown.map(row=>{
    const url=`${BEARN_PUBLIC_ORIGIN}/${kind==='auto'?'a':'p'}/${encodeURIComponent(row.slug)}`;
    const metric=kind==='auto'?`<span><i class="fa-solid fa-eye"></i> ${Number(row.click_count||0).toLocaleString('id-ID')} View</span>`:`<span><i class="fa-solid fa-bag-shopping"></i> ${Number(row.sales_count||0).toLocaleString('id-ID')} Terjual</span>`;
    const status=kind==='auto'?(row.is_published?'Aktif':'Draft'):(row.is_active?'Aktif':'Nonaktif');
    return `<article class="profile-link-row">
      <span class="profile-link-icon"><i class="fa-solid ${kind==='auto'?'fa-link':'fa-credit-card'}"></i></span>
      <span class="profile-link-copy"><strong>${esc(row.title||'Tanpa judul')}</strong><span class="profile-link-url">${esc(url)}</span><small class="profile-link-date"><i class="fa-regular fa-calendar"></i> ${esc(dateTime(row.created_at))}</small><span class="profile-link-metrics">${metric}<span>${esc(status)}</span></span></span>
      <span class="profile-link-actions"><button type="button" class="profile-link-action" data-copy-url="${esc(url)}" title="Salin link" aria-label="Salin link"><i class="fa-regular fa-copy"></i></button><button type="button" class="profile-link-action" data-share-url="${esc(url)}" data-share-title="${esc(row.title||'BEARN Link')}" title="Bagikan link" aria-label="Bagikan link"><i class="fa-solid fa-share-nodes"></i></button></span>
    </article>`;
  }).join('')+pageControls(kind,rows.length,page,PAGE_LINKS);
}
async function loadProfile(u) {
  const [profile,wallet,withdraw,earnings,auto,payment] = await Promise.all([
    client.from('profiles').select('full_name,username').eq('user_id',u.id).maybeSingle(),
    client.from('wallet_accounts').select('topup_balance,earning_balance').eq('user_id',u.id).maybeSingle(),
    client.from('withdraw_requests').select('amount,net_amount').eq('user_id',u.id).eq('status','paid'),
    client.from('wallet_transactions').select('amount,reference_type').eq('user_id',u.id).eq('bucket','earning').eq('direction','credit').neq('reference_type','withdraw_refund'),
    client.from('auto_links').select('id,title,slug,is_published,click_count,created_at').eq('user_id',u.id).neq('moderation_status','deleted').order('created_at',{ascending:false}),
    client.from('payment_links').select('id,title,slug,is_active,created_at').eq('user_id',u.id).neq('moderation_status','deleted').order('created_at',{ascending:false})
  ]);
  for(const result of [profile,wallet,withdraw,earnings,auto,payment]) if(result.error) throw result.error;
  const p=profile.data||{}, w=wallet.data||{};
  const name=p.full_name||u.user_metadata?.full_name||p.username||u.email?.split('@')[0]||'Member';
  $('profileName').textContent=name;
  $('profileUsername').textContent=p.username?`@${p.username}`:'Belum diatur';
  $('profileEmail').textContent=u.email||'—';
  $('profileAvatar').textContent=(name.trim()[0]||'B').toUpperCase();
  $('profileCurrentBalance').textContent=money(Number(w.topup_balance||0)+Number(w.earning_balance||0));
  $('profileWithdrawTotal').textContent=money((withdraw.data||[]).reduce((sum,x)=>sum+Number(x.net_amount ?? x.amount ?? 0),0));
  $('profileEarningsTotal').textContent=money((earnings.data||[]).reduce((sum,x)=>sum+Number(x.amount||0),0));
  const payments=await Promise.all((payment.data||[]).map(async row=>{
    const {data,error}=await client.rpc('bearn_my_payment_link_sales',{p_link_id:row.id});
    if(error){console.warn('[BEARN payment link sales]',error.message);return {...row,sales_count:0};}
    return {...row,sales_count:Number(data||0)};
  }));
  window.profileAutoRows=auto.data||[]; window.profilePaymentRows=payments;
  renderLinks('profileAutoLinks',window.profileAutoRows,'auto');
  renderLinks('profilePaymentLinks',window.profilePaymentRows,'payment');
  await loadPayoutMethods(u);
}
async function loadPayoutMethods(u) {
  const host=$('profilePayoutMethods');
  const {data,error}=await client.from('payout_methods').select('id,method_type,provider,account_name,account_number,is_default').eq('user_id',u.id).eq('is_active',true).order('is_default',{ascending:false}).order('created_at',{ascending:false});
  if(error) throw error;
  const rows=data||[];
  if(!rows.length){host.innerHTML='<div class="profile-empty">Belum ada rekening bank atau e-wallet tersimpan. <a href="/pengaturan.html#bank-ewallet">Tambah rekening</a>.</div>';return;}
  host.innerHTML=rows.map(row=>{
    const number=String(row.account_number||'');
    const masked=number.length>4?`${'•'.repeat(Math.min(8,number.length-4))}${number.slice(-4)}`:number;
    return `<article class="profile-payout-method"><span class="profile-payout-icon"><i class="fa-solid ${row.method_type==='ewallet'?'fa-mobile-screen-button':'fa-building-columns'}"></i></span><span class="profile-payout-copy"><strong>${esc(row.provider)}</strong><span>${esc(row.account_name)} · ${esc(masked)}</span><small>${row.method_type==='ewallet'?'E-Wallet':'Rekening Bank'}</small></span>${row.is_default?'<span class="profile-payout-default">UTAMA</span>':''}</article>`;
  }).join('');
}
async function loadDevices() {
  const currentUser=await user();
  const deviceKey=localStorage.getItem(`bearn_device_key_${currentUser.id}`);
  const {data,error}=await client.rpc('bearn_list_my_devices',{p_device_key:deviceKey});
  if(error) throw error;
  let rows=Array.isArray(data)?data:[];
  const current=rows.find(d=>d.is_current);
  // Several browser sessions from the same network are represented by the current device only.
  if(current?.ip_address) rows=rows.filter(d=>d.is_current||!d.ip_address||d.ip_address!==current.ip_address);
  allDevices=rows;
  $('deviceCount').textContent=`${rows.length} perangkat`;
  renderDevices();
}
function renderDevices(){
  const host=$('profileDevices');
  if(!allDevices.length){host.innerHTML='<div class="profile-empty">Belum ada perangkat lain yang terdaftar.</div>';return;}
  const page=Math.min(pageState.devices,Math.max(1,Math.ceil(allDevices.length/PAGE_DEVICES)));
  pageState.devices=page;
  const shown=allDevices.slice((page-1)*PAGE_DEVICES,page*PAGE_DEVICES);
  host.innerHTML=shown.map(d=>`<article class="profile-device-row"><span class="device-icon"><i class="fa-solid ${/iPhone|iPad/i.test(d.device_name||'')?'fa-mobile-screen-button':/PC|Mac|Chromebook/i.test(d.device_name||'')?'fa-laptop':'fa-mobile-screen'}"></i></span><span class="device-copy"><strong>${esc(d.device_name||'Perangkat')}</strong><small>${d.is_current?'<b class="current-device">Perangkat ini · Aktif sekarang</b>':esc(relativeTime(d.last_seen))}</small>${d.ip_address?`<small>IP: ${esc(d.ip_address)}</small>`:''}</span><span class="device-status ${d.is_current||deviceIsActive(d)?'is-current':''}">${d.is_current?'Aktif':d.revoked?'Dikeluarkan':deviceIsActive(d)?'Aktif':'Tidak aktif'}</span>${!d.is_current?`<button type="button" class="device-remove" data-revoke-device="${esc(d.device_key)}" title="Hapus perangkat" aria-label="Hapus perangkat"><i class="fa-solid fa-trash"></i></button>`:''}</article>`).join('')+pageControls('devices',allDevices.length,page,PAGE_DEVICES);
}
document.addEventListener('click',async event=>{
  const pageButton=event.target.closest('[data-page-kind]');
  if(pageButton&&!pageButton.disabled){const kind=pageButton.dataset.pageKind;pageState[kind]=Number(pageButton.dataset.page)||1;if(kind==='devices')renderDevices();else renderLinks(kind==='auto'?'profileAutoLinks':'profilePaymentLinks',kind==='auto'?window.profileAutoRows:window.profilePaymentRows,kind);return;}
  const copyButton=event.target.closest('[data-copy-url]');
  if(copyButton){try{await navigator.clipboard.writeText(copyButton.dataset.copyUrl);toast('Link berhasil disalin.');}catch{toast('Tidak dapat menyalin link di perangkat ini.');}return;}
  const shareButton=event.target.closest('[data-share-url]');
  if(shareButton){const url=shareButton.dataset.shareUrl;try{if(navigator.share)await navigator.share({title:shareButton.dataset.shareTitle||'BEARN Link',url});else{await navigator.clipboard.writeText(url);toast('Link berhasil disalin untuk dibagikan.');}}catch(e){if(e.name!=='AbortError')toast('Gagal membagikan link.');}return;}
  const revokeButton=event.target.closest('[data-revoke-device]');
  if(revokeButton){if(!confirm('Hapus perangkat ini dari daftar login? Sesi perangkat tersebut akan ditandai untuk dikeluarkan.'))return;revokeButton.disabled=true;try{const activeUser=await user();
      const currentKey=localStorage.getItem(`bearn_device_key_${activeUser.id}`);
      const {error}=await client.rpc('bearn_revoke_my_device',{p_device_key:revokeButton.dataset.revokeDevice,p_current_device_key:currentKey});if(error)throw error;toast('Perangkat berhasil dikeluarkan.');await loadDevices();}catch(e){toast(e.message||'Gagal menghapus perangkat.');revokeButton.disabled=false;}}
});
async function loadProfileWithPagination(u){ await loadProfile(u); }
document.addEventListener('DOMContentLoaded',async()=>{
  await init();
  try {
    const u=await user(); if(!client||!u)throw new Error('Sesi login tidak ditemukan.');
    await loadProfileWithPagination(u);
    try { await loadDevices(); } catch(e) { console.warn('[BEARN devices]',e); $('profileDevices').innerHTML='<div class="profile-empty">Data perangkat belum tersedia. Pastikan migrasi perangkat terbaru sudah dijalankan.</div>'; }
  } catch(e) {
    console.error('[BEARN profile]',e);
    for(const id of ['profileName','profileUsername','profileEmail','profileCurrentBalance','profileWithdrawTotal','profileEarningsTotal']) $(id).textContent='Tidak dapat dimuat';
    toast(e.message||'Gagal memuat profil.');
  }
  $('logoutOtherDevices')?.addEventListener('click',async()=>{
    const btn=$('logoutOtherDevices');
    if(!confirm('Keluarkan akun dari semua perangkat lain? Perangkat yang sedang kamu gunakan tetap login.'))return;
    btn.disabled=true;
    try {
      const deviceKey=localStorage.getItem(`bearn_device_key_${(await user()).id}`);
      const {data,error}=await client.rpc('bearn_revoke_other_devices',{p_device_key:deviceKey});
      if(error)throw error;
      const {error:authError}=await client.auth.signOut({scope:'others'});
      if(authError) console.warn('[BEARN auth signout others]',authError.message);
      toast(`Permintaan logout perangkat lain berhasil. ${Number(data||0)} perangkat ditandai untuk dikeluarkan.`);
      await loadDevices();
    } catch(e){toast(e.message||'Gagal mengeluarkan perangkat lain.');}
    finally{btn.disabled=false;}
  });
  $('profileLogout')?.addEventListener('click',async()=>{try{await client.auth.signOut({scope:'local'});}finally{location.href='/index.html';}});
});
