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
  const { data, error } = await orderSupabase.rpc('klj_find_session', { p_code: clean });
  if (error) throw error;
  return (data as OrderSessionInfo | null) ?? null;
}

export async function fetchOrderProducts(code: string): Promise<OrderProductInfo[]> {
  if (!orderSupabase) throw new Error('De koppeling met het bestelsysteem is niet ingesteld.');
  const { data, error } = await orderSupabase.rpc('klj_order_products', { p_code: code.trim() });
  if (error) throw error;
  return (data ?? []) as OrderProductInfo[];
}

export async function fetchOrderRows(code: string): Promise<OrderLike[]> {
  if (!orderSupabase) throw new Error('De koppeling met het bestelsysteem is niet ingesteld.');
  const { data, error } = await orderSupabase.rpc('klj_order_rows', { p_code: code.trim() });
  if (error) throw error;
  return (data ?? []) as OrderLike[];
}
