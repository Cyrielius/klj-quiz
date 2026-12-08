import type { SupabaseClient } from '@supabase/supabase-js';
import type { QuizEvent } from '../types';

/** Writes made while the Wi-Fi was down; replayed as soon as the browser is online again. */
export type OutboxEntry =
  | { id: string; kind: 'score'; eventId: string; roundId: string; teamId: string; points: number | null; createdAt: number }
  | { id: string; kind: 'attendance'; eventId: string; teamId: string; present: boolean; tableNumber: number | null; createdAt: number }
  | { id: string; kind: 'event'; eventId: string; patch: Partial<QuizEvent>; createdAt: number };

export type OutboxInput =
  | { kind: 'score'; eventId: string; roundId: string; teamId: string; points: number | null }
  | { kind: 'attendance'; eventId: string; teamId: string; present: boolean; tableNumber: number | null }
  | { kind: 'event'; eventId: string; patch: Partial<QuizEvent> };

const KEY = 'klj-quiz-outbox-v1';

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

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
  // Collapse repeated offline edits for the same score/attendance row.
  const filtered = entries.filter((old) => {
    if (entry.kind === 'score' && old.kind === 'score') return !(old.teamId === entry.teamId && old.roundId === entry.roundId && old.eventId === entry.eventId);
    if (entry.kind === 'attendance' && old.kind === 'attendance') return !(old.teamId === entry.teamId && old.eventId === entry.eventId);
    return true;
  });
  filtered.push({ ...entry, id: newId(), createdAt: Date.now() } as OutboxEntry);
  save(filtered);
}

export function outboxCount(): number {
  return loadOutbox().length;
}

export function clearOutbox(): void {
  save([]);
}

/** Replay queued writes in order. Returns how many are still waiting. */
export async function flushOutbox(client: SupabaseClient): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return loadOutbox().length;
  const entries = loadOutbox();
  if (!entries.length) return 0;
  const remaining: OutboxEntry[] = [];
  let blocked = false;
  for (const entry of entries) {
    if (blocked) { remaining.push(entry); continue; }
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
      } else {
        const { error } = await client.from('quiz_events').update({ ...entry.patch, updated_at: new Date().toISOString() }).eq('id', entry.eventId);
        failure = error;
      }
      if (failure) {
        // Network: keep it for the next attempt. Validation: drop it so the queue never jams.
        if (isNetworkError(failure)) { remaining.push(entry); blocked = true; }
      }
    } catch (error) {
      if (isNetworkError(error)) { remaining.push(entry); blocked = true; }
    }
  }
  save(remaining);
  return remaining.length;
}
