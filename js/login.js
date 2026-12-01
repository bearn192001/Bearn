import { init } from '/js/core.js';
import { bindAuth } from '/js/auth.js';
document.addEventListener('DOMContentLoaded', async () => {
  // Bind the auth controls immediately so login/register remains interactive
  // even if navbar, footer, or session initialization encounters an error.
  bindAuth();
  try { await init(); } catch (error) { console.error('[BEARN] Initialisasi halaman gagal:', error); }
});
