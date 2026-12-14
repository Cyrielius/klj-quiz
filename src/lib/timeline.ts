/**
 * Pure quiz-flow logic (no React, no network) so it can be tested in Node.
 *
 * The idea: the quiz plan ("draaiboek") is a list of steps. A PDF step that
 * shows pages 3–7 is expanded into five "frames". The host only ever moves one
 * frame forward or back, so there is exactly ONE "Volgende" and ONE "Vorige".
 */
import type { TimelineKind, TimelineStep } from '../types';
import { ceremonyConfigOf, ceremonyEvents, hasTiebreakPrize } from './ceremony';
import type { CeremonyOrder, Prize } from './ceremony';
import type { StandingsMode } from './sponsors';

export interface Frame { stepIndex: number; page: number | null; /** ceremony: number of reveal moments already shown (0 = title screen) */ reveal?: number }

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

export function buildFrames(timeline: TimelineStep[], pageCount: PageCountLookup, teamCount = 5, zuipbekerCount?: number): Frame[] {
  const frames: Frame[] = [];
  timeline.forEach((step, stepIndex) => {
    if (step.kind === 'sponsors') return; // the sponsor screen is shown on request (before the start / "Direct op de beamer"), not as a step in the flow
    if (step.kind === 'ceremony') {
      const events = ceremonyEvents(teamCount, ceremonyConfigOf(step), hasTiebreakPrize(step.ceremonyPrizes));
      for (let r = 0; r <= events.length; r++) frames.push({ stepIndex, page: null, reveal: r });
      return;
    }
    // The zuipbeker reveal is deliberately shorter than the normal ceremony:
    // title screen, third place, second place, winner. Never all places.
    if (step.kind === 'standings' && step.zuipbeker) {
      // Base the number of reveal moments on the actual ranking (all teams), not only on
      // the teams that are present: otherwise the winner can be unreachable.
      const count = zuipbekerCount != null ? zuipbekerCount : teamCount;
      const top = Math.min(3, Math.max(1, count));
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
  const exact = inStep.find(({ f }) => (f.reveal !== undefined ? f.reveal + 1 === page : f.page === null || f.page === page));
  if (exact) return exact.i;
  if (inStep[0].f.reveal !== undefined) return inStep[0].i;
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

// ---------- Placing the tiebreak reveal and the zuipbeker around the ceremony ----------

export type CeremonyPlacement = 'before' | 'after' | 'none';

export const isTiebreakRevealStep = (step: TimelineStep): boolean =>
  step.kind === 'pdf' && Boolean(step.tiebreakReveal);

export const isZuipbekerStep = (step: TimelineStep): boolean =>
  step.kind === 'standings' && step.zuipbeker === true;

/** Move the tiebreak question/answer steps to before or after the ceremony, or take them out of the flow. */
export function placeTiebreakSteps(timeline: TimelineStep[], placement: CeremonyPlacement): TimelineStep[] {
  const extras = timeline.filter(isTiebreakRevealStep);
  if (!extras.length) return timeline;
  const rest = timeline.filter((s) => !isTiebreakRevealStep(s));
  if (placement === 'none') return rest;
  const ceremonyIndex = rest.findIndex((s) => s.kind === 'ceremony');
  if (ceremonyIndex < 0) return timeline;
  const at = placement === 'after' ? ceremonyIndex + 1 : ceremonyIndex;
  return [...rest.slice(0, at), ...extras, ...rest.slice(at)];
}

/** Put exactly one zuipbeker-standings step before or after the ceremony (or remove it). */
export function placeZuipbekerStep(timeline: TimelineStep[], placement: CeremonyPlacement, makeStep: () => TimelineStep): TimelineStep[] {
  const ceremony = timeline.find((s) => s.kind === 'ceremony');
  if (!ceremony) return timeline;
  const existing = timeline.find(isZuipbekerStep);
  const rest = timeline.filter((s) => !isZuipbekerStep(s));
  if (placement === 'none') return rest;
  const step = existing ?? makeStep();
  const ceremonyIndex = rest.indexOf(ceremony);
  const at = placement === 'after' ? ceremonyIndex + 1 : ceremonyIndex;
  return [...rest.slice(0, at), step, ...rest.slice(at)];
}


/** Cursor after removing a step. Keeps pointing at the same logical step. */
export function cursorAfterRemoval(current: number, removed: number, remainingLength: number): number {
  if (!Number.isInteger(current) || current < 0) return -1;
  if (remainingLength <= 0) return -1;
  if (current === removed) return Math.min(removed, remainingLength - 1);
  return current > removed ? current - 1 : current;
}

export const STEP_LABEL: Record<TimelineKind, string> = {
  pdf: 'Vragen / dia’s', submission: 'Indienmoment', black: 'Zwart scherm', pause: 'Pauze', standings: 'Tussenstand', music: 'Muziek', ceremony: 'Prijsuitreiking', sponsors: 'Sponsorscherm',
};

let counter = 0;
export const newStepId = () => `step-${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export type SegmentType = 'round' | 'sponsor' | 'slides' | 'answers' | 'tiebreakAnswer' | 'break' | 'black' | 'standings' | 'zuipbeker' | 'submission';
/** One block of pages in a PDF: "pages 3–12 are round 1", "page 13 is a sponsor", … */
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
  /** Page type from the JSON layout, passed on to the step (for export). */
  pageType?: string;
  /** break/black/submission only: text on the beamer, and what the quizmaster has to say. */
  message?: string;
  note?: string;
  /** tiebreakAnswer only: the page that re-shows the tiebreak question right before its answer. */
  tiebreakQuestionPage?: number;
  /** tiebreakAnswer only: own names for the two ceremony pages. */
  pageTitles?: { question?: string; answer?: string };
}
export type EndingKind = 'ceremony' | 'standings' | 'none';
export interface LayoutOptions { submissionText: string; ending: EndingKind; ceremonyStart: number; ceremonyOrder: CeremonyOrder; ceremonyPrizes: Prize[]; ceremonyTiebreak?: 'before' | 'after' | 'none'; ceremonyZuipbeker?: 'before' | 'after' | 'none' }

/** Turn the page layout into a complete plan. */
export function buildTimelineFromSegments(segments: Segment[], options: LayoutOptions): TimelineStep[] {
  const steps: TimelineStep[] = [];
  const reveals: Segment[] = [];
  // Exactly one hand-in per round: after the LAST block of that round (a break in the middle of a round splits it in blocks).
  const submitAfter = new Map<string, Segment>();
  for (const sg of segments) if (sg.type === 'round' && sg.roundId && sg.submission) submitAfter.set(sg.roundId, sg);
  for (const seg of segments) {
    // Screens that need no PDF page stand exactly where they are in the list.
    if (seg.type === 'break') { steps.push({ id: newStepId(), kind: 'pause', title: seg.title || 'Pauze', segment: 'break', pageType: 'break', ...(seg.message ? { message: seg.message } : {}), ...(seg.note?.trim() ? { notes: { step: seg.note } } : {}) }); continue; }
    if (seg.type === 'black') { steps.push({ id: newStepId(), kind: 'black', title: seg.title || 'Zwart scherm', segment: 'black', pageType: 'black', ...(seg.note?.trim() ? { notes: { step: seg.note } } : {}) }); continue; }
    if (seg.type === 'submission') { steps.push({ id: newStepId(), kind: 'submission', title: seg.title || 'Indienmoment', segment: 'submission', pageType: 'submission', message: seg.message?.trim() || options.submissionText || 'NU INDIENEN AUB', ...(seg.note?.trim() ? { notes: { step: seg.note } } : {}) }); continue; }
    if (seg.type === 'standings') { steps.push({ id: newStepId(), kind: 'standings', title: seg.title || 'Tussenstand', segment: 'standings', pageType: 'standings', standingsMode: seg.standingsMode ?? 'full', ...(seg.note?.trim() ? { notes: { step: seg.note } } : {}) }); continue; }
    if (seg.type === 'zuipbeker') { steps.push({ id: newStepId(), kind: 'standings', title: seg.title || 'Zuipbeker', segment: 'zuipbeker', pageType: 'zuipbeker', standingsMode: 'full', zuipbeker: true, ...(seg.note?.trim() ? { notes: { step: seg.note } } : {}) }); continue; }
    if (!seg.assetId) continue;
    if (seg.type === 'tiebreakAnswer') { reveals.push(seg); continue; } // never part of the normal flow: shown at the ceremony only
    const start = clampPage(seg.startPage);
    const end = Math.max(start, clampPage(seg.endPage, start));
    const base = { segment: seg.type, ...(seg.pageType ? { pageType: seg.pageType } : {}), ...(seg.roundId ? { roundId: seg.roundId } : {}) };
    if (seg.type === 'round' && seg.audioAssetId) {
      steps.push({ id: newStepId(), kind: 'music', title: `${seg.title} · muziek`, ...base, assetId: seg.assetId, page: start, endPage: start, audioAssetId: seg.audioAssetId, autoPlayMusic: true });
      if (end > start) steps.push({ id: newStepId(), kind: 'pdf', title: seg.title, ...base, assetId: seg.assetId, page: start + 1, endPage: end });
    } else {
      steps.push({ id: newStepId(), kind: 'pdf', title: seg.title, ...base, assetId: seg.assetId, page: start, endPage: end });
    }
    if (seg.type === 'round' && seg.roundId && submitAfter.get(seg.roundId) === seg) steps.push({ id: newStepId(), kind: 'submission', title: `${seg.title} · indienen`, roundId: seg.roundId, message: options.submissionText || 'NU INDIENEN AUB' });
    if (seg.type === 'round' && seg.standings) steps.push({ id: newStepId(), kind: 'standings', title: `Tussenstand na ${seg.title}`, roundId: seg.roundId, standingsMode: seg.standingsMode ?? 'order' });
  }
  // Ceremony prelude: the tiebreak question comes back, then (one click later) its answer.
  const revealSteps: TimelineStep[] = [];
  for (const seg of reveals) {
    if (seg.tiebreakQuestionPage) revealSteps.push({ id: newStepId(), kind: 'pdf', title: seg.pageTitles?.question || 'Schiftingsvraag', segment: 'tiebreakAnswer', tiebreakReveal: 'question', assetId: seg.assetId, page: clampPage(seg.tiebreakQuestionPage), endPage: clampPage(seg.tiebreakQuestionPage) });
    if (seg.startPage > 0) revealSteps.push({ id: newStepId(), kind: 'pdf', title: seg.pageTitles?.answer || 'Schiftingsvraag: het antwoord', segment: 'tiebreakAnswer', tiebreakReveal: 'answer', assetId: seg.assetId, page: clampPage(seg.startPage), endPage: clampPage(seg.startPage) });
  }
  const tiebreakPlacement = options.ceremonyTiebreak ?? 'before';
  const zuipbekerPlacement = options.ceremonyZuipbeker ?? 'none';
  const zuipbekerStep = (): TimelineStep => ({ id: newStepId(), kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true });
  if (options.ending === 'ceremony') {
    const ceremonyStep: TimelineStep = {
      id: newStepId(), kind: 'ceremony', title: 'Prijsuitreiking',
      ceremonyStart: Math.max(0, Math.floor(options.ceremonyStart) || 0),
      ceremonyOrder: options.ceremonyOrder, ceremonyPrizes: options.ceremonyPrizes,
      ...(tiebreakPlacement !== 'before' ? { ceremonyTiebreak: tiebreakPlacement } : {}),
      ...(zuipbekerPlacement !== 'none' ? { ceremonyZuipbeker: zuipbekerPlacement } : {}),
    };
    const before: TimelineStep[] = [];
    const after: TimelineStep[] = [];
    // A zuipbeker row already in the layout keeps its own place; do not add a second one.
    const hasZuipbekerSegment = segments.some((s) => s.type === 'zuipbeker');
    if (tiebreakPlacement === 'before') before.push(...revealSteps);
    if (tiebreakPlacement === 'after') after.push(...revealSteps);
    if (zuipbekerPlacement === 'before' && !hasZuipbekerSegment) before.push(zuipbekerStep());
    if (zuipbekerPlacement === 'after' && !hasZuipbekerSegment) after.push(zuipbekerStep());
    steps.push(...before, ceremonyStep, ...after);
  } else if (tiebreakPlacement === 'before') {
    steps.push(...revealSteps);
  }
  if (options.ending === 'standings') steps.push({ id: newStepId(), kind: 'standings', title: 'Eindstand', standingsMode: 'full' });
  return steps;
}

/** Read an existing plan back as a page layout, so the planner shows what you built earlier. */
export function segmentsFromTimeline(timeline: TimelineStep[], roundNames: Map<string, string>): { segments: Segment[]; ending: EndingKind; ceremonyStart: number; ceremonyOrder: CeremonyOrder; ceremonyPrizes: Prize[]; ceremonyTiebreak: 'before' | 'after' | 'none'; ceremonyZuipbeker: 'before' | 'after' | 'none'; submissionText: string } {
  const segments: Segment[] = [];
  let ending: EndingKind = 'none'; let ceremonyStart = 0; let ceremonyOrder: CeremonyOrder = 'winnerFirst'; let ceremonyPrizes: Prize[] = []; let submissionText = 'NU INDIENEN AUB';
  let ceremonyTiebreak: 'before' | 'after' | 'none' = 'before';
  let ceremonyZuipbeker: 'before' | 'after' | 'none' = 'none';
  for (let i = 0; i < timeline.length; i++) {
    const s = timeline[i];
    // A zuipbeker step is generated from the ceremony placement, but keep a manually placed one.
    if (isZuipbekerStep(s)) {
      if (timeline.some((x) => x.kind === 'ceremony')) {
        // With a ceremony the placement select owns it; do not show it twice.
        if (ceremonyZuipbeker === 'none') ceremonyZuipbeker = timeline.slice(0, i).some((x) => x.kind === 'ceremony') ? 'after' : 'before';
      } else {
        // No ceremony to hang it on: keep the step as a real row so saving keeps it.
        segments.push({ id: newStepId(), type: 'zuipbeker', title: s.title, assetId: '', startPage: 0, endPage: 0, ...(s.notes?.step ? { note: s.notes.step } : {}) });
      }
      continue;
    }
    const last = segments[segments.length - 1];
    if (s.kind === 'pause') { segments.push({ id: newStepId(), type: 'break', title: s.title, assetId: '', startPage: 0, endPage: 0, ...(s.message ? { message: s.message } : {}), ...(s.notes?.step ? { note: s.notes.step } : {}) }); continue; }
    if (s.kind === 'black') { segments.push({ id: newStepId(), type: 'black', title: s.title, assetId: '', startPage: 0, endPage: 0, ...(s.notes?.step ? { note: s.notes.step } : {}) }); continue; }
    if (s.kind === 'submission' && !s.roundId) { segments.push({ id: newStepId(), type: 'submission', title: s.title, assetId: '', startPage: 0, endPage: 0, message: s.message, ...(s.notes?.step ? { note: s.notes.step } : {}) }); continue; }
    if (s.kind === 'standings' && !s.roundId && !isZuipbekerStep(s) && i === timeline.length - 1) { ending = 'standings'; continue; }
    if (s.kind === 'standings' && !s.roundId && !isZuipbekerStep(s)) { segments.push({ id: newStepId(), type: 'standings', title: s.title, assetId: '', startPage: 0, endPage: 0, standingsMode: s.standingsMode ?? 'full', ...(s.notes?.step ? { note: s.notes.step } : {}) }); continue; }
    if (s.kind === 'pdf' && s.tiebreakReveal && s.assetId) {
      const next = timeline[i + 1];
      if (s.tiebreakReveal === 'question') {
        if (next?.tiebreakReveal === 'answer' && next.assetId) { segments.push({ id: newStepId(), type: 'tiebreakAnswer', title: 'Schiftingsvraag', assetId: s.assetId, startPage: clampPage(next.page), endPage: clampPage(next.page), tiebreakQuestionPage: clampPage(s.page), pageTitles: { question: s.title, answer: next.title } }); i++; }
        else segments.push({ id: newStepId(), type: 'tiebreakAnswer', title: 'Schiftingsvraag', assetId: s.assetId, startPage: 0, endPage: 0, tiebreakQuestionPage: clampPage(s.page), pageTitles: { question: s.title } });
      } else segments.push({ id: newStepId(), type: 'tiebreakAnswer', title: 'Schiftingsvraag: antwoord', assetId: s.assetId, startPage: clampPage(s.page), endPage: clampPage(s.page), pageTitles: { answer: s.title } });
      continue;
    }
    if ((s.kind === 'pdf' || (s.kind === 'music' && s.assetId)) && s.assetId) {
      const start = clampPage(s.page); const end = Math.max(start, clampPage(s.endPage, start));
      const continuesRound = s.kind === 'pdf' && last && last.type === 'round' && s.roundId && last.roundId === s.roundId && last.audioAssetId && last.endPage === last.startPage && last.assetId === s.assetId;
      if (continuesRound) { last.endPage = end; continue; }
      const type: SegmentType = s.segment ?? (s.roundId ? 'round' : 'slides');
      segments.push({ id: newStepId(), type, ...(s.pageType ? { pageType: s.pageType } : {}), title: (s.kind === 'music' ? s.title.replace(/ · muziek$/, '') : s.title) || (s.roundId ? roundNames.get(s.roundId) ?? 'Ronde' : 'Dia’s'), assetId: s.assetId, startPage: start, endPage: end, roundId: s.roundId, audioAssetId: s.kind === 'music' ? s.audioAssetId : undefined, submission: false, standings: false });
    } else if (s.kind === 'submission' && last?.type === 'round') { last.submission = true; if (s.message) submissionText = s.message; }
    else if (s.kind === 'standings' && s.roundId && last?.type === 'round') { last.standings = true; last.standingsMode = s.standingsMode ?? 'full'; }
    else if (s.kind === 'ceremony') { ending = 'ceremony'; const c = ceremonyConfigOf(s); ceremonyStart = c.start; ceremonyOrder = c.order; ceremonyPrizes = s.ceremonyPrizes ?? []; ceremonyTiebreak = s.ceremonyTiebreak ?? 'before'; if (s.ceremonyZuipbeker) ceremonyZuipbeker = s.ceremonyZuipbeker; }
    else if (s.kind === 'standings' && !s.roundId && i === timeline.length - 1) ending = 'standings';
  }
  return { segments, ending, ceremonyStart, ceremonyOrder, ceremonyPrizes, ceremonyTiebreak, ceremonyZuipbeker, submissionText };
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

/** Pages of the tiebreak answer must not be reachable from any other step (the answer may only appear at the ceremony). */
export function tiebreakLeakProblems(timeline: TimelineStep[], pageCount: PageCountLookup): PlanProblem[] {
  const guarded = new Set<string>();
  timeline.forEach((s) => { if (s.tiebreakReveal === 'answer' && s.assetId) guarded.add(`${s.assetId}|${clampPage(s.page)}`); });
  if (!guarded.size) return [];
  const out: PlanProblem[] = [];
  timeline.forEach((s, stepIndex) => {
    if (s.tiebreakReveal === 'answer') return;
    const r = stepPageRange(s, pageCount);
    if (!r || !s.assetId) return;
    for (let p = r.start; p <= r.end; p++) if (guarded.has(`${s.assetId}|${p}`)) out.push({ stepIndex, text: `“${s.title}” toont pagina ${p}, en dat is het antwoord op de schiftingsvraag. Dat mag pas bij de prijsuitreiking verschijnen.` });
  });
  return out;
}
