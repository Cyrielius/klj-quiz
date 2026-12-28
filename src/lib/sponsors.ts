/** Sponsor screen: pages of a PDF that rotate by themselves on the beamer. Encoded in the live message (no database change). */
import { stripQuickMessage } from './direct';
export interface SponsorConfig { seconds: number; start: number; end: number }
export const encodeSponsors = (c: SponsorConfig) => `sponsors:${Math.max(2, Math.round(c.seconds))}:${Math.max(1, Math.round(c.start))}:${Math.max(c.start, Math.round(c.end))}`;
export function parseSponsors(message: string | undefined | null): SponsorConfig | null {
  const m = /^sponsors:(\d+):(\d+):(\d+)$/.exec(stripQuickMessage(message) ?? '');
  return m ? { seconds: Math.max(2, Number(m[1])), start: Math.max(1, Number(m[2])), end: Math.max(Number(m[2]), Number(m[3])) } : null;
}
/** Which page is visible after `tick` rotations. */
export const sponsorPage = (c: SponsorConfig, tick: number) => c.start + (Math.max(0, tick) % (c.end - c.start + 1));

export interface SponsorTimelineStep {
  kind?: string;
  assetId?: string;
  page?: number;
  endPage?: number;
  intervalSeconds?: number;
}

export interface SponsorEventState {
  status?: string | null;
  presentation_mode?: string | null;
  presentation_message?: string | null;
  current_asset_id?: string | null;
  screen_override?: string | null;
  quiz_timeline?: SponsorTimelineStep[] | null;
}

/** The sponsor PDF step from the draaiboek, with its page range (clamped to the real page count when known). */
export function sponsorScreenForStep(step: SponsorTimelineStep | undefined | null, pageCount?: number): { assetId: string; config: SponsorConfig } | null {
  if (!step?.assetId) return null;
  const known = Number.isFinite(pageCount) && (pageCount ?? 0) >= 1 ? Math.floor(pageCount as number) : undefined;
  let start = Math.max(1, Math.floor(Number(step.page) || 1));
  if (known) start = Math.min(start, known);
  const configuredEnd = step.endPage != null ? Math.max(start, Math.floor(Number(step.endPage) || start)) : (known ?? start);
  const end = known ? Math.max(start, Math.min(configuredEnd, known)) : configuredEnd;
  const seconds = Math.max(2, Math.round(Number(step.intervalSeconds) || 8));
  return { assetId: step.assetId, config: { seconds, start, end } };
}

/**
 * While the quiz has not started yet, the beamer shows the sponsors instead of the
 * waiting ("Klaar") screen, as long as the wait screen is really what would be shown.
 * Any manual screen choice (black, pause, message, standings, sponsors, or the explicit
 * "Wachtscherm" choice stored in screen_override) wins and returns null here.
 */
export function preStartSponsorConfig(event: SponsorEventState | null | undefined, pageCount?: number): { assetId: string; config: SponsorConfig } | null {
  if (!event || event.status !== 'setup') return null;
  if (event.screen_override === 'waiting') return null;
  if (event.presentation_message) return null; // explicit sponsors, pause/message overlay, etc.
  const mode = event.presentation_mode ?? 'waiting';
  const waitingLike = mode === 'waiting' || ((mode === 'slides' || !mode) && !event.current_asset_id);
  if (!waitingLike) return null;
  const step = (event.quiz_timeline ?? []).find((s) => s.kind === 'sponsors' && s.assetId);
  return sponsorScreenForStep(step, pageCount);
}

/** "Standings" screen variants: hide the points so the audience cannot see how close it is. */
export type StandingsMode = 'full' | 'order' | 'top3' | 'hidden';
export const STANDINGS_MODES: { id: StandingsMode; label: string; hint: string }[] = [
  { id: 'order', label: 'Alleen de volgorde (zonder punten)', hint: 'Het publiek ziet wie vooraan staat, maar niet hoe dicht het is.' },
  { id: 'top3', label: 'Alleen de top 3 (zonder punten)', hint: 'Alleen de drie bovenaan, zonder punten.' },
  { id: 'hidden', label: 'Verborgen (geheim tot de prijsuitreiking)', hint: 'Een spanningsscherm zonder namen of punten.' },
  { id: 'full', label: 'Volledig (met punten)', hint: 'Namen en punten, zoals een gewone tussenstand.' },
];
export const encodeStandings = (m: StandingsMode) => `standings:${m}`;
export function parseStandings(message: string | undefined | null): StandingsMode {
  const m = /^standings:(full|order|top3|hidden)$/.exec(stripQuickMessage(message) ?? '');
  return (m?.[1] as StandingsMode) ?? 'full';
}
