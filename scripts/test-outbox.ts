import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { clearOutbox, discardOutbox, enqueue, flushOutbox, loadOutbox } from '../src/lib/outbox';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new MemoryStorage() });

const clientWithRpc = (rpc: SupabaseClient['rpc']) => ({ rpc }) as unknown as SupabaseClient;

async function main() {
  clearOutbox();
  enqueue({ kind: 'score', eventId: 'event-1', roundId: 'round-1', teamId: 'team-1', points: 4 });
  enqueue({ kind: 'score', eventId: 'event-1', roundId: 'round-1', teamId: 'team-1', points: 7 });
  assert.equal(loadOutbox().length, 1, 'repeated offline score edits collapse to the newest value');
  assert.equal(loadOutbox()[0].kind === 'score' ? loadOutbox()[0].points : null, 7);

  const validationFailure = await flushOutbox(clientWithRpc(async () => ({
    data: null,
    error: { message: 'permission denied' } as never,
  })));
  assert.equal(validationFailure.pending, 1, 'a server-side failure is retained, not silently discarded');
  assert.match(validationFailure.errors[0], /permission denied/i);
  assert.match(loadOutbox()[0].lastError ?? '', /permission denied/i);

  clearOutbox();
  enqueue({ kind: 'score', eventId: 'event-1', roundId: 'round-1', teamId: 'team-1', points: 5 });
  let releaseRequest: ((value: { data: unknown; error: null }) => void) | undefined;
  const client = clientWithRpc(() => new Promise((resolve) => {
    releaseRequest = resolve as (value: { data: unknown; error: null }) => void;
  }));
  const flushing = flushOutbox(client);
  await Promise.resolve();
  enqueue({ kind: 'score', eventId: 'event-1', roundId: 'round-1', teamId: 'team-1', points: 9 });
  assert.ok(releaseRequest, 'the queued RPC started');
  releaseRequest({ data: [], error: null });
  const concurrentResult = await flushing;
  assert.equal(concurrentResult.pending, 1, 'an edit queued during a flush is not overwritten');
  assert.equal(loadOutbox()[0].kind === 'score' ? loadOutbox()[0].points : null, 9);

  // Na "opnieuw beginnen" mogen oude, nog niet verstuurde puntwijzigingen de gewiste punten niet terugzetten.
  clearOutbox();
  enqueue({ kind: 'score', eventId: 'event-1', roundId: 'round-1', teamId: 'team-1', points: 4 });
  enqueue({ kind: 'attendance', eventId: 'event-1', teamId: 'team-1', present: true, tableNumber: 3 });
  assert.equal(discardOutbox((entry) => entry.eventId === 'event-1' && entry.kind === 'score'), 1);
  assert.equal(loadOutbox().length, 1, 'only the queued score is discarded');
  assert.equal(loadOutbox()[0].kind, 'attendance');

  clearOutbox();
  console.log('4 outbox tests geslaagd');
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
