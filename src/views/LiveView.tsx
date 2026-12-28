import { Eraser, Pencil, Presentation, RotateCcw, Undo2, AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, ExternalLink, FileText, ListChecks, LockKeyhole, MonitorPlay, Pause, RefreshCw, Trophy, Users, X } from 'lucide-react';
import type { Bundle, PresentationMode, TimelineStep } from '../types';
import type { Frame, PlanProblem } from '../lib/timeline';
import { STEP_LABEL, isPauseStep, isSubmissionStep, noteFor, noteKey, stepLabel, stepPageRange } from '../lib/timeline';
import { isQuickMessage, parseDirectOverlay } from '../lib/direct';
import { encodeZuipbeker, formatConsumptions, formatEuro, parseZuipbeker, zuipbekerHasRevealedPlace, zuipbekerRankBy, zuipbekerRanking } from '../lib/zuipbeker';
import { useEffect, useState } from 'react';
import { ceremonyConfigOf, ceremonyEvents, ceremonyRevealCountForPreview, shouldShowPrivateTopTwoPreview, encodeCeremony, encodeTiebreakAnnouncement, encodeTiebreakCard, hasRevealedPlace, parseCeremony, placeWord, prizeFor } from '../lib/ceremony';
import { isTiebreakRound, tiebreakAnswer, tiebreakWinner } from '../lib/tiebreak';
import { fmtPoints, isPdfAsset, participatingTeams, standings as computeStandings } from '../lib/helpers';
import { isSupabaseConfigured } from '../lib/supabase';
import { encodeSponsors, encodeStandings, parseSponsors, preStartSponsorConfig } from '../lib/sponsors';
import type { StandingsMode } from '../lib/sponsors';
import PdfViewer from '../components/PdfViewer';
import AnnotationLayer from '../components/AnnotationLayer';
import type { useBeamerLive } from '../lib/useBeamerLive';
import PresentationStage from '../presenter/PresentationStage';
import ScaledStage from '../components/ScaledStage';

export interface LiveProps {
  bundle: Bundle;
  timeline: TimelineStep[];
  frames: Frame[];
  frameIndex: number;
  mode: PresentationMode;
  overlayActive: boolean;
  busy: boolean;
  problems: PlanProblem[];
  pageCounts: Record<string, number>;
  scoreProgress: number;
  drawing: ReturnType<typeof useBeamerLive>;
  hasSponsors: boolean;
  sponsorsOnScreen: boolean;
  directStandingsMode: StandingsMode;
  awake: boolean;
  canStart: boolean;
  onResetQuiz: () => void;
  onStart: () => void;
  onNext: () => void;
  onPrev: () => void;
  onJump: (stepIndex: number) => void;
  onShowPauseSubmission: (stepIndex: number) => void;
  onCeremonyAction: (action: 'all' | 'restart' | 'skip') => void;
  onOverlay: (mode: 'black' | 'standings' | 'waiting' | 'message' | 'sponsors') => void;
  onBackToQuiz: () => void;
  onFinish: () => void;
  onReopen: () => void;
  onNote: (stepIndex: number, key: string, text: string) => void;
  onGo: (tab: 'teams' | 'plan' | 'scores') => void;
  onOpenPresenter: () => void;
  onCopyPresenterLink: () => void;
}

const teamAt = (rows: ReturnType<typeof computeStandings>, place: number) => rows[place - 1];
const presentationAssetCacheKey = (asset: Bundle['assets'][number] | null) =>
  asset ? `${asset.id}|${asset.storage_path ?? ''}|${asset.created_at ?? ''}` : '';
const MODE_TEXT: Record<PresentationMode, string> = { slides: 'Dia’s', black: 'Zwart scherm', standings: 'Tussenstand', waiting: 'Pauze', message: 'Indienmelding' };

export function LiveView(p: LiveProps) {
  const { bundle, timeline, frames, frameIndex } = p;
  const event = bundle.event!;
  const finished = event.status === 'finished';
  const started = frameIndex >= 0;
  const frame = started ? frames[frameIndex] : null;
  const step = frame ? timeline[frame.stepIndex] : undefined;
  const nextF = frameIndex + 1 < frames.length ? frames[frameIndex + 1] : null;
  const nextStep = nextF ? timeline[nextF.stepIndex] : undefined;
  const nextPreviewFrame = p.overlayActive ? (frame ?? (started ? null : frames[0] ?? null)) : nextF ?? (started ? null : frames[0] ?? null);
  const participating = bundle.teams.filter((t) => event.attendance_confirmed !== true || t.is_present === true);
  const standing = computeStandings(bundle);
  const presentCount = bundle.teams.filter((t) => t.is_present === true).length;
  // A step the host looks at privately: the beamer keeps showing whatever it shows now (also a black screen).
  const [previewStep, setPreviewStep] = useState<number | null>(null);
  // Picking a pause or hand-in slide: a real PDF slide from the page layout, never a separate website screen.
  const [slidePicker, setSlidePicker] = useState<'pause' | 'submission' | null>(null);
  useEffect(() => {
    if (!slidePicker) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSlidePicker(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slidePicker]);
  const noteFrame = started ? frame : frames[0] ?? null;
  // Every pause and hand-in moment, whether it is a PDF slide or a website screen, can be picked here.
  const pauseSteps = timeline.flatMap((s, i) => (isPauseStep(s) ? [{ step: s, index: i }] : []));
  const submissionSteps = timeline.flatMap((s, i) => (isSubmissionStep(s) ? [{ step: s, index: i }] : []));
  const directOverlay = parseDirectOverlay(event.presentation_message);
  const directStep = directOverlay?.stepId ? timeline.find((s) => s.id === directOverlay.stepId) : undefined;
  const directLabel = directOverlay ? (directStep?.title ?? (directOverlay.kind === 'pause' ? 'Pauzescherm' : 'Indienmoment')) : '';
  const showingPause = !finished && started && !p.overlayActive && Boolean(step && isPauseStep(step));
  const showingSubmission = !finished && started && !p.overlayActive && Boolean(step && isSubmissionStep(step));
  const genericPauseOn = !finished && started && p.overlayActive && p.mode === 'waiting' && !directOverlay;
  const genericSubmissionOn = !finished && started && p.overlayActive && p.mode === 'message' && !directOverlay;
  // A quick screen is active only when the host pressed a quick button (or B / .): the
  // temporary screen carries the quick marker (or is a direct pause/hand-in overlay).
  // A normal draaiboek step that happens to be black/pause/standings never lights a quick button.
  const quickOverlay = directOverlay !== null || isQuickMessage(event.presentation_message);
  const quickBlack = quickOverlay && p.mode === 'black';
  const quickStandings = quickOverlay && p.mode === 'standings' && !p.sponsorsOnScreen && !directOverlay;
  const quickSponsors = quickOverlay && p.sponsorsOnScreen;
  const quickPause = quickOverlay && (directOverlay?.kind === 'pause' || (p.mode === 'waiting' && !directOverlay));
  const quickSubmission = quickOverlay && (directOverlay?.kind === 'submission' || (p.mode === 'message' && !directOverlay));
  const quickBtn = (active: boolean) => `btn btn-small quick-btn ${active ? 'btn-quick-active' : 'btn-secondary'}`;
  const onScreenLabel = p.sponsorsOnScreen ? 'sponsors' : p.mode === 'black' && p.overlayActive ? 'zwart scherm' : directOverlay ? directLabel : (showingPause || showingSubmission) && step ? step.title : MODE_TEXT[p.mode];

  // What does the big button do?
  let nextLabel = 'Volgende';
  let nextHint = '';
  let nextAction: () => void = p.onNext;
  let nextDisabled = p.busy;
  if (finished) { nextLabel = 'Quiz afgerond'; nextDisabled = true; nextHint = 'Gebruik “Quiz heropenen” als je toch verder wil.'; }
  else if (!timeline.length) { nextLabel = 'Eerst een draaiboek maken'; nextDisabled = true; nextHint = 'Zonder draaiboek valt er niets te tonen.'; }
  else if (!started) {
    if (p.canStart) { nextLabel = 'Quiz starten'; nextAction = p.onStart; nextHint = `Toont meteen: ${timeline[0].title}`; }
    else { nextLabel = 'Wacht op de host'; nextDisabled = true; nextHint = 'De host start de quiz.'; }
  }
  else if (p.overlayActive) { nextLabel = 'Terug naar de quiz'; nextAction = p.onBackToQuiz; nextHint = 'Het scherm toont nu iets tijdelijks (zwart, pauze, indienmoment of tussenstand).'; }
  else if (step?.kind === 'submission' && nextF) { nextLabel = 'Indienmoment afronden'; nextHint = `Daarna: ${nextStep?.title ?? ''}`; }
  else if (nextF && nextStep && nextStep.kind === 'ceremony' && nextF.reveal !== undefined) {
    if (nextF.podiumIntro) {
      nextLabel = 'Podium klaarzetten';
      nextHint = 'Er verschijnt eerst een leeg podium, daarna onthul je de top drie.';
    } else if (nextF.finalRanking) {
      nextLabel = 'Volledige ranking';
      nextHint = 'Na de laatste onthulling verschijnen alle teams opnieuw in de volledige ranking.';
    } else {
      const ev = ceremonyEvents(standing.length, ceremonyConfigOf(nextStep));
      const places = nextF.reveal === 0 ? [] : ev[nextF.reveal - 1] ?? [];
      nextLabel = nextF.reveal === 0 ? 'Prijsuitreiking starten' : `Onthul ${places.map((pl) => placeWord(pl, standing.length)).join(' en ')}`;
      const cfgStep = nextStep;
      nextHint = places.length ? 'Onthult de volgende plaats op de beamer.' : 'Toont de titel “Prijsuitreiking”.';
    }
  } else if (nextF && nextStep) {
    const samePdf = nextF.stepIndex === frame!.stepIndex && nextF.page !== null;
    nextLabel = samePdf ? `Volgende pagina (${nextF.page})` : `Volgende: ${nextStep.title}`;
    nextHint = samePdf ? `Nog ${frames.filter((f, i) => i > frameIndex && f.stepIndex === frame!.stepIndex).length} pagina’s in deze stap.` : stepLabel(nextStep);
  } else { nextLabel = 'Quiz afronden'; nextAction = p.onFinish; nextHint = 'Zet de eindstand op de beamer.'; }

  const range = step ? stepPageRange(step, (id) => (id ? p.pageCounts[id] || undefined : undefined)) : null;
  const position = started && step
    ? `Stap ${frame!.stepIndex + 1} van ${timeline.length}${range && frame!.page !== null ? ` · pagina ${frame!.page} (${range.start}–${range.end})` : ''}${step?.kind === 'ceremony' && frame!.podiumIntro ? ' · podium klaarzetten' : step?.kind === 'ceremony' && frame!.reveal !== undefined ? ` · onthulling ${frame!.reveal} van ${frames.filter((f) => f.stepIndex === frame!.stepIndex && f.reveal !== undefined && !f.podiumIntro && !f.finalRanking).length - 1}` : ''}`
    : 'Nog niet gestart';

  return <div className="live-page">
    {!started && !finished && <section className="panel live-precheck">
      <div className="panel-heading"><div><h2><ListChecks size={19} /> Startcontrole</h2></div></div>
      <div className="check-list">
        <CheckRow ok={bundle.teams.length > 0} text={bundle.teams.length ? `${bundle.teams.length} teams ingeschreven` : 'Nog geen teams'} action="Teams" onClick={() => p.onGo('teams')} />
        <CheckRow ok={event.attendance_confirmed === true} warn text={event.attendance_confirmed ? `Aanwezigheid bevestigd: ${presentCount} teams doen mee` : 'Aanwezigheid nog niet bevestigd (alle teams tellen nu mee)'} action="Aanwezigheid" onClick={() => p.onGo('teams')} />
        <CheckRow ok={timeline.length > 0} text={timeline.length ? `${timeline.length} stappen in het draaiboek` : 'Het draaiboek is leeg'} action="Draaiboek" onClick={() => p.onGo('plan')} />
        <CheckRow ok={p.problems.length === 0} text={p.problems.length === 0 ? 'Alle bestanden en pagina’s zijn in orde' : `${p.problems.length} probleem${p.problems.length === 1 ? '' : 'en'} in het draaiboek: ${p.problems[0].text}`} action="Nakijken" onClick={() => p.onGo('plan')} />
        {isSupabaseConfigured && <CheckRow ok={p.drawing.beamers > 0} warn text={p.drawing.beamers > 0 ? `Beamerscherm verbonden (${p.drawing.beamers})` : 'Geen beamerscherm verbonden. Open de beamerlink op de beamercomputer.'} action="Beamer openen" onClick={p.onOpenPresenter} />}
        <div className="prestart-screen"><b>Wat toont de beamer tot de quiz start?</b>
          <button className={`btn btn-small ${!p.sponsorsOnScreen ? 'btn-active' : 'btn-secondary'}`} disabled={p.busy} onClick={() => { if (p.sponsorsOnScreen) p.onOverlay('waiting'); }}>Wachtscherm</button>
          <button className={`btn btn-small ${p.sponsorsOnScreen ? 'btn-active' : 'btn-secondary'}`} disabled={p.busy || !p.hasSponsors} title={p.hasSponsors ? '' : 'Stel eerst een sponsor-PDF in bij stap 5'} onClick={() => { if (!p.sponsorsOnScreen) p.onOverlay('sponsors'); }}>Sponsors (wisselen vanzelf)</button>
          {!p.hasSponsors && <small className="subtle-label">Geen sponsor-PDF ingesteld (stap 5 in de voorbereiding).</small>}
        </div>
      </div>
    </section>}

    {/* Snelbediening staat in een eigen balk in de normale flow: ze schuift nooit over de dia's. */}
    <div className="live-quickbar">
      <span className="live-quickbar-label">Snel:</span>
      <button className={quickBtn(quickBlack)} aria-pressed={quickBlack} disabled={p.busy} onClick={() => (quickBlack ? p.onBackToQuiz() : p.onOverlay('black'))} title={quickBlack ? 'Terug naar de quiz' : 'Toon een zwart scherm op de beamer (sneltoets B)'}><LockKeyhole size={14} /> Zwart scherm</button>
      <button className={quickBtn(quickPause)} aria-pressed={quickPause} disabled={p.busy || finished} onClick={() => (quickPause ? p.onBackToQuiz() : setSlidePicker('pause'))} title={finished ? 'De quiz is afgerond' : quickPause ? 'Terug naar de quiz' : 'Kies een pauze: een website-scherm of een pauze-dia uit je PDF (wordt direct getoond, het draaiboek blijft staan)'}><Pause size={14} /> Pauze <ChevronDown size={13} /></button>
      <button className={quickBtn(quickSubmission)} aria-pressed={quickSubmission} disabled={p.busy || finished} onClick={() => (quickSubmission ? p.onBackToQuiz() : setSlidePicker('submission'))} title={finished ? 'De quiz is afgerond' : quickSubmission ? 'Terug naar de quiz' : 'Kies een indienmoment: een website-scherm of een indienmoment-dia uit je PDF (wordt direct getoond, het draaiboek blijft staan)'}><FileText size={14} /> Indienmoment <ChevronDown size={13} /></button>
      <button className={quickBtn(quickStandings)} aria-pressed={quickStandings} disabled={p.busy} onClick={() => (quickStandings ? p.onBackToQuiz() : p.onOverlay('standings'))} title={quickStandings ? 'Terug naar de quiz' : 'Toon de tussenstand op de beamer'}><Trophy size={14} /> Tussenstand</button>
      {p.hasSponsors && <button className={quickBtn(quickSponsors)} aria-pressed={quickSponsors} disabled={p.busy} onClick={() => (quickSponsors ? p.onBackToQuiz() : p.onOverlay('sponsors'))} title={quickSponsors ? 'Terug naar de quiz' : 'Toon het sponsorscherm op de beamer'}><Presentation size={14} /> Sponsors</button>}
      <span className="live-quickbar-state">Nu op de beamer: <b>{onScreenLabel}</b>{quickOverlay && <em className="live-quickbar-back"> · nogmaals op de knop = terug naar de quiz</em>}</span>
    </div>

    <div className="live-grid">
      <section className="panel live-stage-panel">
        <div className="panel-heading"><div><h2>{finished ? 'Quiz afgerond' : directOverlay ? `Direct: ${directLabel}` : started ? (step?.title ?? '') : p.sponsorsOnScreen ? 'Sponsors' : 'Nog niets (wachtscherm)'}</h2></div><span className="max-points-pill">{p.sponsorsOnScreen ? 'Sponsors' : MODE_TEXT[p.mode]}</span></div>
        <BeamerMirror bundle={bundle} frame={frame} mode={started || finished || p.sponsorsOnScreen || p.overlayActive ? p.mode : 'waiting'} started={started} standing={standing} drawing={p.drawing} pageCounts={p.pageCounts} />
        <DrawToolbar d={p.drawing} canDraw={started && !finished && !p.overlayActive && p.mode === 'slides' && frame?.page != null} />
        <div className="live-position">{position}</div>
        <div className="live-nav">
          <button className="btn btn-secondary live-prev" disabled={!started || frameIndex <= 0 || p.busy || finished} onClick={p.onPrev} title="Vorige (←)"><ChevronLeft size={20} /> Vorige</button>
          <button className="btn btn-primary live-next" disabled={nextDisabled} onClick={nextAction} title="Volgende (→ of spatie)">{p.busy ? <RefreshCw size={20} className="spin" /> : <ChevronRight size={22} />}<span><strong>{p.busy ? 'Bezig…' : nextLabel}</strong>{nextHint && <small>{nextHint}</small>}</span></button>
        </div>
        <div className="live-keys">Sneltoetsen: <kbd>→</kbd> / <kbd>spatie</kbd> / <kbd>PageDown</kbd> = volgende · <kbd>←</kbd> / <kbd>PageUp</kbd> = vorige · <kbd>B</kbd> = zwart scherm. Werkt ook met een presentatieklikker.</div>
        {finished && <button className="btn btn-secondary btn-small" onClick={p.onReopen}>Quiz heropenen</button>}
      </section>

      <div className="live-side">
        {/* Spreektekst heeft een eigen vast vak in de zijkolom: ze schuift nooit over de dia's. */}
        {noteFrame && <section className="panel live-note-panel" aria-label="Spreektekst bij de huidige dia">
          <SpeakerNote frame={noteFrame} started={started} timeline={timeline} onSave={p.onNote} />
        </section>}

        <NextPreview bundle={bundle} timeline={timeline} frame={nextPreviewFrame} currentFrame={frame} overlayActive={p.overlayActive} started={started} pageCounts={p.pageCounts} />

        <section className="panel live-tools">
          <div className="live-tool-row"><span className={`beamer-lamp ${p.drawing.beamers > 0 ? 'lamp-on' : 'lamp-off'}`}><i />{isSupabaseConfigured ? (p.drawing.beamers > 0 ? `Beamer verbonden${p.drawing.beamers > 1 ? ` (${p.drawing.beamers})` : ''}` : p.drawing.linked ? 'Geen beamer verbonden' : 'Verbinding maken…') : 'Demo: geen apart beamerscherm'}</span>{isSupabaseConfigured && <button className="btn btn-secondary btn-small" disabled={p.drawing.beamers === 0} onClick={p.drawing.sendTest} title="Zet 5 seconden een testbeeld op de beamer">Testbeeld op beamer</button>}</div>
          <div className="live-tool-row"><span className={`beamer-lamp ${p.awake ? 'lamp-on' : 'lamp-off'}`}><i />{p.awake ? 'Scherm blijft aan' : 'Scherm kan uitgaan: klik of druk een toets om te activeren'}</span></div>
          <div className="live-tool-row"><button className="btn btn-secondary btn-small" onClick={() => p.onGo('scores')}><ClipboardList size={14} /> Punten invoeren</button>{isSupabaseConfigured && <><button className="btn btn-secondary btn-small" onClick={p.onOpenPresenter}><ExternalLink size={14} /> Beamer openen</button><button className="btn btn-secondary btn-small" onClick={p.onCopyPresenterLink}>Beamerlink kopiëren</button></>}</div>
          <div className="live-tool-row"><span className="subtle-label">Scores ingevuld: {p.scoreProgress}%</span>{started && !finished && <button className="btn btn-secondary btn-small" onClick={p.onFinish}><CheckCircle2 size={14} /> Quiz nu afronden</button>}</div>
          <div className="live-tool-row live-reset-row"><button className="btn btn-secondary btn-small" onClick={p.onResetQuiz} title="Terug naar voor de quiz begon (handig na een test)"><RotateCcw size={14} /> Opnieuw beginnen</button><small className="subtle-label">Voor een test: gaat terug naar “nog niet gestart”.</small></div>
        </section>
      </div>
    </div>

    <section className="panel live-outline">
      <div className="panel-heading"><div><h2><ListChecks size={19} /> Bekijk of spring naar een stap</h2></div><button className="btn btn-secondary btn-small" onClick={() => p.onGo('plan')}>Draaiboek aanpassen →</button></div>
      <p className="outline-hint">Klik op een stap om ze <b>alleen voor jou</b> te openen: de beamer blijft {p.mode === 'black' && p.overlayActive ? <b>zwart</b> : 'staan'}. Met <MonitorPlay size={13} /> toon je ze meteen aan het publiek.</p>
      <div className="outline-list">{timeline.flatMap((s, i) => s.kind === 'sponsors' ? [] : [{ s, i }]).map(({ s, i }, displayIndex) => { const r = stepPageRange(s, (id) => (id ? p.pageCounts[id] || undefined : undefined)); const live = started && frame!.stepIndex === i; const done = started && frame!.stepIndex > i; return <div key={s.id} className={`outline-item ${live ? 'outline-live' : ''} ${done ? 'outline-done' : ''}`}>
        <button className="outline-main" disabled={p.busy || finished} title="Alleen voor jou bekijken — de beamer verandert niet" onClick={() => { if (!live) setPreviewStep(i); }}><span className="outline-num">{String(displayIndex + 1).padStart(2, '0')}</span><span className="outline-title"><b>{s.title}</b><small>{stepLabel(s)}{r ? ` · p. ${r.start}${r.end > r.start ? `–${r.end}` : ''}` : ''}</small></span>{live && <span className="outline-tag">LIVE</span>}</button>
        <button className="outline-go" disabled={p.busy || finished || live} title="Meteen op de beamer tonen" onClick={() => s.kind === 'sponsors' ? p.onOverlay('sponsors') : p.onJump(i)}><MonitorPlay size={15} /></button>
      </div>; })}{!timeline.length && <div className="subtle-label">Nog geen stappen.</div>}</div>
    </section>

    <section className="panel host-standing-panel">
      <div className="panel-heading"><div><h2><Trophy size={19} /> Top van de ploegen</h2></div><span className="refresh-label"><Users size={14} /> {participating.length} teams</span></div>
      {standing.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>POS.</th><th>TEAM</th><th>RONDES</th><th>TOTAAL</th></tr></thead><tbody>{standing.map((row, i) => <tr key={row.team.id}><td><span className={`rank-badge ${i === 0 ? 'rank-1' : ''}`}>{i + 1}</span></td><td><strong>{row.team.name}</strong></td><td>{row.roundsScored}</td><td><strong>{fmtPoints(row.total)}</strong> pt</td></tr>)}</tbody></table></div> : <div className="subtle-label">Nog geen teams.</div>}
    </section>

    {previewStep !== null && timeline[previewStep] && <PrivatePreview bundle={bundle} timeline={timeline} index={previewStep} pageCounts={p.pageCounts} busy={p.busy} onClose={() => setPreviewStep(null)} onJump={(i) => { setPreviewStep(null); if (timeline[i]?.kind === 'sponsors') p.onOverlay('sponsors'); else p.onJump(i); }} />}
    {slidePicker && <SlidePicker
      kind={slidePicker}
      items={slidePicker === 'pause' ? pauseSteps : submissionSteps}
      count={(id) => (id ? p.pageCounts[id] || undefined : undefined)}
      busy={p.busy}
      finished={finished}
      canPlan={p.canStart}
      liveStepIndex={started && !p.overlayActive ? frame?.stepIndex ?? -1 : -1}
      directStepId={directOverlay?.kind === slidePicker ? directOverlay.stepId : undefined}
      genericLive={slidePicker === 'pause' ? genericPauseOn : genericSubmissionOn}
      onPick={(i) => { setSlidePicker(null); p.onShowPauseSubmission(i); }}
      onShowScreen={(mode) => { setSlidePicker(null); p.onOverlay(mode); }}
      onClose={() => setSlidePicker(null)}
      onGoPlan={() => { setSlidePicker(null); p.onGo('plan'); }}
    />}
  </div>;
}

/** Choose which pause or hand-in moment goes on the beamer: a PDF slide or a website screen. */
function SlidePicker({ kind, items, count, busy, finished, canPlan, liveStepIndex, directStepId, genericLive, onPick, onShowScreen, onClose, onGoPlan }: {
  kind: 'pause' | 'submission';
  items: { step: TimelineStep; index: number }[];
  count: (id?: string) => number | undefined;
  busy: boolean;
  finished: boolean;
  canPlan: boolean;
  liveStepIndex: number;
  directStepId?: string;
  genericLive: boolean;
  onPick: (stepIndex: number) => void;
  onShowScreen: (mode: 'waiting' | 'message') => void;
  onClose: () => void;
  onGoPlan: () => void;
}) {
  const isPause = kind === 'pause';
  const title = isPause ? 'Welke pauze wil je tonen?' : 'Welk indienmoment wil je tonen?';
  const emptyText = isPause
    ? 'In het draaiboek staan nog geen pauze-dia’s of website-pauzes.'
    : 'In het draaiboek staan nog geen indienmoment-dia’s of website-indienmomenten.';
  const genericTitle = isPause ? 'Standaard pauzescherm' : 'Standaard indienmoment';
  const genericText = isPause ? 'PAUZE' : 'NU INDIENEN AUB';
  return <div className="live-picker-overlay" data-live-picker onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="live-picker-card" role="dialog" aria-modal="true" aria-label={title}>
      <div className="live-picker-head">
        <div><small>Direct op de beamer</small><h3>{title}</h3></div>
        <button className="icon-button" onClick={onClose} title="Sluiten (Esc)" aria-label="Sluiten"><X size={16} /></button>
      </div>
      {finished
        ? <p className="live-picker-empty">De quiz is afgerond. Heropen de quiz om nog een scherm te tonen.</p>
        : <div className="live-picker-list">
          {items.length === 0 && <div className="live-picker-empty" style={{ padding: '2px 2px 4px' }}>
            <p>{emptyText}</p>
            {canPlan && <button className="btn btn-secondary btn-small" onClick={onGoPlan}>Naar het draaiboek →</button>}
          </div>}
          {items.map(({ step, index }) => {
            const screen = step.kind === 'pause' || step.kind === 'submission';
            const range = screen ? null : stepPageRange(step, count);
            const noPdf = !screen && !step.assetId;
            const page = range?.start ?? step.page ?? '?';
            const live = directStepId ? directStepId === step.id : liveStepIndex === index;
            const screenText = step.kind === 'pause' ? (step.message?.trim() || 'PAUZE') : (step.message?.trim() || 'NU INDIENEN AUB');
            const detail = screen
              ? `Website-scherm · tekst “${screenText}”${live ? ' · staat nu op de beamer' : ''}`
              : noPdf ? 'Geen PDF gekozen' : `PowerPoint-dia · pagina ${range ? `${range.start}${range.end > range.start ? `–${range.end}` : ''}` : page}${live ? ' · staat nu op de beamer' : ''}`;
            return <button key={step.id} className={`live-picker-item ${live ? 'live-picker-item-on' : ''}`} disabled={busy || noPdf} onClick={() => onPick(index)} title={screen ? `Toon “${step.title}” direct als website-scherm op de beamer` : noPdf ? 'Deze dia heeft nog geen PDF.' : `Toon “${step.title}” direct als dia op de beamer`}>
              <span className="live-picker-num">{screen ? 'scherm' : `p. ${page}`}</span>
              <span className="live-picker-text"><strong>{step.title}</strong><small>{detail}</small></span>
              {live && <span className="live-picker-live">LIVE</span>}
            </button>;
          })}
          <div className="live-picker-label">Of direct een scherm zonder dia:</div>
          <button className={`live-picker-item ${genericLive ? 'live-picker-item-on' : ''}`} disabled={busy} onClick={() => onShowScreen(isPause ? 'waiting' : 'message')} title={`Toon meteen het standaard ${isPause ? 'pauzescherm' : 'indienmoment'} (website-scherm, zonder dia)`}>
            <span className="live-picker-num">scherm</span>
            <span className="live-picker-text"><strong>{genericTitle}</strong><small>Website-scherm · direct tonen met tekst “{genericText}”{genericLive ? ' · staat nu op de beamer' : ''}</small></span>
            {genericLive && <span className="live-picker-live">LIVE</span>}
          </button>
        </div>}
      <div className="live-picker-foot">
        <small>{isPause ? 'Pauze-dia’s en website-pauzes worden direct getoond; je draaiboek blijft op dezelfde stap.' : 'Indienmoment-dia’s en website-indienmomenten worden direct getoond; je draaiboek blijft op dezelfde stap.'}</small>
        <button className="btn btn-secondary btn-small" onClick={onClose}>Sluiten</button>
      </div>
    </div>
  </div>;
}

function CheckRow({ ok, warn, text, action, onClick }: { ok: boolean; warn?: boolean; text: string; action: string; onClick: () => void }) {
  return <div className={`check-row ${ok ? 'check-ok' : warn ? 'check-warn' : 'check-bad'}`}><span className="check-dot">{ok ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}</span><span className="check-text">{text}</span><button className="btn btn-secondary btn-small" onClick={onClick}>{action} →</button></div>;
}

/** Exact, scaled copy of the audience-facing beamer screen. */
export function BeamerMirror({ bundle, frame, mode, started, standing, drawing, pageCounts }: {
  bundle: Bundle;
  frame: Frame | null;
  mode: PresentationMode;
  started: boolean;
  standing: ReturnType<typeof computeStandings>;
  drawing: LiveProps['drawing'];
  pageCounts: Record<string, number>;
}) {
  const event = bundle.event!;
  const asset = bundle.assets.find((a) => a.id === event.current_asset_id && /\.(pdf|pptx?)$/i.test(a.original_name)) ?? null;
  const mirrorEvent = {
    ...event,
    status: started || event.status === 'finished' ? event.status : 'setup',
    presentation_mode: mode,
    current_slide_index: Math.max(1, Number(frame?.page ?? event.current_slide_index ?? 1)),
  };
  const sponsorStep = mirrorEvent.quiz_timeline?.find((step) => step.kind === 'sponsors' && step.assetId);
  const sponsorAsset = sponsorStep?.assetId
    ? bundle.assets.find((a) => a.id === sponsorStep.assetId && /\.pdf$/i.test(a.original_name)) ?? null
    : null;
  const sponsorPageCount = sponsorStep?.assetId ? pageCounts[sponsorStep.assetId] || undefined : undefined;
  const autoSponsor = sponsorAsset?.signed_url ? preStartSponsorConfig(mirrorEvent, sponsorPageCount) : null;
  const isSponsorScreen = parseSponsors(mirrorEvent.presentation_message) !== null || Boolean(autoSponsor);
  return <div className="beamer-mirror" aria-label="Exacte kopie van het beamerscherm">
    <ScaledStage><PresentationStage
      event={mirrorEvent}
      rounds={bundle.rounds}
      selectedAsset={asset}
      standings={standing}
      pdfCacheKey={presentationAssetCacheKey(asset)}
      sponsorAsset={sponsorAsset}
      sponsorPageCount={sponsorPageCount}
      sponsorPageOverride={isSponsorScreen ? drawing.sponsorPage ?? undefined : undefined}
      pdfOverlay={<AnnotationLayer strokes={drawing.strokes} interactive={drawing.enabled} color={drawing.color} width={drawing.width} onBegin={drawing.begin} onExtend={drawing.extend} onEnd={drawing.end} />}
    /></ScaledStage>
  </div>;
}


const PEN_COLORS = [['#e4007c', 'Roze'], ['#d90429', 'Rood'], ['#0057b8', 'Blauw'], ['#11120f', 'Zwart'], ['#ffd100', 'Geel']] as const;
const PEN_WIDTHS = [[0.003, 'Dun'], [0.006, 'Middel'], [0.012, 'Dik']] as const;

/** Draw on the page; the beamer shows it live. It disappears by itself on the next page. */
function DrawToolbar({ d, canDraw }: { d: LiveProps['drawing']; canDraw: boolean }) {
  return <div className="draw-toolbar">
    <button className={`btn btn-small ${d.enabled ? 'btn-primary' : 'btn-secondary'}`} disabled={!canDraw} onClick={() => d.setEnabled(!d.enabled)} title="Tekenen op de dia">{d.enabled ? <><Pencil size={14} /> Tekenen: AAN</> : <><Pencil size={14} /> Tekenen</>}</button>
    {canDraw && d.enabled && <>
      <span className="draw-colors">{PEN_COLORS.map(([c, n]) => <button key={c} className={`draw-color ${d.color === c ? 'draw-color-on' : ''}`} style={{ background: c }} title={n} aria-label={n} onClick={() => d.setColor(c)} />)}</span>
      <span className="draw-widths">{PEN_WIDTHS.map(([w, n]) => <button key={w} className={`btn btn-small ${d.width === w ? 'btn-active' : 'btn-secondary'}`} onClick={() => d.setWidth(w)}>{n}</button>)}</span>
      <button className="btn btn-secondary btn-small" disabled={!d.strokes.length} onClick={d.undo}><Undo2 size={14} /> Ongedaan</button>
      <button className="btn btn-secondary btn-small" disabled={!d.strokes.length} onClick={d.clear}><Eraser size={14} /> Wissen</button>
    </>}
    <small className="draw-hint">{canDraw ? (d.enabled ? 'Teken op de voorbeeldkopie hierboven: het publiek ziet het live. Bij de volgende pagina verdwijnt het.' : 'Zet tekenen aan om iets aan te duiden op de beamer.') : 'Tekenen kan alleen op een PDF-pagina.'}</small>
  </div>;
}

/** Exact rendering of the next audience screen, except for the private Top 2 during the final ceremony reveals. */
function NextPreview({ bundle, timeline, frame, currentFrame, overlayActive, started, pageCounts }: { bundle: Bundle; timeline: TimelineStep[]; frame: Frame | null; currentFrame: Frame | null; overlayActive: boolean; started: boolean; pageCounts: Record<string, number> }) {
  const event = bundle.event!;
  const rows = computeStandings(bundle);
  const step = frame ? timeline[frame.stepIndex] : undefined;
  const currentStepIndex = Number(event.current_timeline_step ?? -1);
  const currentStep = timeline[currentStepIndex];
  const parsedCeremony = event.presentation_mode === 'standings' && currentStep?.kind === 'ceremony'
    ? parseCeremony(event.presentation_message) : null;
  const parsedZuipbeker = event.presentation_mode === 'standings' && currentStep?.kind === 'standings' && currentStep.zuipbeker
    ? parseZuipbeker(event.presentation_message) : null;
  const currentFrameReveal = currentFrame?.stepIndex === currentStepIndex && currentFrame.reveal !== undefined
    ? currentFrame.reveal : null;
  const ceremonyReveal = currentStep?.kind === 'ceremony' && event.status !== 'finished'
    ? ceremonyRevealCountForPreview(parsedCeremony?.k ?? null, overlayActive, currentFrameReveal)
    : null;
  const showPrivateCeremonyTopTwo = shouldShowPrivateTopTwoPreview(
    currentStep?.kind === 'ceremony' && ceremonyReveal !== null
      ? hasRevealedPlace(ceremonyEvents(rows.length, ceremonyConfigOf(currentStep)), ceremonyReveal, 3)
      : false,
    currentStepIndex,
    frame,
  );
  // Use the exact ordered rows already sent to the projector. Recomputing here
  // can produce different finalists (for example when attendance filtering differs).
  const zuipbekerRows = currentStep?.kind === 'standings' && currentStep.zuipbeker
    ? (parsedZuipbeker?.rows ?? zuipbekerRanking(participatingTeams(bundle), event.zuipbeker))
    : [];
  const zuipbekerReveal = currentStep?.kind === 'standings' && currentStep.zuipbeker && event.status !== 'finished'
    ? (overlayActive ? currentFrameReveal : parsedZuipbeker?.reveal ?? currentFrameReveal)
    : null;
  const zuipbekerRevealOrder = parsedZuipbeker?.revealOrder ?? event.zuipbeker?.revealOrder ?? 'winnerFirst';
  const showPrivateZuipbekerTopTwo = shouldShowPrivateTopTwoPreview(
    Boolean(currentStep?.kind === 'standings' && currentStep.zuipbeker && event.status !== 'finished'
      && (parsedZuipbeker?.revealMode ?? event.zuipbeker?.revealMode ?? 'top3') === 'top3'
      && zuipbekerHasRevealedPlace(zuipbekerReveal, 3, Math.min(3, zuipbekerRows.length), zuipbekerRevealOrder, parsedZuipbeker?.revealMode ?? event.zuipbeker?.revealMode ?? 'top3')),
    currentStepIndex,
    frame,
  );
  const showPrivateTopTwo = showPrivateCeremonyTopTwo || showPrivateZuipbekerTopTwo;
  const previewTopTwoRows = showPrivateZuipbekerTopTwo
    ? zuipbekerRows.slice(0, 2).map((row, i) => ({
        name: row.name, winner: i === 0,
        primary: zuipbekerRankBy(event.zuipbeker) === 'drinks' ? (row.drinks == null ? 'Consumpties niet gesynchroniseerd' : formatConsumptions(row.drinks)) : formatEuro(row.total),
        secondary: zuipbekerRankBy(event.zuipbeker) === 'drinks' ? formatEuro(row.total) : (row.drinks == null ? 'Consumpties niet gesynchroniseerd' : formatConsumptions(row.drinks)),
      }))
    : rows.slice(0, 2).map((row, i) => ({ name: row.team.name, winner: i === 0, primary: fmtPoints(row.total) + ' pt', secondary: '' }));

  let nextEvent: Parameters<typeof PresentationStage>[0]['event'];
  let nextAsset: (typeof bundle.assets)[number] | null = null;
  let nextPage = Math.max(1, Number(frame?.page ?? 1));
  if (!frame || !step) {
    // At the end of a started quiz, the next action is the final ranking.
    // With no timeline yet, the next screen is still the ordinary waiting screen.
    nextEvent = started || event.status === 'finished'
      ? { ...event, status: 'finished', presentation_mode: 'standings', presentation_message: '' }
      : { ...event, status: 'setup', presentation_mode: 'waiting', presentation_message: '' };
  } else {
    let presentation_mode: PresentationMode = 'slides';
    let presentation_message = '';
    if (step.kind === 'submission') {
      presentation_mode = 'message';
      presentation_message = step.message?.trim() || 'NU INDIENEN AUB';
    } else if (step.kind === 'black') {
      presentation_mode = 'black';
    } else if (step.kind === 'pause') {
      presentation_mode = 'waiting';
      presentation_message = step.message?.trim() || 'PAUZE';
    } else if (step.kind === 'standings') {
      presentation_mode = 'standings';
      if (step.zuipbeker) {
        const data = event.zuipbeker;
        const zuipRows = zuipbekerRanking(participatingTeams(bundle), data);
        presentation_message = encodeZuipbeker({
          title: data?.orderSessionName ? 'Zuipbeker · ' + data.orderSessionName : 'Zuipbeker',
          rows: zuipRows,
          reveal: Math.max(0, frame.reveal ?? 0),
          rankBy: zuipbekerRankBy(data),
          revealOrder: data?.revealOrder ?? 'winnerFirst',
          revealMode: data?.revealMode ?? 'top3',
          ...(data?.winnerPrize?.trim() ? { winnerPrize: data.winnerPrize.trim() } : {}),
        });
      } else {
        presentation_message = encodeStandings(step.standingsMode ?? 'order');
      }
    } else if (step.kind === 'ceremony') {
      presentation_mode = 'standings';
      presentation_message = frame.finalRanking
        ? encodeStandings('full')
        : encodeCeremony(frame.reveal ?? 0, ceremonyConfigOf(step), frame.podiumIntro);
    } else if (step.kind === 'tiebreakCeremony') {
      presentation_mode = 'standings';
      presentation_message = (frame.reveal ?? 0) === 0 ? encodeTiebreakAnnouncement() : encodeTiebreakCard();
    } else if (step.kind === 'sponsors') {
      presentation_mode = 'slides';
      presentation_message = encodeSponsors({
        seconds: step.intervalSeconds ?? 8,
        start: step.page ?? 1,
        end: step.endPage ?? step.page ?? 1,
      });
      nextPage = step.page ?? 1;
    } else if (step.kind === 'pdf') {
      presentation_mode = 'slides';
      nextPage = frame.page ?? 1;
    }

    const assetId = step.assetId;
    nextAsset = assetId ? bundle.assets.find((a) => a.id === assetId && /\.(pdf|pptx?)$/i.test(a.original_name)) ?? null : null;
    nextEvent = {
      ...event,
      status: 'live',
      current_timeline_step: frame.stepIndex,
      current_asset_id: assetId ?? null,
      current_slide_index: step.kind === 'ceremony' ? (frame.cursor ?? (frame.reveal ?? 0) + 1) : nextPage,
      presentation_mode,
      presentation_message,
    };
  }

  const nextSponsorStep = nextEvent.quiz_timeline?.find((step) => step.kind === 'sponsors' && step.assetId);
  const nextSponsorAsset = nextSponsorStep?.assetId
    ? bundle.assets.find((a) => a.id === nextSponsorStep.assetId && /\.pdf$/i.test(a.original_name)) ?? null
    : null;
  const nextSponsorPageCount = nextSponsorStep?.assetId ? pageCounts[nextSponsorStep.assetId] || undefined : undefined;
  const nextAutoSponsor = nextSponsorAsset?.signed_url ? preStartSponsorConfig(nextEvent, nextSponsorPageCount) : null;

  const body = showPrivateTopTwo
    ? <div className="private-top-two">
        <small>TOP 2 — PRIVÉ VOOR HOST &amp; BEDIENING</small>
        {previewTopTwoRows.map((row, i) => <div className="private-top-two-row" key={i}><b>{row.winner ? '(' + row.name + ')' : row.name}</b><strong>{row.primary}</strong>{row.secondary && <small>{row.secondary}</small>}</div>)}
      </div>
    : <PresentationStage
        event={nextEvent}
        rounds={bundle.rounds}
        selectedAsset={nextAsset}
        standings={rows}
        pdfCacheKey={presentationAssetCacheKey(nextAsset)}
        sponsorAsset={nextSponsorAsset}
        sponsorPageCount={nextSponsorPageCount}
        sponsorPageOverride={nextAutoSponsor ? undefined : nextPage}
      />;

  return <section className="panel live-next-preview">
    <div className="panel-heading"><div><h2>{step ? step.title + (frame?.finalRanking ? ' · Volledige ranking' : frame?.page != null ? ' · pagina ' + frame.page : frame?.reveal ? ' · stap ' + frame.reveal : '') : started || event.status === 'finished' ? 'Einde van de quiz' : 'Nog geen volgende stap'}</h2></div></div>
    <div className="beamer-mirror" aria-label={showPrivateTopTwo ? 'Privévoorbeeld Top 2' : 'Volgende beamerscherm'}>
      <div className="beamer-mirror-inner">{showPrivateTopTwo ? body : <ScaledStage>{body}</ScaledStage>}</div>
    </div>
    <div className="live-keys">Alleen voor jou zichtbaar.</div>
  </section>;
}


/** What the quizmaster has to say for the slide that is on the beamer right now. Only the host sees it. */
function SpeakerNote({ frame, started, timeline, onSave }: { frame: Frame | null; started: boolean; timeline: TimelineStep[]; onSave: (stepIndex: number, key: string, text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  if (!frame) return null;
  const key = noteKey(frame);
  const text = noteFor(timeline, frame);
  const label = frame.page != null ? `dia ${frame.page}` : frame.reveal !== undefined ? (frame.reveal === 0 ? 'de start van de prijsuitreiking' : `onthulling ${frame.reveal}`) : (timeline[frame.stepIndex]?.title ?? '');
  const save = () => { if (draft !== text) onSave(frame.stepIndex, key, draft); setEditing(false); };
  return <div className={`speaker-note ${text.trim() ? '' : 'speaker-note-empty'}`} key={`${frame.stepIndex}-${key}`}>
    <div className="speaker-note-head"><b>{started ? 'Wat zeg ik nu?' : 'Wat zeg ik bij de start?'}</b><small>{label}</small>
      {!editing && <button className="btn btn-secondary btn-small" onClick={() => { setDraft(text); setEditing(true); }}>{text.trim() ? 'Aanpassen' : 'Tekst toevoegen'}</button>}</div>
    {editing
      ? <><textarea className="input speaker-note-edit" autoFocus rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }} /><div className="speaker-note-actions"><button className="btn btn-primary btn-small" onClick={save}>Opslaan</button><button className="btn btn-secondary btn-small" onClick={() => setEditing(false)}>Annuleren</button></div></>
      : text.trim() ? <p className="speaker-note-text">{text}</p> : <p className="speaker-note-hint">Geen spreektekst voor deze dia.</p>}
  </div>;
}

/**
 * Look at a step privately. Nothing here touches the beamer: the black screen (or whatever is
 * on screen) keeps showing, so the host can check a question without spoiling it for the room.
 */
function PrivatePreview({ bundle, timeline, index, pageCounts, busy, onClose, onJump }: {
  bundle: Bundle; timeline: TimelineStep[]; index: number; pageCounts: Record<string, number>; busy: boolean; onClose: () => void; onJump: (i: number) => void;
}) {
  const step = timeline[index];
  const count = (id?: string) => (id ? pageCounts[id] || undefined : undefined);
  const range = stepPageRange(step, count);
  const asset = step.assetId ? bundle.assets.find((a) => a.id === step.assetId) : undefined;
  const [page, setPage] = useState(range?.start ?? 1);
  useEffect(() => { if (range) setPage((p) => Math.min(Math.max(p, range.start), range.end)); }, [range?.start, range?.end]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const showPdf = Boolean(asset && isPdfAsset(asset) && asset.signed_url);
  const rows = computeStandings(bundle);
  const tb = step.kind === 'tiebreakCeremony' ? tiebreakWinner(rows) : null;
  const tbAnswer = step.kind === 'tiebreakCeremony' ? tiebreakAnswer(bundle.rounds.find(isTiebreakRound)) : null;
  return <div className="private-preview-overlay" role="dialog" aria-modal="true" aria-label="Privévoorbeeld">
    <div className="private-preview-card">
      <div className="private-preview-head">
        <div><small>Alleen voor jou · de beamer blijft ongewijzigd</small><h3>{step.title}</h3></div>
        <button className="icon-button" onClick={onClose} title="Sluiten (Esc)" aria-label="Sluiten"><X size={16} /></button>
      </div>
      <div className="private-preview-stage">
        {showPdf ? <PdfViewer cacheKey={asset!.id} url={asset!.signed_url!} page={page} background="#000" />
          : step.kind === 'ceremony' ? <div className="private-preview-text">
            <b>Prijsuitreiking · {rows.length} teams</b>
            {ceremonyEvents(rows.length, ceremonyConfigOf(step)).map((places, i) => <span key={i}>{i + 1}. {places.map((pl) => `${pl}. ${teamAt(rows, pl)?.team.name ?? '?'}${prizeFor(step.ceremonyPrizes, pl, rows.length).prize ? ` — ${prizeFor(step.ceremonyPrizes, pl, rows.length).prize}` : ''}`).join(' · ')}</span>)}
          </div>
            : step.kind === 'tiebreakCeremony' ? <div className="private-preview-text">
              <b>Prijsuitreiking schiftingsvraag</b>
              <span>{tb ? `${tb.team.name}${tb.guess != null ? ` gokte ${fmtPoints(tb.guess)}` : ''}` : 'Nog geen winnaar'}</span>
              <span>Het juiste antwoord: {tbAnswer != null ? fmtPoints(tbAnswer) : 'Nog niet ingevuld'}</span>
            </div>
            : <div className="private-preview-text">
              <b>{STEP_LABEL[step.kind]}</b>
              <span>{step.kind === 'submission' ? (step.message || 'NU INDIENEN AUB') : step.kind === 'standings' ? (step.zuipbeker ? 'Zuipbekerstand' : 'Tussenstand') : step.title}</span>
            </div>}
      </div>
      <div className="private-preview-foot">
        {range && range.end > range.start ? <div className="private-preview-pages">
          <button className="btn btn-secondary btn-small" disabled={page <= range.start} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /> Vorige</button>
          <span>Pagina {page} · {range.start}–{range.end}</span>
          <button className="btn btn-secondary btn-small" disabled={page >= range.end} onClick={() => setPage(page + 1)}>Volgende <ChevronRight size={14} /></button>
        </div> : <span className="subtle-label">Eén scherm</span>}
        <div className="private-preview-actions">
          <button className="btn btn-primary" disabled={busy} onClick={() => onJump(index)}><MonitorPlay size={15} /> Toon nu op de beamer</button>
          <button className="btn btn-secondary" onClick={onClose}>Sluiten</button>
        </div>
      </div>
    </div>
  </div>;
}
