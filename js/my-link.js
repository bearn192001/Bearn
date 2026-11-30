import { init } from '/js/core.js';
import { loadMyLinks } from '/js/links.js';
document.addEventListener('DOMContentLoaded', async () => {
  await init();
  const type = new URLSearchParams(location.search).get('type');
  const title = document.getElementById('myLinksTitle');
  const description = document.getElementById('myLinksDescription');
  if (type === 'auto') {
    if (title) title.textContent = 'My Auto Link';
    if (description) description.textContent = 'Kelola semua Auto Link yang kamu buat.';
    document.title = 'My Auto Link — BEARN';
  } else if (type === 'payment') {
    if (title) title.textContent = 'My Payment Link';
    if (description) description.textContent = 'Kelola semua Payment Link yang kamu buat.';
    document.title = 'My Payment Link — BEARN';
  }
  await loadMyLinks(type === 'auto' || type === 'payment' ? type : 'all');
});
