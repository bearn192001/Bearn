import {loadComponents} from '/components/components.js';
import {SUPABASE_URL,SUPABASE_ANON_KEY} from '/js/config.js';
import {initLoginAnnouncement} from '/js/login-announcement.js';
let client = (window.supabase?.createClient && SUPABASE_URL && SUPABASE_ANON_KEY)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

let deviceHeartbeatStarted = false;
function bearnDeviceKey(userId){
  const keyName=`bearn_device_key_${userId}`;
  let key=localStorage.getItem(keyName);
  if(!key){if(crypto.randomUUID) key=crypto.randomUUID(); else {const b=new Uint8Array(16);crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;key=[...b].map((x,i)=>`${[4,6,8,10].includes(i)?'-':''}${x.toString(16).padStart(2,'0')}`).join('');}localStorage.setItem(keyName,key);}
  return key;
}
function bearnDeviceName(){
  const ua=navigator.userAgent||'';
  let device='Perangkat';
  if(/iPhone/i.test(ua)) device='iPhone';
  else if(/iPad/i.test(ua)) device='iPad';
  else if(/Android/i.test(ua)){
    const m=ua.match(/;\s*([^;)]+)\s*Build\//i);
    device=m?.[1]?.replace(/^Linux;\s*/i,'').trim()||'Android';
    if(/SM-/i.test(device)) device+=' (Samsung)';
  } else if(/Macintosh/i.test(ua)) device='Mac';
  else if(/Windows/i.test(ua)) device='PC Windows';
  else if(/CrOS/i.test(ua)) device='Chromebook';
  const browser=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/Chrome\//.test(ua)?'Chrome':/Safari\//.test(ua)?'Safari':'Browser';
  return `${device} · ${browser}`;
}
async function initDeviceSession(authUser){
  if(!client||!authUser||deviceHeartbeatStarted)return;
  deviceHeartbeatStarted=true;
  let deviceKey;
  try{
    deviceKey=bearnDeviceKey(authUser.id);
    const deviceName=bearnDeviceName();
    let {data:registered,error}=await client.rpc('bearn_register_my_device',{p_device_key:deviceKey,p_device_name:deviceName,p_user_agent:navigator.userAgent||''});
    if(error) throw error;
    // A device key may have been revoked earlier. The SQL function refuses to
    // reactivate revoked rows; issue a fresh key and register once instead.
    if(registered===false){
      try { localStorage.removeItem(`bearn_device_key_${authUser.id}`); } catch {}
      deviceKey=bearnDeviceKey(authUser.id);
      const retry=await client.rpc('bearn_register_my_device',{p_device_key:deviceKey,p_device_name:deviceName,p_user_agent:navigator.userAgent||''});
      if(retry.error) throw retry.error;
      registered=retry.data;
      if(registered===false) throw new Error('Perangkat ini masih ditolak oleh sistem sesi.');
    }
    const {data:sessionData}=await client.auth.getSession();
    const accessToken=sessionData?.session?.access_token;
    if(accessToken){
      try{await fetch('/api/device-session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({accessToken,deviceKey,deviceName})});}catch(error){console.warn('[BEARN device IP]',error.message);}
    }
    const check=async()=>{
      const {data,error:checkError}=await client.rpc('bearn_touch_my_device',{p_device_key:deviceKey});
      if(checkError){console.warn('[BEARN device heartbeat]',checkError.message);return;}
      if(data===false){
        await client.auth.signOut({scope:'local'});
        location.href='/login.html?device=revoked';
      }
    };
    setInterval(check,30000);
  }catch(error){console.warn('[BEARN device registry]',error.message);}
}

export async function init(){
  // Supabase must be ready before optional navbar/footer requests. Auth forms
  // can be submitted while those components are still loading or unavailable.
  if (!client && window.supabase?.createClient && SUPABASE_URL && SUPABASE_ANON_KEY) {
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  }
  await loadComponents();
  window.BEARN={client,logout};
  document.querySelectorAll('[data-year]').forEach(x=>x.textContent=new Date().getFullYear());

  let user=null;
  if(client){
    const {data,error}=await client.auth.getUser();
    if(error) console.warn('[BEARN auth]',error.message);
    user=data?.user||null;
  }

  const isLoggedIn=!!user;
  if(isLoggedIn && client){
    try{
      const {data:accountProfile,error:accountError}=await client.from('profiles')
        .select('account_status').eq('user_id',user.id).maybeSingle();
      if(accountError) throw accountError;
      if(accountProfile?.account_status && accountProfile.account_status!=='active'){
        await client.auth.signOut({scope:'local'});
        location.href='/login.html?account='+encodeURIComponent(accountProfile.account_status);
        return;
      }
    }catch(error){
      // Keep the page usable during transient profile-read failures;
      // admin actions are still authorized by database-side RPC checks.
      console.warn('[BEARN account status]',error.message);
    }
  }
  if(isLoggedIn) await initDeviceSession(user);
  const adminLink=document.getElementById('navAdminLink');
  if(adminLink) adminLink.hidden=true;
  if(isLoggedIn && client){
    try{
      const {data:profile,error:profileError}=await client.from('profiles').select('role').eq('user_id',user.id).maybeSingle();
      if(profileError) throw profileError;
      if(adminLink) adminLink.hidden=profile?.role!=='admin';
    }catch(error){
      // Fail closed: never expose the admin menu if the role cannot be verified.
      if(adminLink) adminLink.hidden=true;
      console.warn('[BEARN profile role]',error.message);
    }
    try{
      const {data:unreadData,error}=await client.rpc('get_my_unread_notification_count');
      if(error) throw error;
      const unread=Math.max(0,Number(unreadData||0));
      const badge=document.getElementById('navNotificationCount');
      if(badge){badge.hidden=unread===0;badge.textContent=unread>999?'999+':String(unread);}
      const dot=document.getElementById('menuNotificationDot');
      if(dot) dot.hidden=unread===0;
      const toggle=document.getElementById('menuToggle');
      if(toggle) toggle.setAttribute('aria-label',unread?`Buka menu, ${unread} notifikasi belum dibaca`:'Buka menu');
    }catch(error){console.warn('[BEARN notifications badge]',error.message);}
  }
  if(isLoggedIn && client) await initLoginAnnouncement(client, user);

  const guestMenu=document.querySelector('[data-guest-only]');
  const memberMenu=document.querySelector('[data-member-only]');
  const balanceWrap=document.getElementById('navBalanceWrap');
  if(guestMenu) guestMenu.hidden=isLoggedIn;
  if(memberMenu) memberMenu.hidden=!isLoggedIn;
  if(balanceWrap) balanceWrap.hidden=!isLoggedIn;

  if(isLoggedIn){
    const balance=document.getElementById('navBalance');
    if(balance&&client){
      const {data:w,error}=await client.from('wallet_accounts')
        .select('topup_balance,earning_balance')
        .eq('user_id',user.id).maybeSingle();
      if(error) console.warn('[BEARN wallet]',error.message);
      balance.textContent=money(Number(w?.topup_balance||0)+Number(w?.earning_balance||0));
    }
  }

  if(document.body.dataset.auth==='required'&&!isLoggedIn
    &&!location.pathname.endsWith('/login.html')
    &&!location.pathname.endsWith('/register.html')){
    location.href='/login.html';
  }
}
export async function logout(){
  if(client) await client.auth.signOut();
  location.href='/login.html';
}
export const money=n=>'Rp'+Number(n||0).toLocaleString('id-ID');
export const el=id=>document.getElementById(id);
export function toast(msg){
  let t=el('toast');
  if(!t){t=document.createElement('div');t.id='toast';t.className='toast';document.body.append(t);}
  t.textContent=msg;
  setTimeout(()=>t.remove(),3000);
}
export async function user(){
  if(!client)return null;
  const {data}=await client.auth.getUser();
  return data?.user||null;
}
export {client};
