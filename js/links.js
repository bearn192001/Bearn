import {client,user,money,toast} from '/js/core.js';

const PAGE_SIZE=10;
let allRows=[],currentFilter='all',pages={auto:1,payment:1},editing=null;
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slug=s=>encodeURIComponent(s||'');
const fmtDate=value=>{if(!value)return {date:'—',time:''};const d=new Date(value);return {date:d.toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}),time:d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})};};
const statusClass=s=>s==='Diblokir'?'blocked':s==='Dihapus'?'deleted':s==='Draft'?'draft':s==='Nonaktif'?'inactive':s==='Menunggu'?'pending':'active';
function getRows(kind){return allRows.filter(x=>x.kind===kind);}
function pagination(kind,total){const pagesCount=Math.max(1,Math.ceil(total/PAGE_SIZE));pages[kind]=Math.min(pages[kind]||1,pagesCount);if(total<=PAGE_SIZE)return '';const page=pages[kind];let html=`<div class="my-link-pagination"><button type="button" data-page="${kind}:${page-1}" ${page===1?'disabled':''} aria-label="Halaman sebelumnya">‹</button>`;for(let n=1;n<=pagesCount;n++){html+=`<button type="button" data-page="${kind}:${n}" ${n===page?'aria-current="page"':''}>${n}</button>`;}html+=`<button type="button" data-page="${kind}:${page+1}" ${page===pagesCount?'disabled':''} aria-label="Halaman berikutnya">›</button><span>${page} / ${pagesCount}</span></div>`;return html;}
function renderSection(kind){const rows=getRows(kind),page=pages[kind]||1,slice=rows.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE),isPayment=kind==='payment';const title=isPayment?'Payment Link':'AutoLink',icon=isPayment?'fa-credit-card':'fa-link',desc=isPayment?'Tautan pembayaran yang kamu buat':'Tautan konten dan akses yang kamu kelola';
 const headers=isPayment?'<th>Waktu / Jam</th><th>Judul</th><th>Harga</th><th>Terjual</th><th>Status</th><th>Aksi</th>':'<th>Waktu / Jam</th><th>Judul</th><th>Jenis</th><th>Status</th><th>Aksi</th>';
 const body=slice.map(x=>{const dt=fmtDate(x.created_at),kindLabel=isPayment?'':(x.access_mode==='paid_direct'?'Akses':'Gratis');const price=isPayment?`<td class="link-price">${money(x.price||0)}</td><td>${Number(x.sold||0).toLocaleString('id-ID')}</td>`:'';return `<tr><td><span class="link-time">${esc(dt.date)}<small>${esc(dt.time)}</small></span></td><td class="link-title-cell" title="${esc(x.title)}">${esc(x.title)}</td>${isPayment?price:`<td><span class="pill">${kindLabel}</span></td>`}<td><span class="link-status ${statusClass(x.status)}">${esc(x.status)}</span></td><td><div class="my-link-actions"><button type="button" data-copy="${x.kind}:${x.id}"><i class="fa-regular fa-copy"></i> Copy</button>${x.status!=='Dihapus'&&x.status!=='Diblokir'?`<button type="button" data-edit="${x.kind}:${x.id}"><i class="fa-regular fa-pen-to-square"></i> Edit</button><button type="button" class="delete-action" data-delete="${x.kind}:${x.id}"><i class="fa-regular fa-trash-can"></i> Hapus</button>`:''}</div></td></tr>`;}).join('');
 return `<section class="link-section ${kind}"><div class="link-section-head"><div class="link-section-title"><span class="link-section-icon"><i class="fa-solid ${icon}"></i></span><div><h3>${title}</h3><p>${desc}</p></div></div><span class="link-section-count">${rows.length} link</span></div><div class="link-table-wrap"><table class="link-table"><thead><tr>${headers}</tr></thead><tbody>${body||`<tr><td colspan="${isPayment?6:5}" class="empty">Belum ada ${title}.</td></tr>`}</tbody></table></div>${pagination(kind,rows.length)}</section>`;
}
function render(){const host=$('myLinksContent');if(!host)return;const rows=allRows.filter(x=>currentFilter==='all'||x.kind===currentFilter);$('myLinksCount').textContent=`${rows.length} link ditemukan · Maksimal ${PAGE_SIZE} link per halaman`;host.innerHTML=currentFilter==='all'?renderSection('auto')+renderSection('payment'):renderSection(currentFilter);host.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{const [kind,p]=b.dataset.page.split(':');pages[kind]=Number(p);render();});host.querySelectorAll('[data-copy]').forEach(b=>b.onclick=()=>copyLink(b.dataset.copy));host.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>openEdit(b.dataset.edit));host.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteLink(b.dataset.delete));}
async function copyLink(key){const [kind,id]=key.split(':');const row=allRows.find(x=>x.kind===kind&&x.id===id);if(!row)return;const url=location.origin+row.href;try{await navigator.clipboard.writeText(url);toast('Link berhasil disalin.');}catch{const t=document.createElement('textarea');t.value=url;document.body.append(t);t.select();document.execCommand('copy');t.remove();toast('Link berhasil disalin.');}}
function closeEditDialog(){
 const modal=$('linkEditDialog');
 if(!modal)return;
 modal.classList.remove('is-open');
 modal.hidden=true;
 document.body.classList.remove('link-edit-open');
 editing=null;
}
function openEdit(key){const [kind,id]=key.split(':');const row=allRows.find(x=>x.kind===kind&&x.id===id);if(!row)return;editing={kind,id};$('editLinkId').value=id;$('editLinkKind').value=kind;$('editLinkName').value=row.title||'';$('editLinkContent').value=kind==='auto'?(row.content_text||''):(row.description||'');$('editLinkPrice').value=row.price??'';$('editLinkType').value=row.access_mode==='paid_direct'?'paid_direct':'free_tags';$('editPriceField').hidden=kind!=='payment';$('editTypeField').hidden=kind!=='auto';$('editLinkTitle').textContent=kind==='payment'?'Edit Payment Link':'Edit AutoLink';$('editLinkMessage').textContent='';$('linkEditSave').disabled=false;const modal=$('linkEditDialog');
 modal.hidden=false;
 modal.classList.add('is-open');
 document.body.classList.add('link-edit-open');
 const first=modal.querySelector('#editLinkName');
 if(first) setTimeout(()=>first.focus(),30);}
async function saveEdit(event){event.preventDefault();if(!editing)return;const title=$('editLinkName').value.trim(),content=$('editLinkContent').value.trim(),kind=editing.kind,id=editing.id;if(!title||!content){$('editLinkMessage').textContent='Judul dan teks konten wajib diisi.';return;}const save=$('linkEditSave');save.disabled=true;save.textContent='Menyimpan…';try{let result;if(kind==='payment'){const price=Number($('editLinkPrice').value);if(!Number.isSafeInteger(price)||price<1000)throw new Error('Harga minimal Rp1.000.');result=await client.from('payment_links').update({title,description:content,price}).eq('id',id);}else{const access_mode=$('editLinkType').value;result=await client.from('auto_links').update({title,content_text:content,access_mode,updated_at:new Date().toISOString()}).eq('id',id);}if(result.error)throw result.error;toast('Link berhasil diperbarui.');closeEditDialog();await loadMyLinks(currentFilter);}catch(e){$('editLinkMessage').textContent=e.message||'Gagal memperbarui link.';}finally{save.disabled=false;save.textContent='Update';}}
async function deleteLink(key){const [kind,id]=key.split(':');if(!confirm('Hapus link ini? URL yang sudah dibagikan akan menampilkan pemberitahuan bahwa link telah dihapus. Riwayat transaksi tetap disimpan.'))return;try{const {error}=await client.rpc('bearn_owner_delete_link',{p_type:kind,p_link_id:id});if(error)throw error;toast('Link berhasil dihapus.');await loadMyLinks(currentFilter);}catch(e){toast(e.message||'Gagal menghapus link. Pastikan migrasi SQL 37 sudah dijalankan.');}}
export async function bindLinkForm(){}
export async function loadMyLinks(filter='all'){
 currentFilter=filter;const host=$('myLinksContent');if(!host)return;host.innerHTML='<div class="empty-state">Memuat link…</div>';
 const u=await user();if(!client||!u){host.innerHTML='<div class="empty-state">Login diperlukan.</div>';return;}
 const [a,p,sales]=await Promise.all([client.from('auto_links').select('id,title,slug,created_at,is_published,access_mode,price,content_text,destination_url,moderation_status').eq('user_id',u.id).order('created_at',{ascending:false}),client.from('payment_links').select('id,title,slug,price,description,destination_url,created_at,is_active,moderation_status').eq('user_id',u.id).order('created_at',{ascending:false}),client.rpc('get_my_link_sales')]);
 if(a.error||p.error){const e=a.error||p.error;host.innerHTML=`<div class="empty-state">Gagal memuat daftar link: ${esc(e.message)}</div>`;return;}
 const stats=sales.data||[];
 allRows=[...(a.data||[]).map(x=>{const st=stats.find(y=>y.link_type==='auto'&&y.link_id===x.id)||{};return {...x,kind:'auto',sold:Number(st.paid_count||0),status:x.moderation_status==='deleted'?'Dihapus':x.moderation_status==='blocked'?'Diblokir':x.is_published?'Aktif':'Draft',href:'/a/'+slug(x.slug)}}),...(p.data||[]).map(x=>{const st=stats.find(y=>y.link_type==='payment'&&y.link_id===x.id)||{};return {...x,kind:'payment',sold:Number(st.paid_count||0),status:x.moderation_status==='deleted'?'Dihapus':x.moderation_status==='blocked'?'Diblokir':x.is_active?'Aktif':'Nonaktif',href:'/p/'+slug(x.slug)}})];
 pages={auto:1,payment:1};$('myLinksSectionTitle').textContent=filter==='auto'?'Daftar AutoLink':filter==='payment'?'Daftar Payment Link':'Daftar Link';render();
}
$('linkEditForm')?.addEventListener('submit',saveEdit);
$('linkEditClose')?.addEventListener('click',closeEditDialog);
$('linkEditCancel')?.addEventListener('click',closeEditDialog);
$('linkEditDialog')?.addEventListener('click',event=>{if(event.target===$('linkEditDialog'))closeEditDialog();});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('linkEditDialog')?.hidden)closeEditDialog();});
