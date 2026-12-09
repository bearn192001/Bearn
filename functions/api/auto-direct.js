import { json, rpc, getAutoLink, verifyAccessToken } from '../_lib.js';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderContent(content) {
  const safe = escapeHtml(content || '');
  const linked = safe.replace(/(?:https?:\/\/|www\.)[^\s<>]+/gi, raw => {
    const trailing = raw.match(/[),.!?;:]+$/)?.[0] || '';
    const label = trailing ? raw.slice(0, -trailing.length) : raw;
    const href = /^https?:\/\//i.test(label) ? label : `https://${label}`;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>${trailing}`;
  });
  return linked.replace(/\r?\n/g, '<br>');
}

function safeHttpUrl(value, fallback = '') {
  try {
    const url = new URL(String(value || ''), 'https://bearn.my.id');
    if (!['http:', 'https:'].includes(url.protocol)) return fallback;
    return url.origin === 'https://bearn.my.id' && String(value || '').startsWith('/') ? url.pathname + url.search + url.hash : url.href;
  } catch { return fallback; }
}

function socialMarkup(items) {
  const icons = { telegram: 'fa-brands fa-telegram', whatsapp: 'fa-brands fa-whatsapp', facebook: 'fa-brands fa-facebook', youtube: 'fa-brands fa-youtube', x: 'fa-brands fa-x-twitter' };
  const labels = { telegram: 'Telegram', whatsapp: 'WhatsApp', facebook: 'Facebook', youtube: 'YouTube', x: 'X' };
  if (!Array.isArray(items)) return '';
  return items.filter(item => item && item.enabled !== false && icons[item.platform] && safeHttpUrl(item.url))
    .map(item => `<a class="social-link" href="${escapeHtml(safeHttpUrl(item.url))}" target="_blank" rel="noopener noreferrer"><i class="${icons[item.platform]}" aria-hidden="true"></i><span>${escapeHtml(item.label || labels[item.platform])}</span></a>`).join('');
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const slug = String(url.searchParams.get('slug') || '').trim();
  const token = url.searchParams.get('token') || '';
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(slug) || !(await verifyAccessToken(env, token, slug))) return json({ ok: false, message: 'Token akses tidak valid atau sudah kedaluwarsa.' }, 403);

  try {
    const link = await getAutoLink(env, slug);
    if (!link) return json({ ok: false, message: 'Auto Link tidak ditemukan atau sudah tidak aktif.' }, 404);
    if (link.moderation_status === 'blocked') return json({ ok: false, message: link.moderation_note || 'Link ini diblokir oleh admin BEARN.' }, 403);
    if (link.moderation_status === 'deleted' || !link.is_published) return json({ ok: false, message: 'Auto Link tidak ditemukan atau sudah tidak aktif.' }, 404);
    if (link.access_mode !== 'instant') return json({ ok: false, message: 'Metode akses ini harus menyelesaikan tahapan Tag.' }, 403);
    const content = link.content_text || link.destination_url || '';
    if (!content) return json({ ok: false, message: 'Konten Auto Link masih kosong.' }, 404);

    let settings = { ticker_text: 'Gabung bersama BEARN dan mulai buat link kamu sendiri!', register_url: '/register.html', social_links: [] };
    let likeCount = 0;
    let viewCount = Number(link.click_count || 0);
    try {
      const data = await rpc(env, 'bearn_public_auto_link_settings', {});
      if (data && typeof data === 'object') settings = { ...settings, ...data };
    } catch { /* Keep public-page defaults until the settings migration is installed. */ }
    try {
      const stats = await rpc(env, 'bearn_public_auto_link_stats', { p_slug: slug });
      if (stats) {
        likeCount = Number(stats.like_count || 0);
        viewCount = Number(stats.view_count ?? viewCount);
      }
    } catch { /* Stats are enhanced by the accompanying SQL migration. */ }

    const title = escapeHtml(link.title || 'Auto Link');
    const createdAt = link.created_at ? new Date(link.created_at) : null;
    const dateText = createdAt && !Number.isNaN(createdAt.getTime())
      ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' }).format(createdAt) : 'Tanggal tidak tersedia';
    const timeText = createdAt && !Number.isNaN(createdAt.getTime())
      ? new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(createdAt) + ' WIB' : '—';
    const ticker = escapeHtml(settings.ticker_text || 'Gabung bersama BEARN dan mulai buat link kamu sendiri!');
    const registerUrl = safeHttpUrl(settings.register_url, '/register.html');
    const socials = socialMarkup(settings.social_links);
    const html = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f7fc"><title>${title} — BEARN</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=Manrope:wght@600;700;800&display=swap" rel="stylesheet"><link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css">
<style>
:root{color-scheme:light;--ink:#202d45;--muted:#8793a7;--line:#e8edf5;--blue:#4264d6;--gold:#e7b84e}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:linear-gradient(180deg,#f4f7ff 0,#f7f8fc 320px,#f7f8fc 100%);font:15px/1.7 'DM Sans',sans-serif;color:var(--ink)}a{color:inherit}.ticker-wrap{position:relative;overflow:hidden;background:#172747;color:#fff;border-bottom:3px solid var(--gold);box-shadow:0 8px 25px #1727471c}.ticker-link{display:flex;align-items:center;gap:14px;min-height:52px;padding:0 18px;text-decoration:none;white-space:nowrap}.ticker-label{flex:0 0 auto;display:inline-flex;align-items:center;gap:7px;padding:5px 10px;border-radius:99px;background:#ffffff18;color:#ffdb85;font-size:10px;font-weight:800;letter-spacing:.8px}.ticker-track{min-width:0;overflow:hidden;flex:1}.ticker-text{display:inline-block;padding-left:100%;font-size:12px;font-weight:700;animation:marquee 22s linear infinite}.ticker-link:hover .ticker-text{animation-play-state:paused}@keyframes marquee{to{transform:translateX(-100%)}}.page-shell{width:min(900px,calc(100% - 30px));margin:34px auto 58px}.brand-line{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:15px}.brand{display:flex;align-items:center;gap:9px;color:#33425f;font-weight:900;letter-spacing:.4px;font-size:12px}.brand-mark{width:32px;height:32px;display:grid;place-items:center;border-radius:10px;background:linear-gradient(145deg,#5578e8,#304da9);color:white;font:800 18px Manrope;box-shadow:0 5px 14px #4264d633}.brand small{display:block;color:#9aa5b6;font-size:8px;letter-spacing:1.5px}.secure-label{display:inline-flex;align-items:center;gap:6px;color:#8793a7;font-size:10px;font-weight:700}.content-card{overflow:hidden;border:1px solid #e6ebf4;border-radius:22px;background:#fff;box-shadow:0 18px 55px #20345b12}.card-head{padding:clamp(22px,5vw,38px) clamp(20px,5vw,42px) 22px;background:linear-gradient(135deg,#fff 0,#f8faff 100%);border-bottom:1px solid var(--line)}.eyebrow{display:inline-flex;align-items:center;gap:7px;color:#6e83bd;font-size:9px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase}.eyebrow:before{content:'';width:18px;height:2px;border-radius:3px;background:var(--gold)}h1{margin:11px 0 17px;color:#202d45;font:800 clamp(25px,4vw,36px)/1.22 Manrope, sans-serif;overflow-wrap:anywhere}.meta-grid{display:flex;flex-wrap:wrap;gap:9px}.meta-item{display:inline-flex;align-items:center;gap:8px;padding:8px 11px;border:1px solid #e9edf5;border-radius:10px;background:#fff;color:#77849a;font-size:10px;font-weight:600}.meta-item i{color:#7186c5}.meta-item strong{color:#43516a;font-weight:800}.article-wrap{padding:clamp(22px,5vw,40px);}.article-label{display:flex;align-items:center;gap:8px;margin:0 0 15px;color:#53627c;font-size:11px;font-weight:900;letter-spacing:.6px}.article-label i{color:#d4a63d}.article-content{color:#3f4b61;font-size:15px;line-height:1.95;overflow-wrap:anywhere;word-break:break-word}.article-content a{color:#315fc9;text-decoration:none;font-weight:700;border-bottom:1px solid #b9c9f4;overflow-wrap:anywhere}.article-content a:hover{color:#193f9c;border-color:#193f9c}.engagement{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:0 clamp(20px,5vw,40px);padding:17px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}.like-total{display:flex;align-items:center;gap:9px;color:#718098;font-size:11px;font-weight:700}.like-total i{color:#e05b75}.like-total strong{color:#35445e;font-size:14px}.engagement-actions{display:flex;gap:8px}.action-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:39px;padding:0 14px;border:1px solid #e2e8f2;border-radius:11px;background:#fff;color:#586781;font:800 11px 'DM Sans';cursor:pointer;transition:.18s}.action-btn:hover{transform:translateY(-1px);border-color:#c8d4ed;background:#f8faff}.action-btn.like-btn{border-color:#f4d8df;color:#d94e6c;background:#fff8fa}.action-btn.like-btn.is-liked{background:#ffe9ef;border-color:#f1b8c7}.action-btn:disabled{opacity:.55;cursor:wait}.social-section{padding:22px clamp(20px,5vw,40px) 27px}.social-title{margin:0 0 13px;color:#52617b;font:800 12px Manrope}.social-title span{display:block;margin-top:3px;color:#9aa4b4;font:500 10px 'DM Sans'}.social-list{display:flex;flex-wrap:wrap;gap:9px}.social-link{display:inline-flex;align-items:center;gap:8px;padding:9px 13px;border:1px solid #e7ebf3;border-radius:11px;background:#fff;color:#56647c;text-decoration:none;font-size:10px;font-weight:800;transition:.18s}.social-link:hover{transform:translateY(-2px);border-color:#cbd6ed;background:#f8faff}.social-link i{font-size:16px;color:#4e6bc0}.social-empty{color:#9aa4b4;font-size:10px}.footer{display:flex;justify-content:space-between;gap:12px;margin-top:17px;color:#9aa4b4;font-size:9px}.footer a{color:#7184b9;text-decoration:none;font-weight:800}.share-note{min-height:16px;margin-top:8px;color:#6c7e9e;font-size:10px;text-align:right}.toast{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);padding:10px 15px;border-radius:10px;background:#172747;color:#fff;font-size:11px;font-weight:700;box-shadow:0 8px 25px #17274730;opacity:0;pointer-events:none;transition:opacity .2s}.toast.show{opacity:1}
@media(max-width:600px){.ticker-link{min-height:48px;padding:0 12px;gap:9px}.ticker-label{font-size:8px;padding:5px 8px}.ticker-text{font-size:10px}.page-shell{margin:22px auto 40px}.brand-line{margin-bottom:12px}.content-card{border-radius:17px}.meta-grid{gap:7px}.meta-item{font-size:9px;padding:7px 9px}.article-content{font-size:14px}.engagement{align-items:flex-start;flex-direction:column}.engagement-actions{width:100%}.action-btn{flex:1}.footer{flex-direction:column}.share-note{text-align:left}}
@media(prefers-reduced-motion:reduce){.ticker-text{animation:none;padding-left:0}.action-btn,.social-link{transition:none}}
</style></head><body>
<div class="ticker-wrap"><a class="ticker-link" href="${escapeHtml(registerUrl)}"><span class="ticker-label"><i class="fa-solid fa-bullhorn"></i> GABUNG BEARN</span><span class="ticker-track"><span class="ticker-text">${ticker} &nbsp; • &nbsp; Klik di sini untuk daftar gratis di BEARN. &nbsp; • &nbsp;</span></span><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a></div>
<main class="page-shell"><div class="brand-line"><div class="brand"><span class="brand-mark">B</span><span>BEARN<small>AUTO LINK CONTENT</small></span></div><span class="secure-label"><i class="fa-solid fa-shield-halved"></i> Halaman konten</span></div>
<section class="content-card"><header class="card-head"><span class="eyebrow">Konten Auto Link</span><h1>${title}</h1><div class="meta-grid"><span class="meta-item"><i class="fa-regular fa-calendar"></i><span>Dibuat <strong>${escapeHtml(dateText)}</strong></span></span><span class="meta-item"><i class="fa-regular fa-clock"></i><strong>${escapeHtml(timeText)}</strong></span><span class="meta-item"><i class="fa-regular fa-eye"></i><span><strong id="viewCount">${viewCount.toLocaleString('id-ID')}</strong> dilihat</span></span></div></header>
<div class="article-wrap"><h2 class="article-label"><i class="fa-solid fa-file-lines"></i> Isi Konten</h2><article class="article-content">${renderContent(content)}</article></div>
<div class="engagement"><div class="like-total"><i class="fa-solid fa-heart"></i><span><strong id="likeCount">${likeCount.toLocaleString('id-ID')}</strong> suka</span></div><div class="engagement-actions"><button class="action-btn like-btn" id="likeButton" type="button"><i class="fa-regular fa-heart"></i> <span>Suka</span></button><button class="action-btn" id="shareButton" type="button"><i class="fa-solid fa-share-nodes"></i> Bagikan</button></div></div>
<section class="social-section"><h2 class="social-title">Ikuti Media Sosial BEARN<span>Temukan informasi dan komunitas resmi kami.</span></h2><div class="social-list">${socials || '<span class="social-empty">Media sosial resmi akan segera ditambahkan.</span>'}</div></section></section>
<footer class="footer"><span>© ${new Date().getFullYear()} BEARN · Dibuat untuk berbagi konten.</span><a href="${escapeHtml(registerUrl)}">Gabung BEARN <i class="fa-solid fa-arrow-up-right-from-square"></i></a></footer><div class="share-note" id="shareNote" aria-live="polite"></div></main><div class="toast" id="toast" role="status" aria-live="polite"></div>
<script>
(()=>{const slug=${JSON.stringify(slug)},token=${JSON.stringify(token)};const api='/api/auto-direct-view';const likeApi='/api/auto-direct-like';const $=id=>document.getElementById(id);let visitorKey='';try{visitorKey=localStorage.getItem('bearn_auto_direct_visitor')||'';if(!/^[0-9a-f-]{36}$/i.test(visitorKey)){visitorKey=crypto.randomUUID();localStorage.setItem('bearn_auto_direct_visitor',visitorKey)}}catch{visitorKey=crypto.randomUUID?crypto.randomUUID():String(Date.now())+'-'+Math.random()}
let toastTimer;function toast(message){const node=$('toast');node.textContent=message;node.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>node.classList.remove('show'),2600)}
fetch(api,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({slug,token,visitor_key:visitorKey})}).then(r=>r.json()).then(data=>{if(data?.ok){$('viewCount').textContent=Number(data.view_count||0).toLocaleString('id-ID');$('likeCount').textContent=Number(data.like_count||0).toLocaleString('id-ID');$('likeButton').classList.toggle('is-liked',data.liked===true);$('likeButton').querySelector('i').className=data.liked?'fa-solid fa-heart':'fa-regular fa-heart';$('likeButton').querySelector('span').textContent=data.liked?'Disukai':'Suka'}}).catch(()=>{});
$('likeButton').addEventListener('click',async()=>{const button=$('likeButton');button.disabled=true;try{const response=await fetch(likeApi,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({slug,token,visitor_key:visitorKey})});const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.message||'Like gagal disimpan.');$('likeCount').textContent=Number(data.like_count||0).toLocaleString('id-ID');button.classList.toggle('is-liked',data.liked===true);button.querySelector('i').className=data.liked?'fa-solid fa-heart':'fa-regular fa-heart';button.querySelector('span').textContent=data.liked?'Disukai':'Suka';toast(data.liked?'Terima kasih sudah menyukai!':'Like dibatalkan.')}catch(error){toast(error.message||'Tidak dapat menyimpan like.')}finally{button.disabled=false}});
$('shareButton').addEventListener('click',async()=>{const shareData={title:document.title,text:'Lihat konten ini di BEARN',url:location.href};try{if(navigator.share)await navigator.share(shareData);else if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(location.href);toast('Link berhasil disalin untuk dibagikan.')}else{const input=document.createElement('textarea');input.value=location.href;document.body.append(input);input.select();document.execCommand('copy');input.remove();toast('Link berhasil disalin.')}}catch(error){if(error.name!=='AbortError')toast('Link belum dapat dibagikan.')}});
})();
</script></body></html>`;
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; script-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'" } });
  } catch (error) { return json({ ok: false, message: error.message || 'Konten Auto Link tidak dapat dimuat.' }, 500); }
}
