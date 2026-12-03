import { init, client, user, logout, money } from '/js/core.js';
const $=id=>document.getElementById(id);let rows=[];
function message(text,error=false){const n=$('paymentAdminMessage');n.hidden=!text;n.textContent=text||'';n.classList.toggle('is-error',error);}
function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function statusMeta(status){return status==='approved'?['Disetujui','paid','fa-circle-check']:status==='rejected'?['Ditolak','rejected','fa-circle-xmark']:['Menunggu','pending','fa-clock'];}
function render(){const host=$('paymentRequestQueue'),filter=$('paymentRequestFilter').value;host.replaceChildren();const list=filter==='all'?rows:rows.filter(x=>x.status===filter);
  if(!list.length){host.append(node('div','queue-empty','Belum ada pengajuan pada status ini.'));return;}
  list.forEach(row=>{
    const card=node('article','payment-request-card'),head=node('div','request-card-head'),person=node('div','member-info');person.append(node('strong','',row.full_name||'Nama tidak tersedia'),node('small','',`@${row.username||'—'} · ${row.email||'—'}`));
    const [label,cls,icon]=statusMeta(row.status),badge=node('span',`status-badge ${cls}`);badge.append(node('i',`fa-solid ${icon}`),document.createTextNode(` ${label}`));head.append(person,badge);card.append(head);
    const date=row.created_at?new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(new Date(row.created_at)):'Tanggal tidak tersedia';
    const meta=node('div','payment-request-meta');meta.append(node('span','',`Diajukan ${date}`),node('span','',`VIP: ${row.vip_active?'Aktif':'Belum aktif'}`),node('span','',`Withdraw berhasil: ${row.has_paid_withdraw?'Sudah ada':'Belum ada'}`));card.append(meta);
    const reason=node('div','request-reason');reason.append(node('b','','Alasan pengajuan'),node('p','',row.reason||'—'));card.append(reason);
    if(row.admin_note)card.append(node('p','admin-note',`Catatan admin: ${row.admin_note}`));
    if(row.status==='pending'){
      const actions=node('div','withdraw-actions');const approve=node('button','button button-success','Setujui');approve.type='button';approve.disabled=!(row.vip_active&&row.has_paid_withdraw);approve.title=approve.disabled?'Syarat VIP aktif dan withdraw berhasil belum terpenuhi':'';approve.addEventListener('click',()=>review(row,'approved'));
      const reject=node('button','button button-danger','Tolak');reject.type='button';reject.addEventListener('click',()=>review(row,'rejected'));actions.append(approve,reject);card.append(actions);
      if(approve.disabled)card.append(node('small','eligibility-warning','Belum bisa disetujui: member wajib VIP aktif dan memiliki minimal satu withdraw berstatus dibayar.'));
    }
    host.append(card);
  });
}
async function load(){message('Memuat daftar pengajuan…');const {data,error}=await client.rpc('admin_get_payment_link_access_requests',{p_status:'all',p_limit:300});if(error)throw error;rows=Array.isArray(data)?data:[];
  $('paymentCountPending').textContent=rows.filter(x=>x.status==='pending').length;$('paymentCountApproved').textContent=rows.filter(x=>x.status==='approved').length;$('paymentCountRejected').textContent=rows.filter(x=>x.status==='rejected').length;$('paymentCountAll').textContent=rows.length;render();message('');}
async function review(row,status){let note=null;if(status==='rejected'){note=window.prompt(`Masukkan alasan penolakan untuk @${row.username}:`);if(note===null)return;if(!note.trim()){message('Alasan penolakan wajib diisi.',true);return;}}else{note=window.prompt('Catatan untuk member (opsional):')||null;}
  const label=status==='approved'?'menyetujui':'menolak';if(!window.confirm(`Yakin ${label} pengajuan Payment Link dari @${row.username}?`))return;
  try{message('Menyimpan keputusan admin…');const {error}=await client.rpc('admin_review_payment_link_access',{p_request_id:row.id,p_status:status,p_admin_note:note});if(error)throw error;await load();message(status==='approved'?'Pengajuan disetujui. Notifikasi sudah dikirim ke member.':'Pengajuan ditolak. Notifikasi dan alasan sudah dikirim ke member.');}
  catch(error){message(error.message||'Keputusan gagal disimpan.',true);}
}
async function boot(){await init();const current=await user();if(!current||!client)throw new Error('Sesi admin tidak tersedia.');const {data:profile,error}=await client.from('profiles').select('role').eq('user_id',current.id).maybeSingle();if(error)throw error;if(profile?.role!=='admin'){$('paymentAdminDenied').hidden=false;$('paymentAdminContent').hidden=true;message('');return;}$('paymentAdminContent').hidden=false;await load();}
$('paymentRequestFilter')?.addEventListener('change',render);$('refreshPaymentRequests')?.addEventListener('click',()=>load().catch(e=>message(e.message,true)));$('adminLogout')?.addEventListener('click',logout);
document.addEventListener('DOMContentLoaded',()=>boot().catch(e=>message(e.message||'Panel admin gagal dimuat.',true)));
