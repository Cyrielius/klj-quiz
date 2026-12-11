/**
 * Tiebreak question ("schiftingsvraag"): the correct answer lives in the round's description as "schifting:<number>",
 * every team's guess is stored as that round's "points". It never counts as points; it only decides ties:
 * equal points → the team whose guess is closest to the answer ranks higher.
 */
export const TIEBREAK_PREFIX = 'schifting:';
export const isTiebreakRound = (round: { description?: string } | undefined | null): boolean => Boolean(round?.description?.startsWith(TIEBREAK_PREFIX));
export const tiebreakAnswerText = (round: { description?: string } | undefined | null): string => (isTiebreakRound(round) ? (round!.description ?? '').slice(TIEBREAK_PREFIX.length).trim() : '');
export function tiebreakAnswer(round: { description?: string } | undefined | null): number | null {
  const t = tiebreakAnswerText(round).replace(',', '.');
  if (!/^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(t)) return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 999999.99 ? n : null;
}
export const tiebreakDescription = (answer: string) => `${TIEBREAK_PREFIX}${answer.trim()}`;

export interface RankedTeam<T> { team: T; total: number; roundsScored: number; guess: number | null; diff: number | null; tied: boolean }

/** Who won the tiebreak question: the guess closest to the answer. Null when nobody guessed or there is no answer. */
export function tiebreakWinner<T>(ranked: RankedTeam<T>[]): RankedTeam<T> | null {
  let best: RankedTeam<T> | null = null;
  for (const row of ranked) {
    if (row.diff === null) continue;
    if (!best || row.diff < (best.diff ?? Infinity)) best = row;
  }
  return best;
}

/** Rank teams: points first, then closest tiebreak guess, then name. */
export function rankTeams<T extends { id: string; name: string }>(
  teams: T[],
  scores: { team_id: string; round_id: string; points: number | string }[],
  rounds: { id: string; description?: string }[],
): RankedTeam<T>[] {
  const tb = rounds.find(isTiebreakRound);
  const answer = tiebreakAnswer(tb);
  const rows = teams.map((team) => {
    const own = scores.filter((s) => s.team_id === team.id);
    const counted = own.filter((s) => s.round_id !== tb?.id);
    const total = counted.reduce((sum, s) => sum + Number(s.points || 0), 0);
    const g = tb ? own.find((s) => s.round_id === tb.id) : undefined;
    const guess = g !== undefined && g.points !== null && g.points !== undefined ? Number(g.points) : null;
    const diff = guess !== null && answer !== null ? Math.abs(guess - answer) : null;
    return { team, total, roundsScored: counted.length, guess, diff, tied: false };
  });
  rows.sort((a, b) => b.total - a.total || (a.diff ?? Infinity) - (b.diff ?? Infinity) || a.team.name.localeCompare(b.team.name));
  for (const r of rows) r.tied = rows.some((o) => o !== r && Math.abs(o.total - r.total) < 1e-9);
  return rows;
}
