import { PRIZE_ANIMATIONS, TIEBREAK_PLACE } from './ceremony';
import type { Prize } from './ceremony';
import type { PdfKind, TimelineKind, TimelineStep } from '../types';

export const TIMELINE_KINDS = new Set<TimelineKind>(['pdf', 'submission', 'black', 'pause', 'standings', 'music', 'ceremony', 'tiebreakCeremony', 'sponsors']);
const STANDINGS_MODES = new Set(['full', 'order', 'top3', 'hidden']);
const PRIZE_ANIMATION_IDS = new Set<string>(PRIZE_ANIMATIONS.map((animation) => animation.id));
const PDF_KINDS = new Set<PdfKind>(['question', 'answer', 'slide', 'pause', 'submission']);
/** Older plans used other names for the same rows; map them to the three simple types. */
const LEGACY_PDF_SEGMENTS: Record<string, PdfKind> = { round: 'question', question: 'question', answers: 'answer', answer: 'answer', slides: 'slide', slide: 'slide', sponsor: 'slide', tiebreakAnswer: 'slide' };
const SEGMENT_MAP: Record<string, NonNullable<TimelineStep['segment']>> = {
  round: 'question', question: 'question', answers: 'answer', answer: 'answer', slides: 'slide', slide: 'slide', sponsor: 'slide',
  break: 'break', black: 'black', standings: 'standings', zuipbeker: 'zuipbeker', submission: 'submission', ceremony: 'ceremony', tiebreakCeremony: 'tiebreakCeremony',
};

export function normalizePositivePage(value: unknown, fallback = 1): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(1_000_000, Math.floor(parsed)));
}

export function normalizeTimeline(value: unknown): TimelineStep[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  const result: TimelineStep[] = [];
  for (const [index, entry] of value.entries()) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Record<string, unknown> & Partial<TimelineStep>;
    if (!candidate.kind || !TIMELINE_KINDS.has(candidate.kind) || typeof candidate.title !== 'string') continue;

    const originalId = typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id.trim()
      : `recovered-step-${index + 1}`;
    let id = originalId;
    let suffix = 1;
    while (seenIds.has(id)) id = `${originalId}-${index + 1}-${suffix++}`;
    seenIds.add(id);

    const page = normalizePositivePage(candidate.page);
    const suppliedEndPageRaw = candidate.endPage == null ? undefined : Number(candidate.endPage);
    const suppliedEndPage = suppliedEndPageRaw !== undefined && Number.isFinite(suppliedEndPageRaw)
      ? Math.floor(Math.min(1_000_000, suppliedEndPageRaw))
      : undefined;
    const endPage = suppliedEndPage !== undefined ? Math.max(page, suppliedEndPage) : undefined;
    const step: TimelineStep = {
      id,
      kind: candidate.kind,
      title: candidate.title.trim() || `Stap ${index + 1}`,
    };

    if (typeof candidate.assetId === 'string' && candidate.assetId) step.assetId = candidate.assetId;
    if (candidate.kind === 'pdf' || candidate.kind === 'music' || candidate.kind === 'sponsors') {
      step.page = page;
      if (endPage !== undefined) step.endPage = endPage;
    }
    if (typeof candidate.message === 'string') step.message = candidate.message;
    if (typeof candidate.audioAssetId === 'string' && candidate.audioAssetId) step.audioAssetId = candidate.audioAssetId;
    if (typeof candidate.roundId === 'string' && candidate.roundId) step.roundId = candidate.roundId;
    if (typeof candidate.autoPlayMusic === 'boolean') step.autoPlayMusic = candidate.autoPlayMusic;
    if (typeof candidate.completed === 'boolean') step.completed = candidate.completed;
    if (Array.isArray(candidate.receivedTeamIds)) {
      step.receivedTeamIds = [...new Set(candidate.receivedTeamIds.filter((teamId): teamId is string => typeof teamId === 'string'))];
    }

    if (candidate.kind === 'pdf') {
      // New plans have pdfKind; old plans stored "segment" or "tiebreakReveal".
      const rawSegment = typeof candidate.segment === 'string' ? candidate.segment : undefined;
      const legacyReveal = candidate.tiebreakReveal === 'question' ? 'question' : candidate.tiebreakReveal === 'answer' ? 'answer' : undefined;
      const fromSegment = rawSegment ? LEGACY_PDF_SEGMENTS[rawSegment] : undefined;
      const pdfKind: PdfKind = (candidate.pdfKind && PDF_KINDS.has(candidate.pdfKind) ? candidate.pdfKind : undefined) ?? legacyReveal ?? fromSegment ?? 'slide';
      step.pdfKind = pdfKind;
      step.segment = pdfKind;
    } else if (typeof candidate.segment === 'string' && SEGMENT_MAP[candidate.segment]) {
      step.segment = SEGMENT_MAP[candidate.segment];
    }
    if (typeof candidate.pageType === 'string' && /^[a-z_]{1,30}$/.test(candidate.pageType)) step.pageType = candidate.pageType;
    // Speaker notes. This used to be dropped here, so they vanished at the first reload after saving.
    if (candidate.notes && typeof candidate.notes === 'object' && !Array.isArray(candidate.notes)) {
      const notes: Record<string, string> = {};
      for (const [k, v] of Object.entries(candidate.notes as Record<string, unknown>)) if (/^(\d{1,7}|r\d{1,3}|step)$/.test(k) && typeof v === 'string' && v.trim()) notes[k] = v.slice(0, 10_000);
      if (Object.keys(notes).length) step.notes = notes;
    }
    if (candidate.intervalSeconds !== undefined) {
      const seconds = Number(candidate.intervalSeconds);
      if (Number.isFinite(seconds)) step.intervalSeconds = Math.max(2, Math.min(120, Math.round(seconds)));
    }
    if (candidate.standingsMode && STANDINGS_MODES.has(candidate.standingsMode)) {
      step.standingsMode = candidate.standingsMode;
    }

    const legacyCeremonyStart = candidate.ceremonyPlaces;
    const ceremonyStartRaw = candidate.ceremonyStart ?? legacyCeremonyStart;
    if (ceremonyStartRaw !== undefined) {
      const ceremonyStart = Number(ceremonyStartRaw);
      if (Number.isFinite(ceremonyStart)) step.ceremonyStart = Math.max(0, Math.min(99, Math.floor(ceremonyStart)));
    }
    const ceremonyOrder = candidate.ceremonyOrder ?? (candidate.ceremonySecondApart ? 'classic' : undefined);
    if (ceremonyOrder === 'winnerFirst' || ceremonyOrder === 'classic') step.ceremonyOrder = ceremonyOrder;
    if (candidate.zuipbeker === true) step.zuipbeker = true;
    if (Array.isArray(candidate.ceremonyPrizes)) {
      step.ceremonyPrizes = candidate.ceremonyPrizes.flatMap((rawPrize) => {
        if (!rawPrize || typeof rawPrize !== 'object') return [];
        const prize = rawPrize as { place?: unknown; prize?: unknown; animation?: unknown };
        const place = Number(prize.place);
        if (!Number.isInteger(place) || (place !== TIEBREAK_PLACE && (place < 0 || place > 999)) || typeof prize.prize !== 'string') return [];
        const animation = typeof prize.animation === 'string' && PRIZE_ANIMATION_IDS.has(prize.animation)
          ? prize.animation as Prize['animation']
          : 'pop';
        return [{ place, prize: prize.prize.slice(0, 200), animation }];
      });
    }

    result.push(step);
  }
  // Older plans kept the schiftingsvraag card as the last reveal of the ceremony.
  // It is now its own draggable step: move that prize to a tiebreakCeremony step after the ceremony.
  const moved: Prize[] = [];
  let afterIndex = -1;
  const stripped = result.map((step, index) => {
    if (step.kind !== 'ceremony') return step;
    const tbPrizes = (step.ceremonyPrizes ?? []).filter((p) => p.place === TIEBREAK_PLACE);
    if (!tbPrizes.length) return step;
    moved.push(...tbPrizes);
    if (afterIndex < 0) afterIndex = index;
    return { ...step, ceremonyPrizes: (step.ceremonyPrizes ?? []).filter((p) => p.place !== TIEBREAK_PLACE) };
  });
  if (!moved.length) return stripped;
  const existingIndex = stripped.findIndex((s) => s.kind === 'tiebreakCeremony');
  if (existingIndex >= 0) {
    return stripped.map((s, index) => {
      if (index !== existingIndex) return s;
      const prizes = [...(s.ceremonyPrizes ?? [])];
      for (const p of moved) if (!prizes.some((x) => x.place === TIEBREAK_PLACE)) prizes.push(p);
      return { ...s, ceremonyPrizes: prizes };
    });
  }
  let tbId = `${stripped[afterIndex].id}-schifting`;
  while (seenIds.has(tbId)) tbId += '-x';
  seenIds.add(tbId);
  const out = [...stripped];
  out.splice(afterIndex + 1, 0, { id: tbId, kind: 'tiebreakCeremony', title: 'Prijsuitreiking schiftingsvraag', segment: 'tiebreakCeremony', ceremonyPrizes: moved });
  return out;
}
