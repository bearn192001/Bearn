import { flowSlug, flowToken, flowRequest, guardFlowStage } from '/js/flow-session.js';

document.addEventListener('DOMContentLoaded', async () => {
  const slug = flowSlug();
  if (!await guardFlowStage(3, slug)) return;
  const button = document.getElementById('completeTag');
  const note = document.getElementById('tagMessage');
  const token = flowToken(slug);
  if (!token) {
    button.disabled = true;
    note.textContent = 'Sesi tidak ditemukan. Kembali ke halaman Go untuk memulai lagi.';
    return;
  }
  button?.addEventListener('click', async () => {
    button.disabled = true;
    note.textContent = 'Menyimpan tahap 3…';
    try {
      await flowRequest('/api/flow-complete', { token, stage: 3 });
      location.href = `/final.html?slug=${encodeURIComponent(slug)}`;
    } catch (error) {
      note.textContent = error.message;
      button.disabled = false;
    }
  });
});
