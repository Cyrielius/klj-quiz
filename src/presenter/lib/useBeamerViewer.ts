import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { applyDrawMsg, drawChannelName } from './drawing';
import type { DrawMsg, DrawState, Stroke } from './drawing';

/** Beamer side: shows what the quizmaster draws (only on the exact page), tells the host it is connected, and shows a test picture on request. */
export function useBeamerViewer(eventId: string | undefined, key: string): { strokes: Stroke[]; testing: boolean } {
  const [state, setState] = useState<DrawState>({ key: '', strokes: [] });
  const [testUntil, setTestUntil] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!supabase || !eventId) return;
    const channel = supabase.channel(drawChannelName(eventId), { config: { private: true, broadcast: { self: false } } });
    channel
      .on('broadcast', { event: 'draw' }, ({ payload }: { payload: DrawMsg }) => {
        if (!payload || payload.t === 'hello') return;
        if (payload.t === 'test') { setTestUntil(Date.now() + 5000); return; }
        setState((s) => applyDrawMsg(s, payload));
      })
      .subscribe((status: string) => {
        if (status === 'SUBSCRIBED') {
          void channel.track({ role: 'beamer', at: Date.now() });
        }
      });
    return () => { void supabase?.removeChannel(channel); };
  }, [eventId]);

  useEffect(() => {
    if (testUntil <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [testUntil]);

  return { strokes: key && state.key === key ? state.strokes : [], testing: testUntil > now };
}
