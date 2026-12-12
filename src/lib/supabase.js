import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(url && key);

// Somente a chave pública (anon). A service_role NUNCA vai para o navegador.
export const supabase = configured
  ? createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'melhores-do-ano-session' },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null;
