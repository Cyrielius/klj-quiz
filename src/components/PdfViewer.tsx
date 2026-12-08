import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { loadPdf } from '../lib/pdf';

interface Props {
  /** Stable id used for caching (asset id). */
  cacheKey: string;
  url: string;
  /** 1-based page number. Clamped to the real page count. */
  page: number;
  /** Background around the page ("letterbox"). */
  background?: string;
  className?: string;
  onLoaded?: (numPages: number) => void;
  onError?: (message: string) => void;
  /** Rendered exactly on top of the page (same size as the page), e.g. a drawing layer. */
  children?: ReactNode;
}

/** Draws one PDF page, scaled to fit its container. Page changes never flicker. */
export default function PdfViewer({ cacheKey, url, page, background = '#1a1b17', className, onLoaded, onError, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const renderToken = useRef(0);
  const callbacks = useRef({ onLoaded, onError });
  callbacks.current = { onLoaded, onError };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!size.w || !size.h) return;
    const token = ++renderToken.current;
    let cancelled = false;
    (async () => {
      try {
        const doc = await loadPdf(cacheKey, url);
        if (cancelled || token !== renderToken.current) return;
        callbacks.current.onLoaded?.(doc.numPages);
        const pageNumber = Math.min(Math.max(1, Math.floor(page) || 1), doc.numPages);
        const pdfPage = await doc.getPage(pageNumber);
        const base = pdfPage.getViewport({ scale: 1 });
        const fit = Math.min(size.w / base.width, size.h / base.height);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: fit * dpr });
        // Render off-screen, then swap in one step: no blank flash between pages.
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.floor(viewport.width));
        off.height = Math.max(1, Math.floor(viewport.height));
        const ctx = off.getContext('2d');
        if (!ctx) throw new Error('Canvas wordt niet ondersteund door deze browser.');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, off.width, off.height);
        await pdfPage.render({ canvasContext: ctx, viewport, canvas: off } as never).promise;
        if (cancelled || token !== renderToken.current) return;
        const visible = canvasRef.current;
        if (!visible) return;
        visible.width = off.width;
        visible.height = off.height;
        visible.getContext('2d')?.drawImage(off, 0, 0);
        setStage({ w: Math.round(off.width / dpr), h: Math.round(off.height / dpr) });
        setState('ready');
        setError('');
      } catch (e) {
        if (cancelled || token !== renderToken.current) return;
        const message = e instanceof Error ? e.message : 'PDF kon niet worden geladen.';
        setState('error');
        setError(message);
        callbacks.current.onError?.(message);
      }
    })();
    return () => { cancelled = true; };
  }, [cacheKey, url, page, size.w, size.h]);

  return (
    <div ref={wrapRef} className={`pdf-viewer ${className ?? ''}`} style={{ background }}>
      <div className="pdf-viewer-stage" style={{ width: stage.w || undefined, height: stage.h || undefined, visibility: state === 'ready' ? 'visible' : 'hidden' }}>
        <canvas ref={canvasRef} className="pdf-viewer-canvas" />
        {state === 'ready' && children}
      </div>
      {state === 'loading' && <div className="pdf-viewer-note">PDF laden…</div>}
      {state === 'error' && <div className="pdf-viewer-note pdf-viewer-error">PDF kon niet geladen worden.<small>{error}</small></div>}
    </div>
  );
}
