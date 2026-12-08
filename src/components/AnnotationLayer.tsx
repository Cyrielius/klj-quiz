import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Pt, Stroke } from '../lib/drawing';

interface Props {
  strokes: Stroke[];
  /** Host: lets the pointer draw. Beamer: read-only (clicks pass through). */
  interactive?: boolean;
  color?: string;
  width?: number;
  onBegin?: (stroke: Stroke) => void;
  onExtend?: (id: string, pts: Pt[]) => void;
  onEnd?: () => void;
}

/** Transparent canvas that exactly covers the PDF page. Coordinates are normalised, so any screen size matches. */
export default function AnnotationLayer({ strokes, interactive, color = '#e4007c', width = 0.006, onBegin, onExtend, onEnd }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const active = useRef<{ id: string; last: Pt } | null>(null);

  useEffect(() => {
    const el = ref.current; if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update); ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = ref.current; if (!el || !size.w || !size.h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    el.width = Math.round(size.w * dpr); el.height = Math.round(size.h * dpr);
    const ctx = el.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (!s.pts.length) continue;
      ctx.strokeStyle = s.color; ctx.fillStyle = s.color;
      const lw = Math.max(2, s.w * el.width);
      ctx.lineWidth = lw;
      if (s.pts.length === 1) { ctx.beginPath(); ctx.arc(s.pts[0][0] * el.width, s.pts[0][1] * el.height, lw / 2, 0, Math.PI * 2); ctx.fill(); continue; }
      ctx.beginPath(); ctx.moveTo(s.pts[0][0] * el.width, s.pts[0][1] * el.height);
      for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0] * el.width, s.pts[i][1] * el.height);
      ctx.stroke();
    }
  }, [strokes, size.w, size.h]);

  const toPt = (e: ReactPointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!interactive || e.button > 0) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPt(e);
    const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    active.current = { id, last: p };
    onBegin?.({ id, color, w: width, pts: [p] });
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const a = active.current; if (!a) return;
    const p = toPt(e);
    if (Math.hypot(p[0] - a.last[0], p[1] - a.last[1]) < 0.002) return;
    a.last = p; onExtend?.(a.id, [p]);
  };
  const up = () => { if (active.current) { active.current = null; onEnd?.(); } };
  return <canvas ref={ref} className={`annotation-layer ${interactive ? 'annotation-live' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />;
}
