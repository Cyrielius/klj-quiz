/** Live drawing on the beamer: tiny protocol over a Supabase Realtime broadcast channel (no database needed). */
export type Pt = [number, number]; // normalised 0..1 on the PDF page
export interface Stroke { id: string; color: string; w: number; pts: Pt[] } // w = line width as a fraction of page width
export interface DrawState { key: string; strokes: Stroke[] }
export type DrawMsg =
  | { t: 'hello' }
  | { t: 'test' }
  | { t: 'sponsor-page'; page: number }
  | { t: 'sync'; key: string; strokes: Stroke[] }
  | { t: 'pts'; key: string; id: string; color: string; w: number; pts: Pt[] }
  | { t: 'undo'; key: string }
  | { t: 'clear'; key: string };

export const drawChannelName = (eventId: string) => `quiz-draw-${eventId}`;
/** Identifies "this exact PDF page". Host and beamer must compute it identically. */
export const frameKey = (assetId: string | null | undefined, slide: unknown): string =>
  assetId ? `${assetId}:${Math.max(1, Math.floor(Number(slide) || 1))}` : '';

export const round4 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;

export function applyDrawMsg(state: DrawState, msg: DrawMsg): DrawState {
  if (msg.t === 'hello' || msg.t === 'test' || msg.t === 'sponsor-page') return state;
  const base: DrawState = msg.key === state.key ? state : { key: msg.key, strokes: [] };
  switch (msg.t) {
    case 'sync': return { key: msg.key, strokes: msg.strokes };
    case 'clear': return { key: msg.key, strokes: [] };
    case 'undo': return { ...base, strokes: base.strokes.slice(0, -1) };
    case 'pts': {
      const i = base.strokes.findIndex((s) => s.id === msg.id);
      if (i < 0) return { ...base, strokes: [...base.strokes, { id: msg.id, color: msg.color, w: msg.w, pts: msg.pts }] };
      const strokes = base.strokes.slice();
      strokes[i] = { ...strokes[i], pts: [...strokes[i].pts, ...msg.pts] };
      return { ...base, strokes };
    }
  }
}
