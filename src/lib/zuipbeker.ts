import type { Team, ZuipbekerData, ZuipbekerRankBy, ZuipbekerTable } from '../types';
export type { ZuipbekerRankBy } from '../types';

export interface OrderItemLike {
  product_id?: string;
  name?: string;
  price?: number;
  qty?: number;
  station?: string;
  box_items?: { product_id?: string; name?: string; price?: number; qty?: number; station?: string }[];
}

export interface OrderLike {
  id: string;
  table_name: string | null;
  items: OrderItemLike[] | null;
  total?: number | null;
  status?: string | null;
  group_id?: string | null;
  created_at?: string | null;
}

export interface ZuipbekerRow {
  table: number;
  name: string;
  total: number;
  largestOrder: number;
  orders: number;
  /** Number of counted drinks ordered. */
  drinks?: number;
}

const roundMoney = (value: number) => Math.round(value * 100) / 100;

/** Cancelled orders never count. Be tolerant: the order system may store "cancelled", "geannuleerd", … */
export function isCancelledOrder(status: string | null | undefined): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  return /cancel|annul|geannuleerd|verwijderd|deleted|void/.test(s);
}

/** A table number from whatever the order system stored ("5", "Tafel 5", " 05 "). */
export function tableNumberOf(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const digits = String(raw).replace(/[^\d]/g, '');
  if (!digits) return null;
  const value = Number.parseInt(digits, 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Turn the order rows of one session into per-table totals.
 * Cancelled orders never count. Pass the products the host picked: then only
 * those count, even when the list is empty. Leave the list out to count every
 * item with station "drink".
 */
export function computeZuipbekerTables(orders: OrderLike[], includeProductIds?: string[]): Record<string, ZuipbekerTable> {
  const picked = includeProductIds !== undefined;
  const allow = new Set((includeProductIds ?? []).filter(Boolean));
  const groups = new Map<string, Map<string, number>>();
  const countable = new Map<string, { amount: number; drinks: number; orders: Set<string> }>();

  const itemCounts = (item: OrderItemLike): boolean => {
    if (picked) return Boolean(item.product_id && allow.has(item.product_id));
    return item.station === 'drink';
  };
  const itemAmount = (item: OrderItemLike): number => {
    const price = Number(item.price) || 0;
    const qty = Number(item.qty) || 0;
    return Math.max(0, price * qty);
  };
  const itemDrinks = (item: OrderItemLike): number => Math.max(0, Number(item.qty) || 0);

  for (const order of orders) {
    if (isCancelledOrder(order.status)) continue;
    const table = tableNumberOf(order.table_name);
    if (!table) continue;
    let amount = 0;
    let drinks = 0;
    for (const item of order.items ?? []) {
      if (!itemCounts(item)) continue;
      amount += itemAmount(item);
      drinks += itemDrinks(item);
    }
    // Count drinks even when a drink is free; an order with neither money nor drinks counts for nothing.
    if (amount <= 0 && drinks <= 0) continue;
    const key = String(table);
    const bucket = countable.get(key) ?? { amount: 0, drinks: 0, orders: new Set<string>() };
    bucket.amount += amount;
    bucket.drinks += drinks;
    bucket.orders.add(order.group_id || order.id);
    countable.set(key, bucket);
    const byGroup = groups.get(key) ?? new Map<string, number>();
    const group = order.group_id || order.id;
    byGroup.set(group, (byGroup.get(group) ?? 0) + amount);
    groups.set(key, byGroup);
  }

  const result: Record<string, ZuipbekerTable> = {};
  for (const [key, bucket] of countable) {
    const byGroup = groups.get(key);
    const largestOrder = byGroup ? Math.max(0, ...byGroup.values()) : 0;
    result[key] = {
      total: roundMoney(bucket.amount),
      largestOrder: roundMoney(largestOrder),
      orders: bucket.orders.size,
      drinks: roundMoney(bucket.drinks),
    };
  }
  return result;
}

/** Merge freshly fetched tables into the config so the snapshot stored on the event stays complete. */
export function buildZuipbekerData(base: ZuipbekerData, tables: Record<string, ZuipbekerTable>, extra: Partial<ZuipbekerData> = {}): ZuipbekerData {
  return { ...base, ...extra, tables, syncedAt: new Date().toISOString() };
}

/** Which metric decides the zuipbeker ranking. Older saves rank on most money spent. */
export function zuipbekerRankBy(data: Pick<ZuipbekerData, 'rankBy'> | null | undefined): ZuipbekerRankBy {
  return data?.rankBy === 'drinks' ? 'drinks' : 'money';
}

/** Ranking: most money spent (default) or most drinks ordered; ties go to the highest amount, then the largest single order. */
export function zuipbekerRanking(teams: Team[], data: ZuipbekerData | null | undefined, includeMissing = true): ZuipbekerRow[] {
  const tables = data?.tables ?? {};
  const rankBy = zuipbekerRankBy(data);
  const rows: ZuipbekerRow[] = [];
  for (const team of teams) {
    const table = team.table_number ?? null;
    const stat = table ? tables[String(table)] : undefined;
    if (!stat && !includeMissing) continue;
    rows.push({
      table: table ?? 0,
      name: team.name,
      total: stat?.total ?? 0,
      largestOrder: stat?.largestOrder ?? 0,
      orders: stat?.orders ?? 0,
      drinks: typeof stat?.drinks === 'number' ? stat.drinks : undefined,
    });
  }
  return rows.sort((a, b) => rankBy === 'drinks'
    // When consumption count is selected, money must not affect the result,
    // including ties. Equal counts are kept in a stable, readable name order.
    ? (b.drinks ?? 0) - (a.drinks ?? 0) || a.name.localeCompare(b.name, 'nl')
    : b.total - a.total || b.largestOrder - a.largestOrder || a.name.localeCompare(b.name, 'nl'));
}

const PREFIX = 'zuipbeker:';

export interface ZuipbekerMessage {
  title: string;
  rows: ZuipbekerRow[];
  /** 0 = title screen; following indexes use zuipbekerRevealSequence. Omit for the full list. */
  reveal?: number;
  /** What the winner gets, shown on the winner card. */
  winnerPrize?: string;
  /** Reveal either the top 3 podium places or only the winner. */
  revealMode?: 'top3' | 'winnerOnly';
  /** Order after third place: reveal winner then second, or second then winner. */
  revealOrder?: 'winnerFirst' | 'classic';
  /** Which value the rows are ranked on. Omit for older messages (money). */
  rankBy?: ZuipbekerRankBy;
}

/** Places in the order they should be revealed, starting with the lowest available podium place. */
export function zuipbekerRevealSequence(totalPlaces: number, order: 'winnerFirst' | 'classic' = 'winnerFirst', revealMode: 'top3' | 'winnerOnly' = 'top3'): number[] {
  const total = Math.max(0, Math.floor(Number(totalPlaces) || 0));
  if (revealMode === 'winnerOnly') return total > 0 ? [1] : [];
  return [
    ...Array.from({ length: Math.max(0, total - 2) }, (_, i) => total - i),
    ...(order === 'classic' ? [2, 1] : [1, 2]).filter((place) => place <= total),
  ];
}

/** Whether a podium place has already appeared in the first `reveal` moments. */
export function zuipbekerHasRevealedPlace(
  reveal: number | null | undefined,
  place: number,
  totalPlaces: number,
  order: 'winnerFirst' | 'classic' = 'winnerFirst',
  revealMode: 'top3' | 'winnerOnly' = 'top3',
): boolean {
  if (reveal == null || !Number.isFinite(reveal)) return false;
  return zuipbekerRevealSequence(totalPlaces, order, revealMode)
    .slice(0, Math.max(0, Math.floor(reveal)))
    .includes(place);
}

export function encodeZuipbeker(message: ZuipbekerMessage): string {
  return PREFIX + JSON.stringify(message);
}

export function parseZuipbeker(message: string | null | undefined): ZuipbekerMessage | null {
  if (!message || !message.startsWith(PREFIX)) return null;
  try {
    const parsed = JSON.parse(message.slice(PREFIX.length)) as { title?: unknown; rows?: unknown; reveal?: unknown; winnerPrize?: unknown; revealOrder?: unknown; revealMode?: unknown; rankBy?: unknown };
    if (!Array.isArray(parsed.rows)) return null;
    const rows = parsed.rows
      .filter((row): row is ZuipbekerRow => Boolean(row) && typeof row === 'object')
      .map((row) => ({
        table: Number(row.table) || 0,
        name: String(row.name ?? ''),
        total: Number(row.total) || 0,
        largestOrder: Number(row.largestOrder) || 0,
        orders: Number(row.orders) || 0,
        drinks: typeof row.drinks === 'number' && Number.isFinite(row.drinks) ? row.drinks : undefined,
      }));
    const reveal = Number(parsed.reveal);
    const rankBy = parsed.rankBy === 'drinks' || parsed.rankBy === 'money' ? parsed.rankBy : undefined;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : 'Zuipbeker',
      rows,
      ...(Number.isInteger(reveal) && reveal >= 0 ? { reveal } : {}),
      ...(typeof parsed.winnerPrize === 'string' && parsed.winnerPrize.trim() ? { winnerPrize: parsed.winnerPrize.trim() } : {}),
      revealMode: parsed.revealMode === 'winnerOnly' ? 'winnerOnly' : 'top3',
      revealOrder: parsed.revealOrder === 'classic' ? 'classic' : 'winnerFirst',
      ...(rankBy ? { rankBy } : {}),
    };
  } catch {
    return null;
  }
}

export const formatEuro = (value: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(Number.isFinite(value) ? value : 0);
export const formatConsumptions = (value: number) => {
  const count = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return `${count.toLocaleString('nl-BE')} ${count === 1 ? 'consumptie' : 'consumpties'}`;
};
