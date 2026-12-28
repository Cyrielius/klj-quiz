/**
 * A pause or hand-in moment chosen directly on the control panel.
 *
 * It is shown temporarily on the beamer without moving the draaiboek cursor.
 * The active frame's page is kept in presentation_message so returning to the
 * quiz (or handling another overlay) restores the exact same page.
 * No database change is needed: presentation_message is a free text column,
 * just like the sponsors and standings encodings.
 */
export type DirectOverlayKind = 'pause' | 'submission';

export interface DirectOverlay {
  /** Page of the draaiboek cursor before this temporary screen was shown. */
  prevPage: number;
  kind: DirectOverlayKind;
  /** Chosen draaiboek step (undefined for the generic screen). */
  stepId?: string;
  /** Text on a website screen; empty for a PDF slide. */
  text: string;
}

const DIRECT_PREFIX = '__klj-direct-v1__:';

const safeDecode = (value: string): string => {
  try { return decodeURIComponent(value); } catch { return ''; }
};

export function encodeDirectOverlay(overlay: DirectOverlay): string {
  const page = Math.max(1, Math.floor(Number(overlay.prevPage) || 1));
  const step = overlay.stepId ? encodeURIComponent(overlay.stepId) : '-';
  return `${DIRECT_PREFIX}${page}:${overlay.kind}:${step}:${encodeURIComponent(overlay.text)}`;
}

export function parseDirectOverlay(message: string | undefined | null): DirectOverlay | null {
  const raw = message ?? '';
  if (!raw.startsWith(DIRECT_PREFIX)) return null;
  const [pageRaw, kind, stepRaw, ...textParts] = raw.slice(DIRECT_PREFIX.length).split(':');
  if (kind !== 'pause' && kind !== 'submission') return null;
  return {
    prevPage: Math.max(1, Math.floor(Number(pageRaw) || 1)),
    kind,
    stepId: stepRaw && stepRaw !== '-' ? safeDecode(stepRaw) : undefined,
    text: safeDecode(textParts.join(':')),
  };
}

/**
 * A quick screen (black, pause, hand-in, standings, sponsors) shown from the control
 * panel without moving the draaiboek cursor. The marker lives in presentation_message so
 * the host and the beamer can tell a quick screen apart from a normal draaiboek step
 * (a timeline "Zwart scherm" or "Pauze" step is NOT a quick screen).
 */
const QUICK_PREFIX = '__klj-quick-v1__:';
export const encodeQuickMessage = (payload = ''): string => `${QUICK_PREFIX}${payload}`;
export const isQuickMessage = (message: string | null | undefined): boolean => Boolean(message && message.startsWith(QUICK_PREFIX));
export const stripQuickMessage = (message: string | null | undefined): string => {
  const raw = message ?? '';
  return raw.startsWith(QUICK_PREFIX) ? raw.slice(QUICK_PREFIX.length) : raw;
};

/** The text the audience sees on a pause/message screen, without direct-overlay or quick metadata. */
export function presentationMessageText(message: string | undefined | null, fallback: string): string {
  const raw = message ?? '';
  const direct = parseDirectOverlay(raw);
  if (direct) return direct.text || fallback;
  // Internal overlay payloads are transport metadata, never audience copy.
  // Fail closed for malformed/partial payloads too: displaying the raw value
  // would expose strings such as __klj-direct-v1__:89:pause:... on the projector.
  if (raw.includes(DIRECT_PREFIX)) return fallback;
  const clean = stripQuickMessage(raw);
  return clean || fallback;
}
