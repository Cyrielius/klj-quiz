import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { applyDrawMsg, drawChannelName, round4 } from './drawing';
import type { DrawMsg, DrawState, Pt, Stroke } from './drawing';

/** Host side of the live link to the beamer: drawing on the page, "is the beamer connected?" and a test picture. Supabase Realtime only, no database. */
export function useBeamerLive(eventId: string | undefined, drawKey: string) {
  const [draw, setDraw] = useState<DrawState>({ key: drawKey, strokes: [] });
  const [enabled, setEnabled] = useState(false);
  const [color, setColor] = useState('#e4007c');
  const [width, setWidth] = useState(0.006);
  const [beamers, setBeamers] = useState(0);
  const [linked, setLinked] = useState(false);
  const [beamerSponsorPage, setBeamerSponsorPage] = useState<number | null>(null);
  const drawRef = useRef(draw);
  const channelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  const readyRef = useRef(false);
  const pending = useRef(new Map<string, { color: string; w: number; pts: Pt[] }>());
  const flushTimer = useRef<number | undefined>(undefined);
  const keyRef = useRef(drawKey);
  keyRef.current = drawKey;

  const setSync = (next: DrawState) => { drawRef.current = next; setDraw(next); };
  const send = useCallback((payload: DrawMsg) => {
    if (!readyRef.current || !channelRef.current) return;
    void channelRef.current.send({ type: 'broadcast', event: 'draw', payload });
  }, []);
  const flush = useCallback(() => {
    window.clearTimeout(flushTimer.current); flushTimer.current = undefined;
    for (const [id, p] of pending.current) if (p.pts.length) send({ t: 'pts', key: keyRef.current, id, color: p.color, w: p.w, pts: p.pts.map(([x, y]) => [round4(x), round4(y)] as Pt) });
    pending.current.clear();
  }, [send]);
  const sendSync = useCallback(() => {
    send({ t: 'sync', key: drawRef.current.key, strokes: drawRef.current.strokes.map((s) => ({ ...s, pts: s.pts.map(([x, y]) => [round4(x), round4(y)] as Pt) })) });
  }, [send]);

  useEffect(() => {
    setBeamerSponsorPage(null);
    if (!supabase || !eventId) return;
    const channel = supabase.channel(drawChannelName(eventId), { config: { private: true, broadcast: { self: false } } });
    channelRef.current = channel;
    const countBeamers = () => {
      const state = channel.presenceState() as Record<string, { role?: string }[]>;
      setBeamers(Object.values(state).flat().filter((m) => m.role === 'beamer').length);
    };
    channel
      .on('broadcast', { event: 'draw' }, ({ payload }: { payload: DrawMsg }) => {
        if (payload?.t !== 'sponsor-page') return;
        if (Number.isFinite(payload.page) && payload.page >= 1) {
          setBeamerSponsorPage(Math.floor(payload.page));
        }
      })
      .on('presence', { event: 'sync' }, countBeamers)
      .subscribe((status: string) => {
        readyRef.current = status === 'SUBSCRIBED';
        setLinked(readyRef.current);
        if (readyRef.current) {
          sendSync();
          send({ t: 'hello' });
          countBeamers();
        }
      });
    // Safety net: resend now and then (lost packets, beamer reloaded).
    const resend = window.setInterval(() => { if (drawRef.current.strokes.length) sendSync(); }, 6000);
    return () => { window.clearInterval(resend); readyRef.current = false; channelRef.current = null; setLinked(false); setBeamers(0); void supabase?.removeChannel(channel); };
  }, [eventId, sendSync]);

  // A new page (or a non-PDF screen) starts with a clean sheet.
  useEffect(() => {
    pending.current.clear();
    setSync({ key: drawKey, strokes: [] });
    send({ t: 'clear', key: drawKey });
  }, [drawKey, send]);

  const begin = (stroke: Stroke) => {
    if (!keyRef.current) return;
    setSync(applyDrawMsg(drawRef.current, { t: 'pts', key: keyRef.current, id: stroke.id, color: stroke.color, w: stroke.w, pts: stroke.pts }));
    pending.current.set(stroke.id, { color: stroke.color, w: stroke.w, pts: [...stroke.pts] });
    flush();
  };
  const extend = (id: string, pts: Pt[]) => {
    const s = drawRef.current.strokes.find((x) => x.id === id); if (!s) return;
    setSync(applyDrawMsg(drawRef.current, { t: 'pts', key: keyRef.current, id, color: s.color, w: s.w, pts }));
    const p = pending.current.get(id) ?? { color: s.color, w: s.w, pts: [] };
    p.pts.push(...pts); pending.current.set(id, p);
    if (flushTimer.current === undefined) flushTimer.current = window.setTimeout(flush, 40);
  };
  const end = () => flush();
  const undo = () => { flush(); setSync(applyDrawMsg(drawRef.current, { t: 'undo', key: keyRef.current })); send({ t: 'undo', key: keyRef.current }); };
  const clear = () => { flush(); setSync({ key: keyRef.current, strokes: [] }); send({ t: 'clear', key: keyRef.current }); };
  const sendTest = () => send({ t: 'test' });

  return {
    strokes: draw.key === drawKey ? draw.strokes : [], enabled: enabled && Boolean(drawKey), setEnabled, color, setColor, width, setWidth, begin, extend, end, undo, clear,
    beamers, linked, sendTest, sponsorPage: beamerSponsorPage,
  };
}
