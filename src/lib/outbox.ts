import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizEvent } from '../types';

/** Writes made while the Wi-Fi was down; replayed as soon as the browser is online again. */
export type OutboxEntry =
  | { id: string; kind: 'score'; eventId: string; roundId: string; teamId: string; points: number | null; createdAt: number; lastError?: string }
  | { id: string; kind: 'attendance'; eventId: string; teamId: string; present: boolean; tableNumber: number | null; createdAt: number; lastError?: string }
  | { id: string; kind: 'attendance-confirmed'; eventId: string; confirmed: boolean; createdAt: number; lastError?: string }
  | { id: string; kind: 'event'; eventId: string; patch: Partial<QuizEvent>; createdAt: number; lastError?: string };

export type OutboxInput =
  | { kind: 'score'; eventId: string; roundId: string; teamId: string; points: number | null }
  | { kind: 'attendance'; eventId: string; teamId: string; present: boolean; tableNumber: number | null }
  | { kind: 'attendance-confirmed'; eventId: string; confirmed: boolean }
  | { kind: 'event'; eventId: string; patch: Partial<QuizEvent> };

export interface FlushOutboxResult {
  pending: number;
  errors: string[];
}

const KEY = 'klj-quiz-outbox-v1';

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
let flushPromise: Promise<FlushOutboxResult> | null = null;

export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : (error as { message?: string } | null)?.message ?? '';
  return /failed to fetch|networkerror|network error|load failed|fetch|timeout|offline|econn|connection/i.test(message);
}

export function loadOutbox(): OutboxEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is OutboxEntry => Boolean(entry) && typeof (entry as OutboxEntry).id === 'string') : [];
  } catch {
    return [];
  }
}

function save(entries: OutboxEntry[]) {
  try {
    if (entries.length) localStorage.setItem(KEY, JSON.stringify(entries));
    else localStorage.removeItem(KEY);
  } catch { /* storage may be blocked */ }
}

export function enqueue(entry: OutboxInput): void {
  const entries = loadOutbox();
  // Collapse repeated offline edits for the same database row/field.
  const filtered = entries.filter((old) => {
    if (entry.kind === 'score' && old.kind === 'score') return !(old.teamId === entry.teamId && old.roundId === entry.roundId && old.eventId === entry.eventId);
    if (entry.kind === 'attendance' && old.kind === 'attendance') return !(old.teamId === entry.teamId && old.eventId === entry.eventId);
    if (entry.kind === 'attendance-confirmed' && old.kind === 'attendance-confirmed') return old.eventId !== entry.eventId;
    return true;
  });
  filtered.push({ ...entry, id: newId(), createdAt: Date.now() } as OutboxEntry);
  save(filtered);
}

export function outboxCount(): number {
  return loadOutbox().length;
}

export function outboxErrorCount(): number {
  return loadOutbox().filter((entry) => Boolean(entry.lastError)).length;
}

export function clearOutbox(): void {
  save([]);
}

/** Remove queued entries that match the predicate (returns how many were removed). */
export function discardOutbox(predicate: (entry: OutboxEntry) => boolean): number {
  const entries = loadOutbox();
  const kept = entries.filter((entry) => !predicate(entry));
  save(kept);
  return entries.length - kept.length;
}

function sameTarget(a: OutboxEntry, b: OutboxEntry): boolean {
  if (a.kind !== b.kind || a.eventId !== b.eventId) return false;
  if (a.kind === 'score' && b.kind === 'score') return a.teamId === b.teamId && a.roundId === b.roundId;
  if (a.kind === 'attendance' && b.kind === 'attendance') return a.teamId === b.teamId;
  if (a.kind === 'attendance-confirmed' && b.kind === 'attendance-confirmed') return true;
  return false;
}

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return (error as { message?: string } | null)?.message ?? 'Onbekende fout';
}

/** Replay queued writes in order. Permanent errors remain visible in the queue. */
export function flushOutbox(client: SupabaseClient): Promise<FlushOutboxResult> {
  if (flushPromise) return flushPromise;
  flushPromise = flushOutboxInner(client).finally(() => { flushPromise = null; });
  return flushPromise;
}

async function flushOutboxInner(client: SupabaseClient): Promise<FlushOutboxResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { pending: loadOutbox().length, errors: [] };
  const entries = loadOutbox();
  if (!entries.length) return { pending: 0, errors: [] };
  const entryIds = new Set(entries.map((entry) => entry.id));
  const remaining: OutboxEntry[] = [];
  const errors: string[] = [];
  let blockedByNetwork = false;
  for (const entry of entries) {
    if (blockedByNetwork) { remaining.push(entry); continue; }
    try {
      let failure: unknown = null;
      if (entry.kind === 'score') {
        const { error } = await client.rpc('save_quiz_round_scores', {
          p_event_id: entry.eventId,
          p_round_id: entry.roundId,
          p_scores: [{ team_id: entry.teamId, points: entry.points }],
        });
        failure = error;
      } else if (entry.kind === 'attendance') {
        const { error } = await client.rpc('set_quiz_attendance', {
          p_event_id: entry.eventId,
          p_team_id: entry.teamId,
          p_present: entry.present,
          p_table_number: entry.tableNumber,
        });
        failure = error;
      } else if (entry.kind === 'attendance-confirmed') {
        const { error } = await client.rpc('set_quiz_attendance_confirmed', {
          p_event_id: entry.eventId,
          p_confirmed: entry.confirmed,
        });
        failure = error;
      } else {
        const { data, error } = await client
          .from('quiz_events')
          .update({ ...entry.patch, updated_at: new Date().toISOString() })
          .eq('id', entry.eventId)
          .select('id')
          .maybeSingle();
        failure = error;
        if (!failure && !data) failure = new Error('Quizwijziging niet opgeslagen: geen toegang of quiz niet gevonden.');
      }
      if (failure) {
        const message = failureMessage(failure);
        errors.push(message);
        remaining.push({ ...entry, lastError: message });
        // Preserve order when the server cannot be reached. A permanent/server error
        // is retained too, but does not prevent independent rows from syncing.
        if (isNetworkError(failure)) blockedByNetwork = true;
      }
    } catch (error) {
      const message = failureMessage(error);
      errors.push(message);
      remaining.push({ ...entry, lastError: message });
      if (isNetworkError(error)) blockedByNetwork = true;
    }
  }

  // An enqueue can happen while network requests are in flight. Merge those newer
  // entries instead of overwriting them with the snapshot this flush started with.
  const latest = loadOutbox();
  const newer = latest.filter((entry) => !entryIds.has(entry.id));
  const kept = remaining.filter((entry) => !newer.some((next) => sameTarget(entry, next)));
  const merged = [...kept, ...newer].sort((a, b) => a.createdAt - b.createdAt);
  save(merged);
  return { pending: merged.length, errors };
}
