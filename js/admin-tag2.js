import { init, client, user, logout } from '/js/core.js';
const $ = id => document.getElementById(id);
function say(text,error=false){const el=$('adminMessage');el.hidden=!text;el.textContent=text;el.classList.toggle('is-error',error);}
function validUrl(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)}catch{return false}}
async function boot(){
 await init();const current=await user();if(!current||!client)throw new Error('Sesi login tidak tersedia.');
 const {data:profile,error}=await client.from('profiles').select('role').eq('user_id',current.id).maybeSingle();if(error)throw error;
 if(profile?.role!=='admin'){$('accessDenied').hidden=false;say('');return;}
 const {data,error:loadError}=await client.from('auto_link_tag2_settings').select('*').eq('id',1).maybeSingle();if(loadError)throw loadError;
 const item=Array.isArray(data?.extra_tasks)?data.extra_tasks.find(x=>x&&x.url):null;
 $('sub4Platform').value=item?.platform||'telegram';$('sub4Url').value=item?.url||data?.whatsapp_url||'';$('sub4Title').value=item?.title||'Ikuti akun resmi BEARN';$('sub4Description').value=item?.description||'Buka halaman resmi BEARN, lalu kembali ke halaman ini.';$('isActive').checked=data?.is_active!==false;
 $('adminContent').hidden=false;say('');
}
$('saveSettings')?.addEventListener('click',async()=>{
 const url=$('sub4Url').value.trim();if(!validUrl(url)){say('Masukkan URL Sub4Unlock yang valid dengan awalan https:// atau http://.',true);return;}
 const btn=$('saveSettings');btn.disabled=true;say('Menyimpan pengaturan…');
 try{
  const task={id:'sub4unlock',platform:$('sub4Platform').value,title:$('sub4Title').value.trim()||'Ikuti akun resmi BEARN',description:$('sub4Description').value.trim()||'Buka halaman resmi BEARN, lalu kembali ke halaman ini.',button:'Buka & Lanjutkan',url};
  const payload={id:1,ad_url:'https://apiguinee.org/4/d4e06d5124363287acd3932856dc220a',whatsapp_url:'',extra_tasks:[task],is_active:$('isActive').checked,updated_at:new Date().toISOString()};
  const {error}=await client.from('auto_link_tag2_settings').upsert(payload,{onConflict:'id'});if(error)throw error;say('Pengaturan Sub4Unlock berhasil disimpan.');
 }catch(e){say(e.message||'Gagal menyimpan pengaturan.',true);}finally{btn.disabled=false;}
});
$('adminLogout')?.addEventListener('click',logout);
document.addEventListener('DOMContentLoaded',async()=>{try{await boot()}catch(e){console.error('[BEARN admin Tag 2]',e);say(e.message||'Panel admin gagal dimuat.',true)}});
