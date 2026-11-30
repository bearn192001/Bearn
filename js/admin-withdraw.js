import { init, client, user, money, logout, toast } from '/js/core.js';

const $ = id => document.getElementById(id);
const fmt = value => money(Number(value || 0));
let allRows = [];

function message(text, error = false) {
  const node = $('adminMessage');
  if (!node) return;
  node.hidden = !text;
  node.classList.toggle('is-error', error);
  node.textContent = text;
}
function statusInfo(status) {
  const map = {
    pending: ['Menunggu', 'pending', 'fa-clock'],
    processing: ['Sedang diproses', 'processing', 'fa-hourglass-half'],
    approved: ['Disetujui', 'processing', 'fa-hourglass-half'],
    paid: ['Sudah dibayar', 'paid', 'fa-circle-check'],
    rejected: ['Ditolak', 'rejected', 'fa-circle-xmark'],
    returned: ['Dikembalikan', 'returned', 'fa-rotate-left']
  };
  return map[status] || [status || '—', 'pending', 'fa-circle-question'];
}
function safeText(value) { return String(value ?? '—'); }
function updateCounts(rows) {
  const count = status => rows.filter(row => row.status === status).length;
  $('countPending').textContent = count('pending');
  $('countProcessing').textContent = count('processing');
  $('countPaid').textContent = count('paid');
  $('countRejected').textContent = count('rejected');
}
function makeButton(label, className, action, disabled = false) {
  const button = document.createElement('button');
  button.type = 'button'; button.className = `button ${className}`; button.textContent = label;
  button.disabled = disabled; button.addEventListener('click', action);
  return button;
}
function renderRows() {
  const host = $('withdrawQueue');
  if (!host) return;
  const filter = $('statusFilter').value;
  const rows = filter === 'all' ? allRows : allRows.filter(row => row.status === filter);
  host.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('div'); empty.className = 'queue-empty';
    empty.textContent = 'Belum ada pengajuan pada status ini.'; host.append(empty); return;
  }
  rows.forEach(row => {
    const card = document.createElement('article'); card.className = 'withdraw-card';
    const head = document.createElement('div'); head.className = 'withdraw-card-head';
    const member = document.createElement('div'); member.className = 'member-info';
    const name = document.createElement('strong'); name.textContent = safeText(row.member_name);
    const username = document.createElement('small'); username.textContent = row.username ? `@${row.username}` : `ID ${String(row.user_id || '').slice(0,8)}`;
    member.append(name, username);
    const [label, statusClass, icon] = statusInfo(row.status);
    const badge = document.createElement('span'); badge.className = `status-badge ${statusClass}`;
    const badgeIcon = document.createElement('i'); badgeIcon.className = `fa-solid ${icon}`; badgeIcon.setAttribute('aria-hidden','true');
    badge.append(badgeIcon, document.createTextNode(` ${label}`)); head.append(member,badge);
    const amount = document.createElement('div'); amount.className = 'withdraw-card-amount'; amount.textContent = fmt(row.amount);
    const meta = document.createElement('div'); meta.className = 'withdraw-meta';
    const type = row.withdraw_type === 'instant' ? 'Withdraw Instan' : 'Withdraw Manual';
    const date = row.created_at ? new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(new Date(row.created_at)) : 'Tanggal tidak tersedia';
    [type, date, `Fee ${fmt(row.provider_fee)}`, `Pajak ${fmt(row.tax_amount)}`, `Diterima member ${fmt(row.net_amount)}`].forEach(text => {
      const span = document.createElement('span'); span.textContent = text; meta.append(span);
    });
    const destination = document.createElement('div'); destination.className = 'destination-box';
    const destinationTitle = document.createElement('b'); destinationTitle.textContent = `${row.destination_type === 'ewallet' ? 'E-Wallet' : 'Bank'} · ${safeText(row.destination_provider)}`;
    const accountName = document.createElement('span'); accountName.textContent = `Atas nama ${safeText(row.destination_name)}`;
    const accountNumber = document.createElement('span'); accountNumber.textContent = safeText(row.destination_account);
    destination.append(destinationTitle, accountName, accountNumber);
    card.append(head,amount,meta,destination);
    if (row.admin_note) {
      const note = document.createElement('p'); note.className = 'admin-note'; note.textContent = `Catatan admin: ${row.admin_note}`; card.append(note);
    }
    if (['pending','processing'].includes(row.status)) {
      const actions = document.createElement('div'); actions.className = 'withdraw-actions';
      actions.append(makeButton(row.status === 'processing' ? 'Sedang diproses' : 'Tandai diproses','button-light',() => updateStatus(row,'processing'),row.status === 'processing'));
      actions.append(makeButton('Setujui & tandai dibayar','button-success',() => updateStatus(row,'paid')));
      actions.append(makeButton('Tolak','button-danger',() => rejectRequest(row)));
      card.append(actions);
    }
    host.append(card);
  });
}
async function loadRequests() {
  message('Memuat daftar pengajuan…');
  const { data, error } = await client.rpc('admin_get_withdraw_requests', {
    p_status: null,
    p_limit: 250
  });
  if (error) throw error;
  allRows = Array.isArray(data) ? data : [];
  updateCounts(allRows); renderRows(); message('');
}
async function updateStatus(row, status, note = null) {
  const label = status === 'processing' ? 'menandai pengajuan sedang diproses' : 'menyetujui dan menandai withdraw sudah dibayar';
  if (!window.confirm(`Yakin ${label} untuk ${fmt(row.amount)} atas nama ${row.member_name}?`)) return;
  try {
    const { error } = await client.rpc('admin_update_withdraw_status', {
      p_request_id: row.id, p_status: status, p_admin_note: note
    });
    if (error) throw error;
    toast(status === 'paid' ? 'Withdraw berhasil ditandai sudah dibayar.' : 'Status withdraw diperbarui menjadi diproses.');
    await loadRequests();
  } catch (error) {
    console.error('[BEARN admin withdraw update]', error);
    message(error.message || 'Status withdraw gagal diperbarui.', true);
  }
}
async function rejectRequest(row) {
  const reason = window.prompt(`Masukkan alasan penolakan withdraw ${fmt(row.amount)} atas nama ${row.member_name}:`);
  if (reason === null) return;
  if (!reason.trim()) { toast('Alasan penolakan wajib diisi.'); return; }
  await updateStatus(row, 'rejected', reason.trim());
}
async function boot() {
  await init();
  const current = await user();
  if (!current || !client) throw new Error('Sesi login tidak tersedia.');
  const { data: profile, error } = await client.from('profiles').select('role').eq('user_id',current.id).maybeSingle();
  if (error) throw error;
  if (profile?.role !== 'admin') {
    $('accessDenied').hidden = false; $('adminContent').hidden = true; message(''); return;
  }
  $('adminContent').hidden = false;
  await loadRequests();
}
$('statusFilter')?.addEventListener('change', async () => {
  try { await loadRequests(); } catch (error) { message(error.message || 'Gagal memuat data.', true); }
});
$('refreshWithdrawals')?.addEventListener('click', async () => {
  try { await loadRequests(); } catch (error) { message(error.message || 'Gagal memuat data.', true); }
});
$('adminLogout')?.addEventListener('click', logout);
document.addEventListener('DOMContentLoaded', async () => {
  try { await boot(); }
  catch (error) { console.error('[BEARN admin withdraw]',error); message(error.message || 'Panel admin gagal dimuat.',true); }
});
