import { json, readJson, sameOrigin } from '../_lib.js';

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ ok:false, message:'Origin tidak diizinkan.' },403);
  try {
    const body=await readJson(request);
    const token=String(body?.accessToken||'');
    const deviceKey=String(body?.deviceKey||'');
    const deviceName=String(body?.deviceName||'Perangkat').slice(0,120);
    const userAgent=(request.headers.get('user-agent')||'').slice(0,500);
    if(!token || token.length>5000 || !/^[0-9a-f-]{36}$/i.test(deviceKey)) return json({ok:false,message:'Identitas perangkat tidak valid.'},400);
    const base=String(env.SUPABASE_URL||'').replace(/\/+$/,'');
    const service=env.SUPABASE_SERVICE_ROLE_KEY;
    if(!base||!service) throw new Error('Server belum dikonfigurasi.');
    const verify=await fetch(`${base}/auth/v1/user`,{headers:{apikey:service,authorization:`Bearer ${token}`}});
    if(!verify.ok) return json({ok:false,message:'Sesi login tidak valid.'},401);
    const authUser=await verify.json();
    const ip=request.headers.get('cf-connecting-ip')||request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||null;
    const upsert=await fetch(`${base}/rest/v1/user_devices?on_conflict=user_id,device_key`,{
      method:'POST',
      headers:{apikey:service,authorization:`Bearer ${service}`,'content-type':'application/json',prefer:'resolution=merge-duplicates,return=minimal'},
      body:JSON.stringify({user_id:authUser.id,device_key:deviceKey,device_name:deviceName,user_agent:userAgent,ip_address:ip,last_seen:new Date().toISOString()})
    });
    if(!upsert.ok){const detail=await upsert.text();throw new Error(`Gagal menyimpan perangkat: ${detail.slice(0,300)}`);}
    return json({ok:true});
  } catch(error) {
    return json({ok:false,message:error.message||'Gagal mendaftarkan perangkat.'},400);
  }
}
