// Load this stylesheet as a normal link element. A plain CSS import inside a
// browser JavaScript module is not supported by native module loading and can
// abort the entire core.js -> auth.js -> login.js dependency graph.
function ensureAnnouncementStyles() {
  if (document.querySelector('link[data-bearn-login-announcement-style]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/css/login-announcement.css';
  link.dataset.bearnLoginAnnouncementStyle = 'true';
  document.head.appendChild(link);
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);

function ensurePopup() {
  ensureAnnouncementStyles();
  let host = document.getElementById('bearnLoginAnnouncement');
  if (host) return host;
  host = document.createElement('section');
  host.id = 'bearnLoginAnnouncement';
  host.className = 'bearn-announcement-popup';
  host.hidden = true;
  host.setAttribute('aria-live', 'polite');
  host.innerHTML = `
    <div class="bearn-announcement-popup__top">
      <span class="bearn-announcement-popup__icon" aria-hidden="true"><i class="fa-solid fa-bullhorn"></i></span>
      <div class="bearn-announcement-popup__heading">
        <span class="bearn-announcement-popup__eyebrow">PEMBARUAN BEARN</span>
        <strong id="bearnAnnouncementTitle">Pengumuman terbaru</strong>
      </div>
      <span class="bearn-announcement-popup__new">BARU</span>
    </div>
    <div class="bearn-announcement-popup__body" id="bearnAnnouncementBody"></div>
    <div class="bearn-announcement-popup__footer">
      <span>Ketuk tombol setelah selesai membaca</span>
      <button type="button" id="bearnAnnouncementAcknowledge">Sudah dibaca</button>
    </div>`;
  document.body.append(host);
  return host;
}

export async function initLoginAnnouncement(client, user) {
  if (!client || !user?.id || document.body.dataset.auth !== 'required') return;
  if (document.getElementById('bearnLoginAnnouncement')) return;

  try {
    const { data, error } = await client.rpc('get_login_announcement');
    if (error) throw error;
    if (!data || !data.id) return;

    const host = ensurePopup();
    const title = host.querySelector('#bearnAnnouncementTitle');
    const body = host.querySelector('#bearnAnnouncementBody');
    const button = host.querySelector('#bearnAnnouncementAcknowledge');
    title.textContent = data.title || 'Pengumuman terbaru dari admin';
    // Preserve paragraphs and render as text, never as admin-supplied HTML.
    body.textContent = data.body || '';
    host.hidden = false;
    requestAnimationFrame(() => host.classList.add('is-visible'));

    let busy = false;
    button.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      button.textContent = 'Menyimpan…';
      try {
        const { error: ackError } = await client.rpc('acknowledge_login_announcement', {
          p_announcement_id: data.id
        });
        if (ackError) throw ackError;
        host.classList.remove('is-visible');
        window.setTimeout(() => host.remove(), 240);
        window.dispatchEvent(new Event('bearn:notifications-updated'));
      } catch (error) {
        console.error('[BEARN announcement] acknowledge:', error.message);
        button.disabled = false;
        button.textContent = 'Coba lagi';
        busy = false;
      }
    });
  } catch (error) {
    // The rest of the dashboard remains usable if the announcement RPC is unavailable.
    console.warn('[BEARN announcement] popup:', error.message);
  }
}
