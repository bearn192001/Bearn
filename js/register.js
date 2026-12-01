import { init } from '/js/core.js';
import { bindAuth } from '/js/auth.js';

// Bind form controls immediately; Supabase is initialized independently from
// navbar/footer loading in core.js.
try { bindAuth(); }
catch (error) { console.error('[BEARN register] Gagal mengaktifkan form:', error); }

try { await init(); }
catch (error) { console.error('[BEARN] Initialisasi halaman gagal:', error); }
