import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const WIDTH = 1920;
const HEIGHT = 1080;

/**
 * Host preview of the beamer: lay the screen out at beamer size and shrink it as one picture,
 * so line breaks, sizes and positions are the same as on the projector.
 */
export default function ScaledStage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(Math.min(el.clientWidth / WIDTH, el.clientHeight / HEIGHT));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
    <div style={{ position: 'absolute', left: '50%', top: '50%', width: WIDTH, height: HEIGHT, transform: `translate(-50%, -50%) scale(${scale})` }}>{children}</div>
  </div>;
}
