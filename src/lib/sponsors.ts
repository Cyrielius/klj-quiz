/** Sponsor screen: pages of a PDF that rotate by themselves on the beamer. Encoded in the live message (no database change). */
export interface SponsorConfig { seconds: number; start: number; end: number }
export const encodeSponsors = (c: SponsorConfig) => `sponsors:${Math.max(2, Math.round(c.seconds))}:${Math.max(1, Math.round(c.start))}:${Math.max(c.start, Math.round(c.end))}`;
export function parseSponsors(message: string | undefined | null): SponsorConfig | null {
  const m = /^sponsors:(\d+):(\d+):(\d+)$/.exec(message ?? '');
  return m ? { seconds: Math.max(2, Number(m[1])), start: Math.max(1, Number(m[2])), end: Math.max(Number(m[2]), Number(m[3])) } : null;
}
/** Which page is visible after `tick` rotations. */
export const sponsorPage = (c: SponsorConfig, tick: number) => c.start + (Math.max(0, tick) % (c.end - c.start + 1));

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
  const m = /^standings:(full|order|top3|hidden)$/.exec(message ?? '');
  return (m?.[1] as StandingsMode) ?? 'full';
}
