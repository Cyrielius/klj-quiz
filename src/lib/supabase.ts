import { createClient } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
const isPlaceholder = (value: string) => /(?:YOUR[-_ ]?(?:PROJECT|PUBLIC)|YOUR_ANON|YOUR_PUBLISHABLE|JOUW|PLACEHOLDER|CHANGE[_ -]?ME|EXAMPLE)/i.test(value);
const isValidSupabaseUrl = (value: string | undefined) => {
  if (!value || isPlaceholder(value)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:')
      && Boolean(parsed.hostname)
      && !parsed.username
      && !parsed.password
      && (parsed.protocol === 'https:' || ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname));
  } catch { return false; }
};
const configured = Boolean(url && anonKey && isValidSupabaseUrl(url) && !isPlaceholder(anonKey) && anonKey.length >= 20);

export const isSupabaseConfigured = configured;
export const supabase = configured && url && anonKey
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null;
