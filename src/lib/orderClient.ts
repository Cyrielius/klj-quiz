import { createClient } from '@supabase/supabase-js';
import type { OrderLike } from './zuipbeker';

/**
 * Read-only connection to the separate KLJ order system ("KLJ ober").
 * The quiz only ever runs SELECT queries against it; nothing is ever written.
 */
const orderUrl = (import.meta.env.VITE_ORDER_SUPABASE_URL as string | undefined)?.trim();
const orderKey = (import.meta.env.VITE_ORDER_SUPABASE_ANON_KEY as string | undefined)?.trim();

export const isOrderConfigured = Boolean(orderUrl && orderKey);

export const orderSupabase = isOrderConfigured
  ? createClient(orderUrl as string, orderKey as string, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  : null;

export interface OrderSessionInfo {
  id: string;
  code: string;
  event_name: string;
  closed_at?: string | null;
}

export interface OrderProductInfo {
  id: string;
  name: string;
  price: number;
  emoji?: string;
  available?: boolean;
  availability?: string;
  station?: string;
  sort_order?: number;
}

export async function findOrderSession(code: string): Promise<OrderSessionInfo | null> {
  if (!orderSupabase) throw new Error('De koppeling met het bestelsysteem is niet ingesteld.');
  const clean = code.trim();
  if (!clean) return null;
  const { data, error } = await orderSupabase
    .from('klj_sessions')
    .select('id,code,event_name,closed_at')
    .eq('code', clean)
    .maybeSingle();
  if (error) throw error;
  return (data as OrderSessionInfo | null) ?? null;
}

export async function fetchOrderProducts(sessionId: string): Promise<OrderProductInfo[]> {
  if (!orderSupabase) throw new Error('De koppeling met het bestelsysteem is niet ingesteld.');
  const { data, error } = await orderSupabase
    .from('klj_products')
    .select('id,name,price,emoji,available,availability,station,sort_order')
    .eq('session_id', sessionId)
    .order('sort_order');
  if (error) throw error;
  return (data ?? []) as OrderProductInfo[];
}

export async function fetchOrderRows(sessionId: string): Promise<OrderLike[]> {
  if (!orderSupabase) throw new Error('De koppeling met het bestelsysteem is niet ingesteld.');
  const { data, error } = await orderSupabase
    .from('klj_orders')
    .select('id,table_name,items,total,status,group_id,created_at')
    .eq('session_id', sessionId)
    .order('created_at');
  if (error) throw error;
  return (data ?? []) as OrderLike[];
}
