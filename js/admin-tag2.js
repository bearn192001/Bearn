import { init, client, user, logout } from '/js/core.js';
const $ = id => document.getElementById(id);
let communityTasks = [];
const platformOptions = [
  ['whatsapp', 'WhatsApp'], ['telegram', 'Telegram'], ['facebook', 'Facebook'],
  ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['x', 'X'], ['other', 'Lainnya']
];
function say(text, error=false){const el=$('adminMessage');el.hidden=!text;el.textContent=text;el.classList.toggle('is-error',error);}
function makeId(){return globalThis.crypto?.randomUUID?.() || `community-${Date.now()}-${Math.random().toString(36).slice(2,9)}`;}
function renderTasks(){
 const host=$('extraTasks');host.replaceChildren();
 if(!communityTasks.length){const empty=document.createElement('p');empty.className='empty-tasks';empty.textContent='Belum ada tautan komunitas. Klik “Tambah tautan” untuk menambahkan WhatsApp, Telegram, Facebook, dan lainnya.';host.append(empty);return;}
 communityTasks.forEach((task,index)=>{
  const card=document.createElement('div');card.className='extra-task';
  const head=document.createElement('div');head.className='extra-task-head';const title=document.createElement('span');title.textContent=`Tautan komunitas ${index+1}`;
  const remove=document.createElement('button');remove.type='button';remove.className='remove-task';remove.textContent='Hapus';remove.addEventListener('click',()=>{communityTasks.splice(index,1);renderTasks();});head.append(title,remove);card.append(head);
  const platformWrap=document.createElement('label');platformWrap.textContent='Platform';const select=document.createElement('select');select.className='community-platform';platformOptions.forEach(([value,label])=>{const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);});select.value=platformOptions.some(x=>x[0]===task.platform)?task.platform:'other';select.addEventListener('change',()=>{task.platform=select.value;});platformWrap.append(select);card.append(platformWrap);
  const fields=[['Nama / judul tugas','title',task.title||'','text','Contoh: Gabung Grup Resmi BEARN'],['Keterangan','description',task.description||'','textarea','Contoh: Gabung komunitas resmi kami'],['Teks tombol','button',task.button||'Buka Tautan','text','Contoh: Gabung WhatsApp'],['URL tautan','url',task.url||'','url','https://...']];
  fields.forEach(([label,key,value,type,placeholder])=>{const wrap=document.createElement('label');wrap.textContent=label;const input=document.createElement(type==='textarea'?'textarea':'input');if(type!=='textarea')input.type=type;input.value=value;input.placeholder=placeholder;input.addEventListener('input',()=>{task[key]=input.value;});wrap.append(input);card.append(wrap);});host.append(card);
 });
}
async function boot(){
 await init();const current=await user();if(!current||!client)throw new Error('Sesi login tidak tersedia.');
 const {data:profile,error}=await client.from('profiles').select('role').eq('user_id',current.id).maybeSingle();if(error)throw error;
 if(profile?.role!=='admin'){$('accessDenied').hidden=false;say('');return;}
 const {data,error:loadError}=await client.from('auto_link_tag2_settings').select('*').eq('id',1).maybeSingle();if(loadError)throw loadError;
 $('adUrl').value=data?.ad_url||'';$('isActive').checked=data?.is_active!==false;
 communityTasks=Array.isArray(data?.extra_tasks)?data.extra_tasks.map((x,i)=>({...x,id:x.id||`extra-${i+1}`,platform:x.platform||'other'})):[];
 // Keep the former fixed WhatsApp setting visible/editable during migration.
 if(data?.whatsapp_url&&!communityTasks.some(t=>t.platform==='whatsapp')){communityTasks.unshift({id:'whatsapp',platform:'whatsapp',title:'Gabung Grup Resmi WhatsApp',description:'Gabung grup atau saluran resmi BEARN.',button:'Gabung WhatsApp',url:data.whatsapp_url});}
 renderTasks();$('adminContent').hidden=false;say('');
}
$('addTask')?.addEventListener('click',()=>{communityTasks.push({id:makeId(),platform:'whatsapp',title:'',description:'',button:'Buka Tautan',url:''});renderTasks();});
$('saveSettings')?.addEventListener('click',async()=>{
 const adUrl=$('adUrl').value.trim();
 const valid=value=>{if(!value)return false;try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)}catch{return false}};
 if(adUrl&&!valid(adUrl)){say('URL iklan tidak valid. Gunakan tautan http:// atau https://.',true);return;}
 if(communityTasks.some(t=>!String(t.title||'').trim()||!valid(String(t.url||'').trim()))){say('Setiap tautan komunitas harus memiliki judul dan URL http:// atau https:// yang valid.',true);return;}
 const btn=$('saveSettings');btn.disabled=true;say('Menyimpan pengaturan…');
 try{
  const payload={id:1,ad_url:adUrl,whatsapp_url:communityTasks.find(t=>t.platform==='whatsapp')?.url||'',extra_tasks:communityTasks.map(t=>({id:t.id,platform:t.platform||'other',title:String(t.title).trim(),description:String(t.description||'').trim(),button:String(t.button||'Buka Tautan').trim(),url:String(t.url).trim()})),is_active:$('isActive').checked,updated_at:new Date().toISOString()};
  const {error}=await client.from('auto_link_tag2_settings').upsert(payload,{onConflict:'id'});if(error)throw error;say('Pengaturan Tag 2 berhasil disimpan.');
 }catch(error){say(error.message||'Gagal menyimpan pengaturan.',true);}finally{btn.disabled=false;}
});
$('adminLogout')?.addEventListener('click',logout);
document.addEventListener('DOMContentLoaded',async()=>{try{await boot()}catch(error){console.error('[BEARN admin Tag 2]',error);say(error.message||'Panel admin gagal dimuat.',true)}});
