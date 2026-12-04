import { init, money, toast } from '/js/core.js';
import { slug } from '/js/flow-common.js';

const $ = id => document.getElementById(id);
let client, currentTitle = '', accountEmail = '';
const show = (id, visible) => { const node=$(id); if(node) node.hidden=!visible; };
const statusMessage = (id,text) => { const node=$(id); if(node) node.textContent=text||''; };
async function copyText(value){
  if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);return;}
  const temp=document.createElement('textarea');temp.value=value;temp.style.position='fixed';temp.style.opacity='0';document.body.append(temp);temp.select();
  const ok=document.execCommand('copy');temp.remove();if(!ok)throw new Error('Tidak dapat menyalin link pada perangkat ini.');
}
function shareTarget(platform,url,title){
  const u=encodeURIComponent(url),t=encodeURIComponent(`${title} — ${url}`);
  return ({facebook:`https://www.facebook.com/sharer/sharer.php?u=${u}`,whatsapp:`https://api.whatsapp.com/send?text=${t}`,telegram:`https://t.me/share/url?url=${u}&text=${encodeURIComponent(title)}`,x:`https://twitter.com/intent/tweet?url=${u}&text=${encodeURIComponent(title)}`,linkedin:`https://www.linkedin.com/sharing/share-offsite/?url=${u}`})[platform]||null;
}
function renderAccess(data){
  ['paymentAccessLoading','paymentLocked','paymentPending','paymentRejected','paymentCreateForm'].forEach(id=>show(id,false));
  if(data?.can_create){
    show('paymentCreateForm',true);
    const accessNote=$('paymentAccessMessage');
    if(accessNote) accessNote.textContent=data.vip_active&&data.has_paid_withdraw
      ? 'Akses otomatis aktif: status VIP aktif dan sudah memiliki minimal satu withdraw berhasil.'
      : data.vip_active
        ? 'Akses otomatis aktif karena status VIP kamu masih aktif.'
        : data.has_paid_withdraw
          ? 'Akses otomatis aktif karena kamu sudah memiliki minimal satu withdraw berhasil.'
          : 'Akses aktif berdasarkan persetujuan admin.';
    return;
  }
  if(data?.request_status==='pending'){show('paymentPending',true);return;}
  if(data?.request_status==='rejected'){
    $('paymentRejectReason').textContent=data.admin_note||'Tidak ada alasan yang dicantumkan admin.';
    show('paymentRejected',true);return;
  }
  show('paymentLocked',true);
  statusMessage('paymentAccessMessage','Akses otomatis tersedia jika akun memiliki VIP aktif ATAU sudah pernah withdraw minimal satu kali. Jika belum memenuhi keduanya, kamu bisa langsung mengajukan akses kepada admin tanpa harus membeli VIP atau melakukan withdraw.');
}
async function loadAccess(){
  show('paymentAccessLoading',true);
  const {data,error}=await client.rpc('get_my_payment_link_access');
  if(error)throw error;
  renderAccess(data||{});
}
function openRequest(){
  show('paymentRequestModal',true);statusMessage('paymentRequestMessage','');
  $('paymentRequestForm').reset();
  $('requestUsername').value=window.BEARN_PROFILE?.username||'';
  $('requestFullName').value=window.BEARN_PROFILE?.full_name||'';$('requestEmail').value=accountEmail;
}
async function submitRequest(event){
  event.preventDefault();const form=event.currentTarget,button=$('submitPaymentRequest'),d=new FormData(form);
  const payload={p_username:String(d.get('username')||'').trim(),p_email:String(d.get('email')||'').trim(),p_full_name:String(d.get('full_name')||'').trim(),p_reason:String(d.get('reason')||'').trim()};
  if(Object.values(payload).some(v=>!v)){statusMessage('paymentRequestMessage','Semua kolom wajib diisi.');return;}
  let destination_url=null;
  if(destinationRaw){
    try{const parsed=new URL(destinationRaw);if(!['http:','https:'].includes(parsed.protocol))throw new Error();destination_url=parsed.href;}
    catch{statusMessage('paymentCreateMessage','Link tujuan harus berupa URL HTTP atau HTTPS yang valid.');return;}
  }
  button.disabled=true;button.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> Mengirim…';
  try{const {error}=await client.rpc('submit_payment_link_access_request',payload);if(error)throw error;show('paymentRequestModal',false);await loadAccess();toast('Pengajuan Payment Link berhasil dikirim.');}
  catch(error){statusMessage('paymentRequestMessage',error.message||'Pengajuan gagal dikirim.');}
  finally{button.disabled=false;button.innerHTML='<i class="fa-solid fa-paper-plane"></i> Kirim Pengajuan';}
}
async function createLink(event){
  event.preventDefault();const form=event.currentTarget,button=$('createPaymentButton'),d=new FormData(form),title=String(d.get('title')||'').trim(),description=String(d.get('description')||'').trim(),destinationRaw=String(d.get('destination_url')||'').trim(),price=Number(d.get('price'));
  if(!title||!Number.isSafeInteger(price)||price<1000||price>1000000000){statusMessage('paymentCreateMessage','Judul wajib diisi dan nominal harus antara Rp1.000 hingga Rp1.000.000.000.');return;}
  let destination_url=null;
  if(destinationRaw){
    try{const parsed=new URL(destinationRaw);if(!['http:','https:'].includes(parsed.protocol))throw new Error();destination_url=parsed.href;}
    catch{statusMessage('paymentCreateMessage','Link tujuan harus berupa URL HTTP atau HTTPS yang valid.');return;}
  }
  button.disabled=true;button.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i> Membuat Payment Link…';
  try{
    const {data:userData,error:userError}=await client.auth.getUser();if(userError||!userData?.user)throw new Error('Sesi login tidak tersedia. Silakan login kembali.');
    const row={user_id:userData.user.id,title,description,destination_url,slug:slug(),price,is_active:true};let error=null;
    for(let attempt=0;attempt<8;attempt++){const result=await client.from('payment_links').insert(row);error=result.error;if(!error)break;if(error.code!=='23505')break;row.slug=slug();}
    if(error)throw error;
    currentTitle=title;$('createdPaymentUrl').value=`${location.origin}/p/${encodeURIComponent(row.slug)}`;
    show('createdPaymentResult',true);form.reset();statusMessage('paymentCreateMessage','');$('createdPaymentResult').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(error){statusMessage('paymentCreateMessage',error.message||'Payment Link gagal dibuat.');}
  finally{button.disabled=false;button.innerHTML='<i class="fa-solid fa-sparkles"></i> Create Payment Link';}
}

document.addEventListener('DOMContentLoaded',async()=>{
  try{
    await init();client=window.BEARN?.client;if(!client)throw new Error('Koneksi database belum tersedia.');
    const {data:userData}=await client.auth.getUser();
    if(userData?.user){accountEmail=userData.user.email||'';const {data:profile}=await client.from('profiles').select('username,full_name').eq('user_id',userData.user.id).maybeSingle();window.BEARN_PROFILE=profile||{};$('requestEmail').value=accountEmail;}
    await loadAccess();
  }catch(error){show('paymentAccessLoading',false);show('paymentLocked',true);statusMessage('paymentAccessMessage',error.message||'Akses Payment Link gagal diperiksa.');console.error('[BEARN payment link access]',error);}
  $('openPaymentRequest')?.addEventListener('click',openRequest);$('retryPaymentRequest')?.addEventListener('click',openRequest);
  $('closePaymentRequest')?.addEventListener('click',()=>show('paymentRequestModal',false));
  $('paymentRequestModal')?.addEventListener('click',e=>{if(e.target===$('paymentRequestModal'))show('paymentRequestModal',false);});
  $('paymentRequestForm')?.addEventListener('submit',submitRequest);$('paymentCreateForm')?.addEventListener('submit',createLink);
  $('copyPaymentUrl')?.addEventListener('click',async()=>{try{await copyText($('createdPaymentUrl').value);statusMessage('paymentShareMessage','Link berhasil disalin.');}catch(e){statusMessage('paymentShareMessage',e.message);}});
  document.querySelectorAll('[data-share]').forEach(button=>button.addEventListener('click',async()=>{
    const url=$('createdPaymentUrl').value,platform=button.dataset.share;
    try{
      if(platform==='instagram'||platform==='youtube'){await copyText(url);statusMessage('paymentShareMessage',`Link disalin. Tempelkan pada ${platform==='instagram'?'bio atau pesan Instagram':'deskripsi atau postingan YouTube'}.`);return;}
      if(platform==='native'&&navigator.share){await navigator.share({title:currentTitle,text:currentTitle,url});statusMessage('paymentShareMessage','Menu berbagi berhasil dibuka.');return;}
      const target=shareTarget(platform,url,currentTitle);if(target){window.open(target,'_blank','noopener,noreferrer');return;}
      await copyText(url);statusMessage('paymentShareMessage','Link berhasil disalin.');
    }catch(error){if(error.name!=='AbortError')statusMessage('paymentShareMessage',error.message||'Fitur berbagi tidak dapat dibuka.');}
  }));
  $('createAnotherPayment')?.addEventListener('click',()=>{show('createdPaymentResult',false);$('paymentCreateForm').reset();$('paymentCreateForm').scrollIntoView({behavior:'smooth'});});
});
