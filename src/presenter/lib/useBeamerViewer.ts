import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { applyDrawMsg, drawChannelName } from './drawing';
import type { DrawMsg, DrawState, Stroke } from './drawing';

/** Beamer side: shows what the quizmaster draws (only on the exact page), tells the host it is connected, and shows a test picture on request. */
export function useBeamerViewer(eventId: string | undefined, key: string): {
  strokes: Stroke[];
  testing: boolean;
  sendSponsorPage: (page: number) => void;
} {
  const [state, setState] = useState<DrawState>({ key: '', strokes: [] });
  const channelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  const subscribedRef = useRef(false);
  const latestSponsorPageRef = useRef<number | null>(null);
  const sendSponsorPage = useCallback((page: number) => {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    latestSponsorPageRef.current = safePage;
    if (subscribedRef.current && channelRef.current) {
      void channelRef.current.send({ type: 'broadcast', event: 'draw', payload: { t: 'sponsor-page', page: safePage } });
    }
  }, []);
  const [testUntil, setTestUntil] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    latestSponsorPageRef.current = null;
    subscribedRef.current = false;
    channelRef.current = null;
    if (!supabase || !eventId) return;
    const channel = supabase.channel(drawChannelName(eventId), { config: { private: true, broadcast: { self: false } } });
    channelRef.current = channel;
    const publishCurrentSponsorPage = () => {
      const page = latestSponsorPageRef.current;
      if (page !== null) {
        void channel.send({ type: 'broadcast', event: 'draw', payload: { t: 'sponsor-page', page } });
      }
    };
    channel
      .on('broadcast', { event: 'draw' }, ({ payload }: { payload: DrawMsg }) => {
        if (!payload) return;
        if (payload.t === 'hello') { publishCurrentSponsorPage(); return; }
        if (payload.t === 'sponsor-page') return;
        if (payload.t === 'test') { setTestUntil(Date.now() + 5000); return; }
        setState((s) => applyDrawMsg(s, payload));
      })
      .subscribe((status: string) => {
        subscribedRef.current = status === 'SUBSCRIBED';
        if (subscribedRef.current) {
          void channel.track({ role: 'beamer', at: Date.now() });
          publishCurrentSponsorPage();
        }
      });
    return () => {
      subscribedRef.current = false;
      channelRef.current = null;
      void supabase?.removeChannel(channel);
    };
  }, [eventId]);

  useEffect(() => {
    if (testUntil <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [testUntil]);

  return { strokes: key && state.key === key ? state.strokes : [], testing: testUntil > now, sendSponsorPage };
}
