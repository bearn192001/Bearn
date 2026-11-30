import { init, client, user, money, toast } from '/js/core.js';
const $ = id => document.getElementById(id);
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
function deviceIsActive(d) { return !d.revoked && (Date.now()-new Date(d.last_seen).getTime()) < 120000; }
function renderLinks(hostId, rows, kind) {
  const host=$(hostId);
  if(!rows?.length){host.innerHTML=`<div class="profile-empty">Belum ada ${kind==='auto'?'Auto Link':'Payment Link'}.</div>`;return;}
  host.innerHTML=rows.slice(0,5).map(row=>{
    const url=kind==='auto'?`/a/${encodeURIComponent(row.slug)}`:`/p/${encodeURIComponent(row.slug)}`;
    return `<a class="profile-link-row" href="${url}" target="_blank" rel="noopener"><span class="profile-link-icon"><i class="fa-solid ${kind==='auto'?'fa-link':'fa-credit-card'}"></i></span><span class="profile-link-copy"><strong>${esc(row.title)}</strong><small>${esc(row.slug)}</small></span><span class="profile-link-state">${kind==='auto'?(row.is_published?'Aktif':'Draft'):(row.is_active?'Aktif':'Nonaktif')}</span><i class="fa-solid fa-chevron-right profile-chevron"></i></a>`;
  }).join('')+(rows.length>5?`<a class="profile-more-link" href="/my-link.html?type=${kind}">＋ Lihat ${rows.length-5} link lainnya</a>`:'');
}
async function loadProfile(u) {
  const [profile,wallet,withdraw,earnings,auto,payment] = await Promise.all([
    client.from('profiles').select('full_name,username').eq('user_id',u.id).maybeSingle(),
    client.from('wallet_accounts').select('topup_balance,earning_balance').eq('user_id',u.id).maybeSingle(),
    client.from('withdraw_requests').select('amount,net_amount').eq('user_id',u.id).eq('status','paid'),
    client.from('wallet_transactions').select('amount,reference_type').eq('user_id',u.id).eq('bucket','earning').eq('direction','credit').neq('reference_type','withdraw_refund'),
    client.from('auto_links').select('id,title,slug,is_published,created_at').eq('user_id',u.id).order('created_at',{ascending:false}),
    client.from('payment_links').select('id,title,slug,is_active,price,created_at').eq('user_id',u.id).order('created_at',{ascending:false})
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
  renderLinks('profileAutoLinks',auto.data||[],'auto');
  renderLinks('profilePaymentLinks',payment.data||[],'payment');
}
async function loadDevices() {
  const deviceKey=localStorage.getItem(`bearn_device_key_${(await user()).id}`);
  const {data,error}=await client.rpc('bearn_list_my_devices',{p_device_key:deviceKey});
  if(error) throw error;
  const rows=Array.isArray(data)?data:[];
  $('deviceCount').textContent=`${rows.length} perangkat`;
  $('profileDevices').innerHTML=rows.length?rows.map(d=>`<article class="profile-device-row"><span class="device-icon"><i class="fa-solid ${/iPhone|iPad/i.test(d.device_name||'')?'fa-mobile-screen-button':/PC|Mac|Chromebook/i.test(d.device_name||'')?'fa-laptop':'fa-mobile-screen'}"></i></span><span class="device-copy"><strong>${esc(d.device_name||'Perangkat')}</strong><small>${d.is_current?'<b class="current-device">Perangkat ini · Aktif sekarang</b>':esc(relativeTime(d.last_seen))}</small><small>IP: ${esc(d.ip_address||'Tidak tersedia')}</small></span><span class="device-status ${d.is_current||deviceIsActive(d)?'is-current':''}">${d.is_current?'Aktif':d.revoked?'Dikeluarkan':deviceIsActive(d)?'Aktif':'Tidak aktif'}</span></article>`).join(''):'<div class="profile-empty">Belum ada data perangkat. Muat ulang halaman setelah migrasi perangkat dipasang.</div>';
}
document.addEventListener('DOMContentLoaded',async()=>{
  await init();
  try {
    const u=await user(); if(!client||!u)throw new Error('Sesi login tidak ditemukan.');
    await loadProfile(u);
    try { await loadDevices(); } catch(e) { console.warn('[BEARN devices]',e); $('profileDevices').innerHTML='<div class="profile-empty">Data perangkat belum tersedia. Jalankan migrasi SQL #24 terlebih dahulu.</div>'; }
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
      // Revoke refresh sessions in Supabase as an additional safeguard.
      const {error:authError}=await client.auth.signOut({scope:'others'});
      if(authError) console.warn('[BEARN auth signout others]',authError.message);
      toast(`Permintaan logout perangkat lain berhasil. ${Number(data||0)} perangkat ditandai untuk dikeluarkan.`);
      await loadDevices();
    } catch(e){toast(e.message||'Gagal mengeluarkan perangkat lain.');}
    finally{btn.disabled=false;}
  });
  $('profileLogout')?.addEventListener('click',async()=>{try{await client.auth.signOut({scope:'local'});}finally{location.href='/index.html';}});
});