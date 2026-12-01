import { init } from '/js/core.js';
import { bindAuth } from '/js/auth.js';

// Module scripts are deferred until the HTML is parsed, so bind the controls
// immediately instead of waiting for another DOMContentLoaded event.
try {
  bindAuth();
} catch (error) {
  console.error('[BEARN login] Gagal mengaktifkan kontrol login:', error);
}

try {
  await init();
} catch (error) {
  console.error('[BEARN] Initialisasi halaman gagal:', error);
}
