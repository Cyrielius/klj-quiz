/**
 * Pure quiz-flow logic (no React, no network) so it can be tested in Node.
 *
 * The idea: the quiz plan ("draaiboek") is a list of steps. A PDF step that
 * shows pages 3–7 is expanded into five "frames". The host only ever moves one
 * frame forward or back, so there is exactly ONE "Volgende" and ONE "Vorige".
 */
import type { PdfKind, TimelineKind, TimelineStep } from '../types';
import { ceremonyConfigOf, ceremonyEvents } from './ceremony';
import type { CeremonyOrder, Prize } from './ceremony';
import type { StandingsMode } from './sponsors';

export interface Frame { stepIndex: number; page: number | null; /** ceremony: number of reveal moments already shown (0 = title screen) */ reveal?: number; /** A separate blank-podium pause after place four and before place three. */ podiumIntro?: boolean; /** Unique cursor for repeated reveal counts within a ceremony step. */ cursor?: number; /** After a normal ceremony, show the full ranking once more. */ finalRanking?: boolean }

export type PageCountLookup = (assetId: string | undefined) => number | undefined;

export const clampPage = (value: unknown, fallback = 1): number => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 100000) : fallback;
};

/** Does this step show a PDF page? (pdf steps always; music steps only when they have a PDF.) */
export const stepShowsPdf = (step: Pick<TimelineStep, 'kind' | 'assetId'>): boolean =>
  step.kind === 'pdf' || step.kind === 'sponsors' || (step.kind === 'music' && Boolean(step.assetId));

/** First and last page this step shows. */
export function stepPageRange(step: TimelineStep, pageCount: PageCountLookup): { start: number; end: number } | null {
  if (!stepShowsPdf(step)) return null;
  const start = clampPage(step.page);
  const known = pageCount(step.assetId);
  let end = step.endPage != null ? clampPage(step.endPage, start) : (known ?? start);
  if (known) end = Math.min(end, known);
  return { start, end: Math.max(start, end) };
}

export function buildFrames(timeline: TimelineStep[], pageCount: PageCountLookup, teamCount = 5, zuipbekerCount?: number, zuipbekerRevealMode: 'top3' | 'winnerOnly' = 'top3'): Frame[] {
  const frames: Frame[] = [];
  timeline.forEach((step, stepIndex) => {
    if (step.kind === 'sponsors') return; // the sponsor screen is shown on request (before the start / "Direct op de beamer"), not as a step in the flow
    if (step.kind === 'ceremony') {
      // Only the normal places (1, 2, 3, …); the schiftingsvraag is its own step.
      const events = ceremonyEvents(teamCount, ceremonyConfigOf(step));
      for (let r = 0; r <= events.length; r++) {
        // Keep the original cursor values for all existing reveal screens.
        frames.push({ stepIndex, page: null, reveal: r, cursor: r + 1 });
        if (r > 0 && events[r - 1]?.includes(4)) frames.push({ stepIndex, page: null, reveal: r, podiumIntro: true, cursor: 1000 + r });
      }
      // One extra click after the last podium reveal returns to the complete ranking.
      frames.push({ stepIndex, page: null, reveal: events.length + 1, finalRanking: true, cursor: events.length + 2 });
      return;
    }
    if (step.kind === 'tiebreakCeremony') {
      // Announce the winner first, then reveal the team and the correct answer.
      frames.push({ stepIndex, page: null, reveal: 0 }, { stepIndex, page: null, reveal: 1 });
      return;
    }
    // The zuipbeker reveal is deliberately shorter than the normal ceremony:
    // title screen, third place, second place, winner. Never all places.
    if (step.kind === 'standings' && step.zuipbeker) {
      // Base the number of reveal moments on the actual ranking (all teams), not only on
      // the teams that are present: otherwise the winner can be unreachable.
      const count = zuipbekerCount != null ? zuipbekerCount : teamCount;
      const top = Math.min(zuipbekerRevealMode === 'winnerOnly' ? 1 : 3, Math.max(1, count));
      for (let r = 0; r <= top; r++) frames.push({ stepIndex, page: null, reveal: r });
      return;
    }
    const range = stepPageRange(step, pageCount);
    if (!range) { frames.push({ stepIndex, page: null }); return; }
    for (let p = range.start; p <= range.end; p++) frames.push({ stepIndex, page: p });
  });
  return frames;
}

/** Where are we? stepIndex = -1 means "not started". */
export function findFrameIndex(frames: Frame[], stepIndex: number, page: number): number {
  if (stepIndex < 0) return -1;
  const inStep = frames.map((f, i) => ({ f, i })).filter(({ f }) => f.stepIndex === stepIndex);
  if (!inStep.length) return -1;
  const exact = inStep.find(({ f }) => (f.cursor !== undefined ? f.cursor === page : f.reveal !== undefined ? f.reveal + 1 === page : f.page === null || f.page === page));
  if (exact) return exact.i;
  if (inStep[0].f.reveal !== undefined || inStep[0].f.page === null) return inStep[0].i;
  // The live page is outside the step's range: snap to the nearest page of that step.
  let best = inStep[0];
  for (const candidate of inStep) {
    if (Math.abs((candidate.f.page ?? 0) - page) < Math.abs((best.f.page ?? 0) - page)) best = candidate;
  }
  return best.i;
}

export const nextFrame = (frames: Frame[], index: number): Frame | null =>
  index + 1 < frames.length ? frames[index + 1] : null;

export const previousFrame = (frames: Frame[], index: number): Frame | null =>
  index > 0 ? frames[index - 1] : null;

/** Cursor after removing a step. Keeps pointing at the same logical step. */
export function cursorAfterRemoval(current: number, removed: number, remainingLength: number): number {
  if (!Number.isInteger(current) || current < 0) return -1;
  if (remainingLength <= 0) return -1;
  if (current === removed) return Math.min(removed, remainingLength - 1);
  return current > removed ? current - 1 : current;
}

export const STEP_LABEL: Record<TimelineKind, string> = {
  pdf: 'PDF', submission: 'Indienmoment', black: 'Zwart scherm', pause: 'Pauze', standings: 'Tussenstand', music: 'Muziek',
  ceremony: 'Prijsuitreiking rondes', tiebreakCeremony: 'Prijsuitreiking schiftingsvraag', sponsors: 'Sponsorscherm',
};

export const pdfKindLabel = (kind?: PdfKind): string =>
  kind === 'question' ? 'Vraag'
    : kind === 'answer' ? 'Antwoord'
      : kind === 'pause' ? 'Pauze'
        : kind === 'submission' ? 'Indienmoment'
          : 'Dia';
/** Human label for one step in lists (a PDF step shows whether it is a question, answer or slide). */
export const stepLabel = (step: Pick<TimelineStep, 'kind' | 'pdfKind' | 'zuipbeker'>): string => {
  if (step.kind === 'pdf') return pdfKindLabel(step.pdfKind);
  if (step.kind === 'standings' && step.zuipbeker) return 'Prijsuitreiking zuipbeker';
  if (step.kind === 'ceremony') return 'Prijsuitreiking rondes';
  return STEP_LABEL[step.kind];
};

export const isZuipbekerStep = (step: TimelineStep): boolean => step.kind === 'standings' && step.zuipbeker === true;

/** A pause: either a PDF pause slide or a website pause screen. */
export const isPauseStep = (step: Pick<TimelineStep, 'kind' | 'pdfKind'>): boolean =>
  step.kind === 'pause' || (step.kind === 'pdf' && step.pdfKind === 'pause');

/** A hand-in moment: either a PDF hand-in slide or a website hand-in screen. */
export const isSubmissionStep = (step: Pick<TimelineStep, 'kind' | 'pdfKind'>): boolean =>
  step.kind === 'submission' || (step.kind === 'pdf' && step.pdfKind === 'submission');

let counter = 0;
export const newStepId = () => `step-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export type SegmentType = 'question' | 'answer' | 'slide' | 'pdfPause' | 'pdfSubmission' | 'break' | 'black' | 'standings' | 'zuipbeker' | 'submission' | 'ceremony' | 'tiebreakCeremony';
/** One block of pages in a PDF ("pages 3–12 are a question row") or one screen without pages. */
export interface Segment {
  id: string;
  type: SegmentType;
  title: string;
  assetId: string;
  startPage: number;
  endPage: number;
  roundId?: string;
  submission?: boolean;
  standings?: boolean;
  standingsMode?: StandingsMode;
  audioAssetId?: string;
  /** break/black/submission only: text on the beamer, and what the quizmaster has to say. */
  message?: string;
  note?: string;
  /** Ceremony blocks: prize/start/order settings; tiebreakCeremony uses only the tiebreak prize (-1). */
  prizes?: Prize[];
  ceremonyStart?: number;
  ceremonyOrder?: CeremonyOrder;
}
export type EndingKind = 'ceremony' | 'standings' | 'none';
export interface LayoutOptions { submissionText: string; ending: EndingKind }

const pdfKindOfSegment = (type: SegmentType): PdfKind | null =>
  type === 'question' ? 'question'
    : type === 'answer' ? 'answer'
      : type === 'slide' ? 'slide'
        : type === 'pdfPause' ? 'pause'
          : type === 'pdfSubmission' ? 'submission'
            : null;

const noteOf = (seg: Segment) => (seg.note?.trim() ? { notes: { step: seg.note } } : {});

/** Turn the page layout into a complete plan. */
export function buildTimelineFromSegments(segments: Segment[], options: LayoutOptions): TimelineStep[] {
  const steps: TimelineStep[] = [];
  // Exactly one hand-in per round: after the LAST question block of that round (a break in the middle of a round splits it in blocks).
  const submitAfter = new Map<string, Segment>();
  for (const sg of segments) if (sg.type === 'question' && sg.roundId && sg.submission) submitAfter.set(sg.roundId, sg);
  for (const seg of segments) {
    // Screens that need no PDF page stand exactly where they are in the list.
    if (seg.type === 'break') { steps.push({ id: newStepId(), kind: 'pause', title: seg.title || 'Pauze', segment: 'break', ...(seg.message ? { message: seg.message } : {}), ...noteOf(seg) }); continue; }
    if (seg.type === 'black') { steps.push({ id: newStepId(), kind: 'black', title: seg.title || 'Zwart scherm', segment: 'black', ...noteOf(seg) }); continue; }
    if (seg.type === 'submission') { steps.push({ id: newStepId(), kind: 'submission', title: seg.title || 'Indienmoment', segment: 'submission', message: seg.message?.trim() || options.submissionText || 'NU INDIENEN AUB', ...noteOf(seg) }); continue; }
    if (seg.type === 'standings') { steps.push({ id: newStepId(), kind: 'standings', title: seg.title || 'Tussenstand', segment: 'standings', standingsMode: seg.standingsMode ?? 'full', ...noteOf(seg) }); continue; }
    if (seg.type === 'zuipbeker') { steps.push({ id: newStepId(), kind: 'standings', title: seg.title || 'Prijsuitreiking zuipbeker', segment: 'zuipbeker', standingsMode: 'full', zuipbeker: true, ...noteOf(seg) }); continue; }
    if (seg.type === 'ceremony') {
      steps.push({
        id: newStepId(), kind: 'ceremony', title: seg.title || 'Prijsuitreiking rondes', segment: 'ceremony',
        ceremonyStart: Math.max(0, Math.floor(seg.ceremonyStart ?? 0) || 0),
        ceremonyOrder: seg.ceremonyOrder ?? 'winnerFirst',
        ceremonyPrizes: seg.prizes ?? [], ...noteOf(seg),
      });
      continue;
    }
    if (seg.type === 'tiebreakCeremony') {
      steps.push({ id: newStepId(), kind: 'tiebreakCeremony', title: seg.title || 'Prijsuitreiking schiftingsvraag', segment: 'tiebreakCeremony', ceremonyPrizes: seg.prizes ?? [], ...noteOf(seg) });
      continue;
    }
    const pdfKind = pdfKindOfSegment(seg.type);
    if (!pdfKind || !seg.assetId) continue;
    const start = clampPage(seg.startPage);
    const end = Math.max(start, clampPage(seg.endPage, start));
    const base = { segment: pdfKind, pdfKind, ...(seg.roundId ? { roundId: seg.roundId } : {}) };
    if (seg.type === 'question' && seg.audioAssetId) {
      steps.push({ id: newStepId(), kind: 'music', title: `${seg.title} · muziek`, ...base, assetId: seg.assetId, page: start, endPage: start, audioAssetId: seg.audioAssetId, autoPlayMusic: true });
      if (end > start) steps.push({ id: newStepId(), kind: 'pdf', title: seg.title, ...base, assetId: seg.assetId, page: start + 1, endPage: end });
    } else {
      steps.push({ id: newStepId(), kind: 'pdf', title: seg.title, ...base, assetId: seg.assetId, page: start, endPage: end });
    }
    if (seg.type === 'question' && seg.roundId && submitAfter.get(seg.roundId) === seg) steps.push({ id: newStepId(), kind: 'submission', title: `${seg.title} · indienen`, roundId: seg.roundId, message: options.submissionText || 'NU INDIENEN AUB' });
    if (seg.type === 'question' && seg.standings) steps.push({ id: newStepId(), kind: 'standings', title: `Tussenstand na ${seg.title}`, roundId: seg.roundId, standingsMode: seg.standingsMode ?? 'order' });
  }
  if (options.ending === 'ceremony' && !steps.some((s) => s.kind === 'ceremony')) {
    steps.push({ id: newStepId(), kind: 'ceremony', title: 'Prijsuitreiking rondes', segment: 'ceremony', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] });
  }
  if (options.ending === 'standings') {
    const last = steps[steps.length - 1];
    if (!(last && last.kind === 'standings' && !last.roundId && !last.zuipbeker)) {
      steps.push({ id: newStepId(), kind: 'standings', title: 'Eindstand', standingsMode: 'full' });
    }
  }
  return steps;
}

/** Keep prizes/config that were already set when a plan is rebuilt from a layout or JSON. */
export function inheritCeremonyState(steps: TimelineStep[], oldTimeline: TimelineStep[]): TimelineStep[] {
  const oldCeremony = oldTimeline.find((s) => s.kind === 'ceremony');
  const oldTiebreak = oldTimeline.find((s) => s.kind === 'tiebreakCeremony');
  return steps.map((s) => {
    if (s.kind === 'ceremony' && oldCeremony && !(s.ceremonyPrizes ?? []).some((p) => p.place >= 0)) {
      return {
        ...s,
        ceremonyStart: oldCeremony.ceremonyStart ?? s.ceremonyStart,
        ceremonyOrder: oldCeremony.ceremonyOrder ?? s.ceremonyOrder,
        ceremonyPrizes: oldCeremony.ceremonyPrizes ?? s.ceremonyPrizes,
      };
    }
    if (s.kind === 'tiebreakCeremony' && oldTiebreak && !(s.ceremonyPrizes ?? []).some((p) => p.place < 0)) {
      return { ...s, ceremonyPrizes: oldTiebreak.ceremonyPrizes ?? s.ceremonyPrizes };
    }
    return s;
  });
}

/** Read an existing plan back as a layout of rows, so the planner shows what you built earlier. */
export function segmentsFromTimeline(timeline: TimelineStep[], roundNames: Map<string, string>): { segments: Segment[]; ending: EndingKind; submissionText: string } {
  const segments: Segment[] = [];
  let submissionText = 'NU INDIENEN AUB';
  for (const s of timeline) {
    if (s.kind === 'sponsors') continue;
    const last = segments[segments.length - 1];
    if (s.kind === 'pause') { segments.push({ id: newStepId(), type: 'break', title: s.title, assetId: '', startPage: 0, endPage: 0, ...(s.message ? { message: s.message } : {}), ...(s.notes?.step ? { note: s.notes.step } : {}) }); continue; }
    if (s.kind === 'black') { segments.push({ id: newStepId(), type: 'black', title: s.title, assetId: '', startPage: 0, endPage: 0, ...(s.notes?.step ? { note: s.notes.step } : {}) }); continue; }
    if (s.kind === 'submission') {
      if (s.roundId && last?.type === 'question' && last.roundId === s.roundId) { last.submission = true; if (s.message) submissionText = s.message; }
      else segments.push({ id: newStepId(), type: 'submission', title: s.title, assetId: '', startPage: 0, endPage: 0, message: s.message, ...(s.notes?.step ? { note: s.notes.step } : {}) });
      continue;
    }
    if (s.kind === 'standings') {
      if (!s.zuipbeker && s.roundId && last?.type === 'question' && last.roundId === s.roundId) { last.standings = true; last.standingsMode = s.standingsMode ?? 'full'; continue; }
      if (s.zuipbeker) segments.push({ id: newStepId(), type: 'zuipbeker', title: s.title, assetId: '', startPage: 0, endPage: 0, ...(s.notes?.step ? { note: s.notes.step } : {}) });
      else segments.push({ id: newStepId(), type: 'standings', title: s.title, assetId: '', startPage: 0, endPage: 0, standingsMode: s.standingsMode ?? 'full', ...(s.notes?.step ? { note: s.notes.step } : {}) });
      continue;
    }
    if (s.kind === 'ceremony') {
      segments.push({ id: newStepId(), type: 'ceremony', title: s.title, assetId: '', startPage: 0, endPage: 0, prizes: s.ceremonyPrizes ?? [], ceremonyStart: s.ceremonyStart ?? 0, ceremonyOrder: s.ceremonyOrder ?? 'winnerFirst', ...(s.notes?.step ? { note: s.notes.step } : {}) });
      continue;
    }
    if (s.kind === 'tiebreakCeremony') {
      segments.push({ id: newStepId(), type: 'tiebreakCeremony', title: s.title, assetId: '', startPage: 0, endPage: 0, prizes: s.ceremonyPrizes ?? [], ...(s.notes?.step ? { note: s.notes.step } : {}) });
      continue;
    }
    if ((s.kind === 'pdf' || (s.kind === 'music' && s.assetId)) && s.assetId) {
      const start = clampPage(s.page); const end = Math.max(start, clampPage(s.endPage, start));
      const pdfKind: PdfKind = s.pdfKind ?? (s.kind === 'music' ? 'question' : 'slide');
      const segType: SegmentType = pdfKind === 'pause' ? 'pdfPause' : pdfKind === 'submission' ? 'pdfSubmission' : pdfKind;
      // A music step that plays the first page of a question row is folded back into that row.
      if (s.kind === 'music') {
        segments.push({ id: newStepId(), type: segType, title: s.title.replace(/ · muziek$/, '') || (pdfKind === 'question' ? 'Vraag' : pdfKind === 'answer' ? 'Antwoord' : pdfKind === 'pause' ? 'Pauze' : pdfKind === 'submission' ? 'Indienmoment' : 'Dia’s'), assetId: s.assetId, startPage: start, endPage: end, roundId: s.roundId, audioAssetId: s.audioAssetId, submission: false, standings: false });
        continue;
      }
      if (last && last.audioAssetId && last.assetId === s.assetId && last.endPage === last.startPage && start === last.startPage + 1 && last.roundId === s.roundId) {
        last.endPage = end;
        continue;
      }
      const roundName = s.roundId ? roundNames.get(s.roundId) : undefined;
      const fallbackTitle = pdfKind === 'question' ? roundName ?? 'Vraag' : pdfKind === 'answer' ? (roundName ? `Antwoorden ${roundName}` : 'Antwoord') : pdfKind === 'pause' ? 'Pauze' : pdfKind === 'submission' ? (roundName ? `Indienen ${roundName}` : 'Indienmoment') : 'Dia’s';
      segments.push({ id: newStepId(), type: segType, title: s.title || fallbackTitle, assetId: s.assetId, startPage: start, endPage: end, roundId: s.roundId, submission: false, standings: false });
    }
  }
  const lastStep = [...timeline].reverse().find((s) => s.kind !== 'sponsors');
  const ending: EndingKind = timeline.some((s) => s.kind === 'ceremony') ? 'ceremony'
    : lastStep?.kind === 'standings' && !lastStep.roundId && !lastStep.zuipbeker ? 'standings' : 'none';
  return { segments, ending, submissionText };
}

/** When a quiz is copied, every file and round gets a new id. Point the plan at the new ones (and forget live-state like ticked sheets). */
export function remapTimeline(timeline: TimelineStep[], assetMap: Map<string, string>, roundMap: Map<string, string>): TimelineStep[] {
  return timeline.map((s) => {
    const { receivedTeamIds: _r, completed: _c, ...rest } = s;
    void _r; void _c;
    const out: TimelineStep = { ...rest, assetId: s.assetId ? assetMap.get(s.assetId) : undefined, audioAssetId: s.audioAssetId ? assetMap.get(s.audioAssetId) : undefined, roundId: s.roundId ? roundMap.get(s.roundId) : undefined };
    if (!out.assetId) delete out.assetId; if (!out.audioAssetId) delete out.audioAssetId; if (!out.roundId) delete out.roundId;
    return out;
  });
}

export interface PlanProblem { stepIndex: number; text: string }

/** Everything that would go wrong live, found in advance. */
export function checkTimeline(
  timeline: TimelineStep[],
  assetOk: (assetId: string, needPdf: boolean) => string | null,
  pageCount: PageCountLookup,
): PlanProblem[] {
  const problems: PlanProblem[] = [];
  const checkPdfRange = (step: TimelineStep, stepIndex: number, label: string) => {
    if (!step.assetId) return;
    const known = pageCount(step.assetId);
    if (!known) return;
    const start = clampPage(step.page);
    const end = step.endPage == null ? start : clampPage(step.endPage, start);
    if (start > known) {
      problems.push({ stepIndex, text: `${label}: startpagina ${start} bestaat niet (PDF heeft ${known} pagina’s).` });
    } else if (end > known) {
      problems.push({ stepIndex, text: `${label}: eindpagina ${end} bestaat niet (PDF heeft ${known} pagina’s).` });
    }
  };

  timeline.forEach((step, stepIndex) => {
    if (step.kind === 'pdf') {
      if (!step.assetId) { problems.push({ stepIndex, text: `“${step.title}”: geen PDF gekozen.` }); return; }
      const err = assetOk(step.assetId, true);
      if (err) problems.push({ stepIndex, text: `“${step.title}”: ${err}` });
      checkPdfRange(step, stepIndex, `“${step.title}”`);
    }
    if (step.kind === 'sponsors') {
      if (!step.assetId) problems.push({ stepIndex, text: 'Sponsorscherm: geen PDF gekozen.' });
      else {
        const err = assetOk(step.assetId, true);
        if (err) problems.push({ stepIndex, text: `Sponsorscherm: ${err}` });
        checkPdfRange(step, stepIndex, 'Sponsorscherm');
      }
    }
    if (step.kind === 'music') {
      if (!step.audioAssetId) problems.push({ stepIndex, text: `“${step.title}”: geen muziekbestand gekozen.` });
      else { const err = assetOk(step.audioAssetId, false); if (err) problems.push({ stepIndex, text: `“${step.title}”: ${err}` }); }
      if (step.assetId) {
        const err = assetOk(step.assetId, true);
        if (err) problems.push({ stepIndex, text: `“${step.title}”: ${err}` });
        checkPdfRange(step, stepIndex, `“${step.title}”`);
      }
    }
  });
  // Every pause and every hand-in moment must be its own slide: if another step shows the same page,
  // then two pauses (or a pause and a chapter) point at the same slide. Report it on the pause step.
  const slideUsers = new Map<string, number[]>();
  timeline.forEach((step, stepIndex) => {
    if (step.kind === 'sponsors' || !step.assetId || !stepPageRange(step, pageCount)) return;
    const range = stepPageRange(step, pageCount)!;
    for (let p = range.start; p <= range.end; p++) {
      const key = `${step.assetId}|${p}`;
      const users = slideUsers.get(key);
      if (users) users.push(stepIndex); else slideUsers.set(key, [stepIndex]);
    }
  });
  timeline.forEach((step, stepIndex) => {
    if (step.kind !== 'pdf' || (step.pdfKind !== 'pause' && step.pdfKind !== 'submission') || !step.assetId) return;
    const range = stepPageRange(step, pageCount);
    if (!range) return;
    const shared: number[] = [];
    for (let p = range.start; p <= range.end; p++) {
      const users = slideUsers.get(`${step.assetId}|${p}`) ?? [];
      if (users.some((u) => u !== stepIndex)) shared.push(p);
    }
    if (shared.length) problems.push({ stepIndex, text: `“${step.title}”: pagina ${shared.join(', ')} wordt ook al door een andere stap getoond. Elke pauze en elk indienmoment heeft een eigen dia nodig.` });
  });
  return problems;
}

// ---------- Speaker notes (what the quizmaster has to say) ----------

/** Key under which a frame's note is stored on its step. */
export const noteKey = (f: Frame): string => (f.page != null ? String(f.page) : f.reveal !== undefined ? `r${f.reveal}` : 'step');
export const noteFor = (timeline: TimelineStep[], f: Frame | null | undefined): string => (f ? timeline[f.stepIndex]?.notes?.[noteKey(f)] ?? '' : '');

/** Set (or clear, when text is blank) one note. */
export function withNote(timeline: TimelineStep[], stepIndex: number, key: string, text: string): TimelineStep[] {
  return timeline.map((s, i) => {
    if (i !== stepIndex) return s;
    const notes = { ...(s.notes ?? {}) };
    if (text.trim() === '') delete notes[key]; else notes[key] = text;
    const { notes: _old, ...rest } = s; void _old;
    return Object.keys(notes).length ? { ...rest, notes } : rest;
  });
}

const noteSlot = (s: TimelineStep, key: string): string => (/^\d+$/.test(key) && s.assetId ? `${s.assetId}|${key}` : `${s.kind}|${s.roundId ?? ''}|${key}${s.kind === 'pause' ? `|${s.title}` : ''}`);
/** Remember every note by where it belongs (file + page), so rebuilding the plan does not lose them. */
export function collectNotes(timeline: TimelineStep[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of timeline) for (const [k, v] of Object.entries(s.notes ?? {})) m.set(noteSlot(s, k), v);
  return m;
}
/** Put remembered notes back onto a (re)built plan. */
export function applyCollectedNotes(timeline: TimelineStep[], saved: Map<string, string>, pageCount: PageCountLookup): TimelineStep[] {
  if (!saved.size) return timeline;
  return timeline.map((s) => {
    const notes: Record<string, string> = {};
    const range = stepPageRange(s, pageCount);
    if (range) { for (let p = range.start; p <= range.end; p++) { const v = saved.get(noteSlot(s, String(p))); if (v) notes[String(p)] = v; } }
    else { const v = saved.get(noteSlot(s, 'step')); if (v) notes.step = v; if (s.kind === 'ceremony') for (let r = 0; r < 60; r++) { const t = saved.get(noteSlot(s, `r${r}`)); if (t) notes[`r${r}`] = t; } }
    return Object.keys(notes).length ? { ...s, notes } : s;
  });
}
