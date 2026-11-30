import { init, client, user, money, toast } from '/js/core.js';

const $ = id => document.getElementById(id);
const fmt = value => money(Math.max(0, Number(value || 0)));
const number = value => Math.max(0, Math.floor(Number(value || 0)));
const state = {
  user: null, balance: 0, balanceLoaded: false, configLoaded: false,
  config: {}, methods: [], selectedMethod: null, instantUsed: 0,
  manualUsed: 0, history: [], submitting: false
};

function setText(id, value) { const node = $(id); if (node) node.textContent = value; }
function setDisabled(id, disabled) { const node = $(id); if (node) node.disabled = !!disabled; }
function showLoadNotice(message = '', isError = false) {
  const node = $('withdrawLoadNotice');
  if (!node) return;
  node.hidden = !message;
  node.classList.toggle('is-error', !!isError);
  node.textContent = message;
  if (message && isError) {
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'withdraw-retry'; retry.textContent = 'Muat ulang';
    retry.addEventListener('click', () => loadData());
    node.append(' ', retry);
  }
}
function statusMeta(status) {
  const map = {
    pending: ['Menunggu', 'status-pending', 'fa-clock'],
    processing: ['Sedang diproses', 'status-processing', 'fa-hourglass-half'],
    approved: ['Disetujui', 'status-processing', 'fa-hourglass-half'],
    paid: ['Sudah dibayar', 'status-paid', 'fa-circle-check'],
    returned: ['Dikembalikan', 'status-returned', 'fa-rotate-left'],
    rejected: ['Ditolak', 'status-rejected', 'fa-circle-xmark']
  };
  return map[status] || [status || '—', 'status-pending', 'fa-circle-question'];
}
function renderPayoutMethod() {
  const card = $('payoutCard'), empty = $('payoutEmpty');
  if (!state.methods.length) {
    state.selectedMethod = null;
    if (card) card.hidden = true;
    if (empty) empty.hidden = false;
    updateSubmitStates();
    return;
  }
  state.selectedMethod = state.methods.find(item => item.is_default) || state.methods[0];
  const method = state.selectedMethod, isWallet = method.method_type === 'ewallet';
  if (card) card.hidden = false;
  if (empty) empty.hidden = true;
  setText('payoutTypeLabel', isWallet ? 'E-WALLET' : 'BANK');
  setText('payoutProvider', method.provider || (isWallet ? 'E-Wallet' : 'Bank'));
  setText('payoutAccountName', `Atas nama ${method.account_name || '—'}`);
  setText('payoutAccountNumber', method.account_number || '—');
  const icon = $('payoutCardIcon');
  if (icon) icon.innerHTML = isWallet
    ? '<i class="fa-solid fa-mobile-screen-button" aria-hidden="true"></i>'
    : '<i class="fa-solid fa-building-columns" aria-hidden="true"></i>';
  updateSubmitStates();
}
function renderInstantLimit() {
  const limit = number(state.config.instant_daily_limit ?? 500000);
  const used = number(state.instantUsed), remaining = Math.max(0, limit - used);
  const percent = limit ? Math.min(100, used / limit * 100) : 0;
  setText('instantDailyUsage', `${fmt(used)} / ${fmt(limit)}`);
  setText('instantRemaining', `Sisa limit ${fmt(remaining)} hari ini`);
  const bar = $('instantProgress');
  if (bar) bar.style.width = `${percent}%`;
  const progress = bar?.parentElement;
  if (progress) { progress.setAttribute('aria-valuemax', String(limit)); progress.setAttribute('aria-valuenow', String(Math.min(limit, used))); }
  const balanceLabel = state.balanceLoaded ? `Saldo tersedia: ${fmt(state.balance)}` : 'Saldo belum berhasil dimuat';
  setText('instantBalanceHint', balanceLabel);
  setText('manualBalanceHint', balanceLabel);
  setText('manualCountHint', `${number(state.manualUsed)} dari ${number(state.config.manual_daily_limit ?? 5)} pengajuan hari ini`);
}
function updateSubmitStates() {
  const open = state.configLoaded && state.config.is_open === true;
  const ready = state.balanceLoaded && state.configLoaded && !!state.selectedMethod && !state.submitting;
  const instantAmount = number($('instantAmount')?.value), manualAmount = number($('manualAmount')?.value);
  setDisabled('instantSubmit', !(ready && open && instantAmount > 0 && $('instantTerms')?.checked));
  setDisabled('manualSubmit', !(ready && open && manualAmount > 0 && $('manualTerms')?.checked));
  const instantButton = $('instantSubmit'), manualButton = $('manualSubmit');
  if (!state.configLoaded) {
    if (instantButton) instantButton.textContent = 'Memuat pengaturan…';
    if (manualButton) manualButton.textContent = 'Memuat pengaturan…';
  } else if (!open) {
    if (instantButton) instantButton.innerHTML = '<span aria-hidden="true">🏖️</span> Withdraw sedang tutup';
    if (manualButton) manualButton.innerHTML = '<span aria-hidden="true">🏖️</span> Withdraw sedang tutup';
  } else {
    if (instantButton) instantButton.innerHTML = '<i class="fa-solid fa-bolt" aria-hidden="true"></i> Ajukan Withdraw Instan';
    if (manualButton) manualButton.innerHTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Ajukan Withdraw Manual';
  }
}
function renderHistory(rows) {
  const host = $('withdrawHistory');
  if (!host) return;
  host.replaceChildren();
  if (!rows?.length) { const empty=document.createElement('div'); empty.className='empty'; empty.textContent='Belum ada riwayat pengajuan withdraw.'; host.append(empty); return; }
  rows.forEach(row => {
    const [label, cls, iconName] = statusMeta(row.status);
    const instant = row.withdraw_type === 'instant';
    const item = document.createElement('article'); item.className = 'history-item';
    const top = document.createElement('div'); top.className = 'history-top';
    const title = document.createElement('div'); title.className = 'history-title';
    const kind = document.createElement('span'); kind.className = `method-tag ${instant ? 'method-instant' : 'method-manual'}`; kind.textContent = instant ? 'INSTAN' : 'MANUAL';
    const id = document.createElement('small'); id.textContent = `ID ${String(row.id || '').slice(0,8).toUpperCase()}`;
    title.append(kind,id);
    const status = document.createElement('span'); status.className = `status-tag ${cls}`;
    const statusIcon = document.createElement('i'); statusIcon.className = `fa-solid ${iconName}`; statusIcon.setAttribute('aria-hidden','true');
    status.append(statusIcon, document.createTextNode(` ${label}`)); top.append(title,status);
    const amount=document.createElement('div'); amount.className='history-amount'; amount.textContent=fmt(row.amount);
    const detail=document.createElement('div'); detail.className='history-details';
    const date=document.createElement('span'); date.textContent=row.created_at ? new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(new Date(row.created_at)) : 'Tanggal tidak tersedia';
    const destination=document.createElement('span'); destination.textContent=`${row.destination_type==='ewallet'?'E-Wallet':'Bank'} ${row.destination_provider||''} · ${row.destination_name||'—'} · ${row.destination_account||'—'}`;
    const net=document.createElement('span'); net.textContent=`Bersih ${fmt(row.net_amount ?? (number(row.amount)-number(row.provider_fee)-number(row.tax_amount)))}`;
    detail.append(date,destination,net); item.append(top,amount,detail);
    if (row.admin_note) { const note=document.createElement('p'); note.className='history-note'; note.textContent=`Catatan admin: ${row.admin_note}`; item.append(note); }
    host.append(item);
  });
}
async function loadData() {
  showLoadNotice('Memuat informasi withdraw…');
  setDisabled('instantSubmit', true); setDisabled('manualSubmit', true);
  try {
    const currentUser = await user();
    if (!client || !currentUser) throw new Error('Sesi login tidak tersedia. Silakan masuk kembali.');
    state.user = currentUser;
    // Settings RPC is the authoritative source for both the available balance and daily limits.
    const configResult = await client.rpc('get_withdrawal_config');
    if (configResult.error) throw configResult.error;
    state.config = configResult.data || {};
    state.configLoaded = true;
    if (state.config.available_balance !== undefined && state.config.available_balance !== null) {
      state.balance = number(state.config.available_balance); state.balanceLoaded = true;
    } else {
      const walletResult = await client.from('wallet_accounts').select('earning_balance').eq('user_id',currentUser.id).maybeSingle();
      if (walletResult.error) throw walletResult.error;
      state.balance = number(walletResult.data?.earning_balance); state.balanceLoaded = true;
    }
    state.instantUsed = number(state.config.instant_daily_used);
    state.manualUsed = number(state.config.manual_daily_used);

    const [methodsResult, historyResult, usageResult] = await Promise.allSettled([
      client.from('payout_methods').select('id,method_type,provider,account_name,account_number,is_default').eq('user_id',currentUser.id).eq('is_active',true).order('is_default',{ascending:false}).order('created_at',{ascending:false}),
      client.from('withdraw_requests').select('id,withdraw_type,amount,provider_fee,tax_amount,net_amount,destination_provider,destination_type,destination_name,destination_account,status,admin_note,created_at').eq('user_id',currentUser.id).order('created_at',{ascending:false}).limit(20),
      client.rpc('get_my_withdraw_usage')
    ]);
    const warnings=[];
    if (methodsResult.status==='fulfilled' && !methodsResult.value.error) state.methods=methodsResult.value.data||[];
    else { state.methods=[]; warnings.push('rekening tujuan'); }
    if (historyResult.status==='fulfilled' && !historyResult.value.error) { state.history=historyResult.value.data||[]; renderHistory(state.history); }
    else { warnings.push('riwayat withdraw'); const host=$('withdrawHistory'); if(host) host.textContent='Riwayat belum dapat dimuat.'; }
    if (usageResult.status==='fulfilled' && !usageResult.value.error) {
      state.instantUsed=number(usageResult.value.data?.instant_amount ?? state.instantUsed);
      state.manualUsed=number(usageResult.value.data?.manual_count ?? state.manualUsed);
    } else warnings.push('ringkasan limit');
    renderPayoutMethod(); renderInstantLimit(); updateSubmitStates();
    showLoadNotice(warnings.length ? `Saldo berhasil dimuat, tetapi ${warnings.join(', ')} belum berhasil dimuat. Periksa izin tabel terkait.` : '');
    if (!state.balanceLoaded) throw new Error('Saldo belum dapat diverifikasi. Pengajuan withdraw dinonaktifkan.');
  } catch(error) {
    state.configLoaded = state.configLoaded && !!state.config;
    state.balanceLoaded = false;
    renderInstantLimit(); updateSubmitStates();
    showLoadNotice(error.message || 'Data withdraw gagal dimuat. Silakan coba lagi.', true);
    console.error('[BEARN withdraw load]',error);
  }
}
function validateSubmission(method, amount) {
  if (!state.configLoaded || !state.balanceLoaded) { toast('Saldo dan pengaturan withdraw belum berhasil diverifikasi.'); return false; }
  if (state.config.is_open !== true) { toast(state.config.closed_reason || 'Withdraw sedang tutup.'); return false; }
  if (!state.selectedMethod) { toast('Tambahkan rekening bank atau e-wallet di Pengaturan terlebih dahulu.'); return false; }
  const instant = method === 'instant';
  const minimum = number(instant ? state.config.instant_minimum ?? 50000 : state.config.manual_minimum ?? 100000);
  if (amount < minimum) { toast(`Minimal withdraw ${instant?'instan':'manual'} adalah ${fmt(minimum)}.`); return false; }
  if (instant) {
    const limit=number(state.config.instant_daily_limit??500000), remaining=Math.max(0,limit-number(state.instantUsed));
    if (amount>remaining) { toast(`Nominal melebihi sisa limit withdraw instan hari ini (${fmt(remaining)}).`); return false; }
  } else if (number(state.manualUsed)>=number(state.config.manual_daily_limit??5)) {
    toast(`Batas ${number(state.config.manual_daily_limit??5)} pengajuan withdraw manual hari ini sudah tercapai.`); return false;
  }
  if (amount > state.balance) { toast(`Saldo tidak mencukupi. Kekurangan saldo ${fmt(amount-state.balance)}.`); return false; }
  const fee=number(instant?state.config.instant_fee??13000:state.config.manual_fee??10000), tax=number(state.config.tax_amount);
  if (amount<=fee+tax) { toast('Nominal withdraw harus lebih besar daripada total fee dan pajak.'); return false; }
  if (!$(instant?'instantTerms':'manualTerms')?.checked) { toast('Centang persetujuan ketentuan withdraw terlebih dahulu.'); return false; }
  return true;
}
async function submitWithdraw(method, form) {
  const amount=number(new FormData(form).get('amount'));
  if(!validateSubmission(method,amount)) return;
  const instant=method==='instant', fee=number(instant?state.config.instant_fee??13000:state.config.manual_fee??10000), tax=number(state.config.tax_amount), net=amount-fee-tax;
  const label=instant?'Withdraw Instan':'Withdraw Manual';
  const destination=`${state.selectedMethod.provider} · ${state.selectedMethod.account_name} · ${state.selectedMethod.account_number}`;
  if(!window.confirm(`${label}\nNominal: ${fmt(amount)}\nFee: ${fmt(fee)}\nPajak: ${fmt(tax)}\nDana bersih: ${fmt(net)}\nTujuan: ${destination}\n\nLanjutkan pengajuan?`)) return;
  state.submitting=true; updateSubmitStates();
  try {
    const {data,error}=await client.rpc('submit_withdraw_request',{p_withdraw_type:method,p_amount:amount,p_payout_method_id:state.selectedMethod.id,p_terms_accepted:true});
    if(error) throw error;
    toast(`${label} berhasil diajukan. ID: ${String(data?.id||'').slice(0,8).toUpperCase()}`);
    form.reset(); document.querySelectorAll('[data-amount]').forEach(button=>button.classList.remove('is-selected'));
    await loadData();
  } catch(error) { console.error('[BEARN withdraw submit]',error); toast(error.message||'Pengajuan withdraw gagal. Silakan coba kembali.'); }
  finally { state.submitting=false; updateSubmitStates(); }
}
$('instantAmount')?.addEventListener('input',updateSubmitStates);
$('manualAmount')?.addEventListener('input',updateSubmitStates);
$('instantTerms')?.addEventListener('change',updateSubmitStates);
$('manualTerms')?.addEventListener('change',updateSubmitStates);
document.querySelectorAll('[data-amount]').forEach(button=>button.addEventListener('click',()=>{
  $('instantAmount').value=button.dataset.amount;
  document.querySelectorAll('[data-amount]').forEach(item=>item.classList.toggle('is-selected',item===button)); updateSubmitStates();
}));
$('useAllBalance')?.addEventListener('click',()=>{ $('manualAmount').value=String(state.balance); updateSubmitStates(); });
$('instantWithdrawForm')?.addEventListener('submit',event=>{event.preventDefault();submitWithdraw('instant',event.currentTarget);});
$('manualWithdrawForm')?.addEventListener('submit',event=>{event.preventDefault();submitWithdraw('manual',event.currentTarget);});
document.addEventListener('DOMContentLoaded',async()=>{ try { await init(); await loadData(); } catch(error) { console.error('[BEARN withdraw init]',error); showLoadNotice(error.message||'Halaman withdraw gagal diinisialisasi.',true); } });
