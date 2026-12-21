/**
 * Prize ceremony ("prijsuitreiking"). Pure logic shared by host and beamer.
 *
 * Every place is revealed one by one, starting at the LAST place and working up
 * (…, 4, 3), then straight to the winner (1), then 2. A table on the left fills up
 * as places are revealed; the revealed team appears big on the right with its prize.
 */
export type PrizeAnimation = 'pop' | 'confetti' | 'fireworks' | 'spotlight' | 'shine';
export const PRIZE_ANIMATIONS: { id: PrizeAnimation; label: string }[] = [
  { id: 'pop', label: 'Pop (eenvoudig)' }, { id: 'confetti', label: 'Confetti' }, { id: 'fireworks', label: 'Vuurwerk' },
  { id: 'spotlight', label: 'Spotlight' }, { id: 'shine', label: 'Glans (goud)' },
];
/** place 0 = "whoever is last" (the funny booby prize). Any other number = that exact place. */
export interface Prize { place: number; prize: string; animation: PrizeAnimation }
/** The tiebreak prize ("schiftingsvraag") is its own prize, not a place. */
export const TIEBREAK_PLACE = -1;
export const isTiebreakPlace = (place: number) => place === TIEBREAK_PLACE;
export const hasTiebreakPrize = (prizes: Prize[] | undefined | null): boolean => Boolean(prizes?.some((p) => p.place === TIEBREAK_PLACE));
export type CeremonyOrder = 'winnerFirst' | 'classic';
/** start = first place to reveal (the worst one shown); 0 = begin at the very last place, i.e. everybody. */
export interface CeremonyConfig { start: number; order: CeremonyOrder }
export const DEFAULT_CEREMONY: CeremonyConfig = { start: 0, order: 'winnerFirst' };

/** Full ranking override used by the host's 'Alles tonen' shortcut. */
export const ceremonyConfigForRevealAll = (cfg: CeremonyConfig): CeremonyConfig => ({ ...cfg, start: 0 });

export const defaultAnimation = (place: number): PrizeAnimation => (place === 1 ? 'confetti' : 'pop');

interface StepLike { ceremonyStart?: number; ceremonyPlaces?: number; ceremonyOrder?: CeremonyOrder; ceremonySecondApart?: boolean; ceremonyPrizes?: Prize[] }
export function ceremonyConfigOf(step: StepLike | undefined | null): CeremonyConfig {
  const start = Math.floor(step?.ceremonyStart ?? step?.ceremonyPlaces ?? 0); // ceremonyPlaces = how older plans stored "top N"
  return { start: Number.isFinite(start) && start > 0 ? Math.min(start, 99) : 0, order: step?.ceremonyOrder ?? (step?.ceremonySecondApart ? 'classic' : 'winnerFirst') };
}

/** The worst place that will be revealed. */
export const startPlaceOf = (teamCount: number, cfg: CeremonyConfig) => Math.max(1, cfg.start > 0 ? Math.min(cfg.start, Math.max(1, teamCount)) : Math.max(1, teamCount));
export const isLastPlace = (place: number, teamCount: number) => teamCount > 1 && place === teamCount;

/** Prize of a place. The "last place" prize (place 0) applies to whoever is last. */
export function prizeFor(prizes: Prize[] | undefined, place: number, teamCount = 0): { prize: string; animation: PrizeAnimation | null; hasPrize: boolean } {
  const exact = prizes?.find((x) => x.place === place);
  const p = exact ?? (isLastPlace(place, teamCount) ? prizes?.find((x) => x.place === 0) : undefined);
  const text = p?.prize?.trim() ?? '';
  return { prize: text, animation: p ? p.animation : null, hasPrize: Boolean(p && text) };
}
/** Which animation plays when this place appears: the prize's own, or a light one when there is no prize. */
export function animationFor(prizes: Prize[] | undefined, place: number, teamCount: number): PrizeAnimation {
  const p = prizeFor(prizes, place, teamCount);
  if (p.hasPrize) return p.animation ?? defaultAnimation(place);
  return place === 1 ? defaultAnimation(1) : 'pop'; // no prize: light animation (the winner always celebrates)
}

/**
 * Reveal order, one entry per press of "Volgende":
 *   winnerFirst: last, …, 4, 3, then the winner (1), then 2.   classic: last, …, 3, 2, 1.
 */
export function ceremonyEvents(teamCount: number, cfg: CeremonyConfig = DEFAULT_CEREMONY): number[][] {
  const n = startPlaceOf(teamCount, cfg);
  const events: number[][] = [];
  for (let p = n; p >= 3; p--) events.push([p]);
  if (n >= 2) { if (cfg.order === 'classic') events.push([2], [1]); else events.push([1], [2]); }
  else events.push([1]);
  return events;
}
/** Places visible after k events (k = 0 means: only the title screen). */
export const revealedPlaces = (events: number[][], k: number): number[] => events.slice(0, Math.max(0, k)).flat();
/** True once a particular place has appeared; stays true for later reveal steps. */
export const hasRevealedPlace = (events: number[][], k: number, place: number): boolean => revealedPlaces(events, k).includes(place);

/** Keep the private finalists preview only while the next preview frame still belongs to this reveal step. */
export const shouldShowPrivateTopTwoPreview = (
  placeThreeRevealed: boolean,
  currentStepIndex: number,
  previewFrame?: { stepIndex: number; finalRanking?: boolean } | null,
): boolean => Boolean(placeThreeRevealed && previewFrame && previewFrame.stepIndex === currentStepIndex && !previewFrame.finalRanking);
/** The private preview reads the persisted podium message normally, but must fall back
 * to the current frame's reveal counter while a temporary host overlay is active. */
export const ceremonyRevealCountForPreview = (
  messageReveal: number | null,
  overlayActive: boolean,
  frameReveal: number | null,
): number | null => overlayActive ? frameReveal : messageReveal;

export const encodeCeremony = (k: number, cfg: CeremonyConfig, podiumIntro = false) => `podium:${k}:${cfg.start}:${cfg.order === 'classic' ? 'c' : 'w'}${podiumIntro ? ':i' : ''}`;
export function parseCeremony(message: string | undefined | null): { k: number; cfg: CeremonyConfig; podiumIntro: boolean } | null {
  const m = /^podium:(\d+):(\d+):([wc])(:i)?$/.exec(message ?? '');
  return m ? { k: Number(m[1]), cfg: { start: Number(m[2]), order: m[3] === 'c' ? 'classic' : 'winnerFirst' }, podiumIntro: Boolean(m[4]) } : null;
}
export const placeWord = (place: number, teamCount: number): string => {
  if (isTiebreakPlace(place)) return 'de schiftingsvraag';
  return place === 1 ? 'de winnaar' : isLastPlace(place, teamCount) ? 'de laatste plaats' : `plaats ${place}`;
};

/** First screen announcing that the schiftingsvraag winner is about to be revealed. */
export const encodeTiebreakAnnouncement = () => 'schifting:aankondiging';
export const parseTiebreakAnnouncement = (message: string | undefined | null): boolean => message === 'schifting:aankondiging';
/** The second screen reveals the winner and the correct answer. */
export const encodeTiebreakCard = () => 'schifting:kaart';
export const parseTiebreakCard = (message: string | undefined | null): boolean => /^schifting:(kaart|1)$/.test(message ?? '');
