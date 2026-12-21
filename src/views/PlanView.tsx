import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Eye, GripVertical, ListChecks, Music, Pause, Plus, Send, Sparkles, Trash2, Trophy, LockKeyhole, FileText, AlertTriangle } from 'lucide-react';
import type { Asset, Bundle, PdfKind, Round, TimelineKind, TimelineStep } from '../types';
import { STEP_LABEL, applyCollectedNotes, collectNotes, buildTimelineFromSegments, clampPage, cursorAfterRemoval, inheritCeremonyState, isZuipbekerStep, newStepId, pdfKindLabel, segmentsFromTimeline, stepLabel, stepPageRange, stepShowsPdf } from '../lib/timeline';
import type { PlanProblem, Segment, SegmentType } from '../lib/timeline';
import type { ParsedRoundSpec } from '../lib/importExport';
import { isAudioAsset, isPdfAsset } from '../lib/helpers';
import PdfViewer from '../components/PdfViewer';
import { JsonTools } from '../components/JsonTools';
import { useConfirm } from '../components/ConfirmDialog';
import { STANDINGS_MODES } from '../lib/sponsors';
import type { StandingsMode } from '../lib/sponsors';

const KIND_ICON: Record<TimelineKind, typeof FileText> = { pdf: FileText, submission: Send, black: LockKeyhole, pause: Pause, standings: Trophy, music: Music, ceremony: Trophy, tiebreakCeremony: Trophy, sponsors: FileText };

interface Props {
  bundle: Bundle;
  pageCounts: Record<string, number>;
  timeline: TimelineStep[];
  currentStepIndex: number;
  problems: PlanProblem[];
  busy: boolean;
  onChange: (timeline: TimelineStep[], cursor: number) => void;
  onEnsureRounds?: (rounds: ParsedRoundSpec[]) => Promise<Round[]>;
}

export function PlanView(props: Props) {
  const confirm = useConfirm();
  const { bundle, timeline } = props;
  const pdfs = bundle.assets.filter(isPdfAsset);
  const audios = bundle.assets.filter(isAudioAsset);
  const rounds = [...bundle.rounds].sort((a, b) => a.round_order - b.round_order);
  const [wizardOpen, setWizardOpen] = useState(timeline.filter((x) => x.kind !== 'sponsors').length === 0);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const problemMap = new Map<number, string[]>();
  props.problems.forEach((p) => problemMap.set(p.stepIndex, [...(problemMap.get(p.stepIndex) ?? []), p.text]));
  const count = (id?: string) => (id ? props.pageCounts[id] || undefined : undefined);
  // Which step shows which PDF page? A page that appears in two steps means two steps point at the same slide.
  const pageOwners = new Map<string, number[]>();
  timeline.forEach((s, i) => {
    if (!s.assetId || !stepShowsPdf(s) || s.kind === 'sponsors') return;
    const r = stepPageRange(s, count); if (!r) return;
    for (let p = r.start; p <= r.end; p++) {
      const k = `${s.assetId}|${p}`;
      const owners = pageOwners.get(k);
      if (owners) owners.push(i); else pageOwners.set(k, [i]);
    }
  });
  const sharedPages = (index: number, step: TimelineStep): number[] => {
    if (!step.assetId || step.kind === 'sponsors') return [];
    const r = stepPageRange(step, count); if (!r) return [];
    const out: number[] = [];
    for (let p = r.start; p <= r.end; p++) {
      const owners = pageOwners.get(`${step.assetId}|${p}`) ?? [];
      if (owners.some((o) => o !== index)) out.push(p);
    }
    return out;
  };

  const update = (index: number, patch: Partial<TimelineStep>) => {
    const next = timeline.map((s, i) => (i === index ? { ...s, ...patch } : s));
    props.onChange(next, props.currentStepIndex);
  };
  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= timeline.length) return;
    reorder(index, target);
  };
  /** Drag-and-drop reorder; the live cursor follows the moved step. */
  const reorder = (from: number, to: number) => {
    if (from === to) return;
    const next = [...timeline];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    let cur = props.currentStepIndex;
    if (cur === from) cur = to;
    else if (from < cur && to >= cur) cur -= 1;
    else if (from > cur && to <= cur) cur += 1;
    props.onChange(next, cur);
    setPreviewIndex(null);
    if (previewIndex === from) setPreviewIndex(to);
  };
  const remove = async (index: number) => {
    if (index === props.currentStepIndex && !await confirm({ title: 'Live stap verwijderen?', body: 'Deze stap staat nu op de beamer.', confirmLabel: 'Verwijderen', danger: true })) return;
    const next = timeline.filter((_, i) => i !== index);
    setPreviewIndex(null);
    props.onChange(next, cursorAfterRemoval(props.currentStepIndex, index, next.length));
  };
  const add = (kind: TimelineKind, pdfKind: PdfKind = 'question') => {
    const lastPdf = [...timeline].reverse().find((s) => s.kind === 'pdf' && s.assetId);
    const assetId = lastPdf?.assetId ?? pdfs[0]?.id;
    const lastEnd = lastPdf ? (stepPageRange(lastPdf, count)?.end ?? 0) : 0;
    const base: TimelineStep = { id: newStepId(), kind, title: kind === 'ceremony' ? 'Prijsuitreiking rondes' : kind === 'tiebreakCeremony' ? 'Prijsuitreiking schiftingsvraag' : STEP_LABEL[kind] };
    /** "Pauze 1", "Pauze 2", … / "Indienmoment 1", "Indienmoment 2", … so each screen or slide has a clear name. */
    const numberedTitle = (word: string) => {
      let used = timeline.filter((s) => s.title.trim() === word).length;
      for (const s of timeline) { const m = new RegExp(`^${word}\\s+(\\d+)$`).exec(s.title.trim()); if (m) used = Math.max(used, Number(m[1])); }
      return `${word} ${used + 1}`;
    };
    const pauseTitle = numberedTitle('Pauze');
    const submissionTitle = numberedTitle('Indienmoment');
    if (kind === 'pdf') {
      // Never reuse a page another step already shows: every pause or hand-in moment gets its own slide.
      const used = new Set<number>();
      if (assetId) for (const s of timeline) {
        if (s.assetId !== assetId || s.kind === 'sponsors' || !stepShowsPdf(s)) continue;
        const r = stepPageRange(s, count);
        if (r) for (let p = r.start; p <= r.end; p++) used.add(p);
      }
      let page = lastEnd + 1;
      const total = assetId ? count(assetId) : undefined;
      if (total) while (page <= total && used.has(page)) page++;
      Object.assign(base, { title: pdfKind === 'question' ? 'Nieuwe vraag' : pdfKind === 'answer' ? 'Nieuwe antwoordpagina' : pdfKind === 'pause' ? pauseTitle : pdfKind === 'submission' ? submissionTitle : 'Nieuwe dia', assetId, page, endPage: page, pdfKind });
    }
    if (kind === 'pause') Object.assign(base, { title: pauseTitle, message: 'PAUZE' });
    if (kind === 'submission') Object.assign(base, { title: submissionTitle, message: 'NU INDIENEN AUB' });
    if (kind === 'music') Object.assign(base, { title: 'Muziekfragment', audioAssetId: audios[0]?.id, autoPlayMusic: true });
    if (kind === 'ceremony') Object.assign(base, { title: 'Prijsuitreiking rondes', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] });
    if (kind === 'tiebreakCeremony') Object.assign(base, { title: 'Prijsuitreiking schiftingsvraag', ceremonyPrizes: [] });
    if (kind === 'standings') Object.assign(base, { standingsMode: 'order' });
    props.onChange([...timeline, base], props.currentStepIndex);
  };
  /** The zuipbeker is a standings step with its own reveal (top 3 only), so it needs its own button. */
  const addZuipbeker = () => {
    const base: TimelineStep = { id: newStepId(), kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true };
    props.onChange([...timeline, base], props.currentStepIndex);
  };

  return <div className="plan-page">
    <JsonTools bundle={bundle} pageCounts={props.pageCounts} timeline={timeline} currentStepIndex={props.currentStepIndex} busy={props.busy} onChange={props.onChange} onEnsureRounds={props.onEnsureRounds} />
    <LayoutBuilder {...props} rounds={rounds} pdfs={pdfs} open={wizardOpen} setOpen={setWizardOpen} count={count} />

    <section className="panel plan-list-panel">
      <div className="panel-heading"><div><h2><ListChecks size={19} /> Stappen in volgorde</h2></div><span className="max-points-pill">{timeline.filter((x) => x.kind !== 'sponsors').length} stappen</span></div>
      {props.problems.length > 0 && <div className="form-error plan-inline-problems"><AlertTriangle size={16} /> {props.problems.length} {props.problems.length === 1 ? 'probleem' : 'problemen'} gevonden. Zie de rode stappen hieronder.</div>}
      {timeline.filter((x) => x.kind !== 'sponsors').length === 0 && <div className="empty-state"><div className="empty-icon"><ListChecks size={22} /></div><strong>Nog geen stappen</strong><p>Nog geen stappen.</p></div>}
      <div className="plan-steps">
        {timeline.map((step, i) => {
          if (step.kind === 'sponsors') return null; // lives on its own page (stap 5)
          const Icon = KIND_ICON[step.kind];
          const errs = problemMap.get(i) ?? [];
          const range = stepPageRange(step, count);
          const shared = sharedPages(i, step);
          const linkedRound = step.roundId ? rounds.find((r) => r.id === step.roundId) : undefined;
          return <div key={step.id}
            className={`plan-step ${i === props.currentStepIndex ? 'plan-step-live' : ''} ${errs.length ? 'plan-step-bad' : ''} ${dragIndex === i ? 'plan-step-dragging' : ''}`}
            onDragOver={(e) => { if (dragIndex !== null && dragIndex !== i) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => { e.preventDefault(); if (dragIndex !== null && dragIndex !== i) reorder(dragIndex, i); setDragIndex(null); }}
            onDragEnd={() => setDragIndex(null)}>
            <div className="plan-step-head">
              <span className="plan-step-num">{String(timeline.slice(0, i + 1).filter((x) => x.kind !== 'sponsors').length).padStart(2, '0')}</span>
              <span className={`plan-step-icon plan-kind-${step.kind}`}><Icon size={16} /></span>
              <div className="plan-step-title"><TextField value={step.title} onCommit={(v) => update(i, { title: v.trim() || stepLabel(step) })} ariaLabel="Naam van de stap" /><small>{stepLabel(step)}{(step.kind === 'pause' || step.kind === 'submission') ? ' · website-scherm' : ''}{linkedRound ? ` · ronde ${linkedRound.round_order}. ${linkedRound.name}` : ''}{range ? ` · ${range.start === range.end ? `pagina ${range.start}` : `pagina’s ${range.start}–${range.end}`}` : ''}{i === props.currentStepIndex ? ' · NU LIVE' : ''}</small></div>
              <div className="plan-step-actions">
                {stepShowsPdf(step) && step.assetId && <button className="icon-button" title="Voorbeeld bekijken" onClick={() => setPreviewIndex(previewIndex === i ? null : i)}><Eye size={15} /></button>}
                <span className="drag-handle" draggable={!props.busy} title="Sleep om deze stap te verplaatsen" onDragStart={(e) => { setDragIndex(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}><GripVertical size={16} /></span>
                <button className="icon-button danger-icon" title="Stap verwijderen" disabled={props.busy} onClick={() => remove(i)}><Trash2 size={15} /></button>
              </div>
            </div>
            <div className="plan-step-fields">
              {step.kind === 'pdf' && <label>Soort<select className="input select-input" value={step.pdfKind ?? 'slide'} onChange={(e) => update(i, { pdfKind: e.target.value as PdfKind })}>{(['question', 'answer', 'slide', 'pause', 'submission'] as PdfKind[]).map((k) => <option key={k} value={k}>{pdfKindLabel(k)}</option>)}</select></label>}
              {(step.kind === 'pdf' || step.kind === 'music') && <>
                <label>PDF<select className="input select-input" value={step.assetId ?? ''} onChange={(e) => update(i, { assetId: e.target.value || undefined, page: 1, endPage: count(e.target.value) ?? 1 })}>{step.kind === 'music' && <option value="">Geen dia tonen</option>}{step.kind === 'pdf' && !step.assetId && <option value="">Kies een PDF…</option>}{pdfs.map((a) => <option key={a.id} value={a.id}>{a.original_name}</option>)}</select></label>
                {step.assetId && <><label>Van pagina<NumberField value={step.page ?? 1} min={1} max={count(step.assetId)} onCommit={(v) => update(i, { page: v, endPage: Math.max(v, step.endPage ?? v) })} /></label>
                <label>Tot en met<NumberField value={step.endPage ?? step.page ?? 1} min={step.page ?? 1} max={count(step.assetId)} onCommit={(v) => update(i, { endPage: Math.max(step.page ?? 1, v) })} /></label>
                <small className="plan-hint">{count(step.assetId) ? `PDF heeft ${count(step.assetId)} pagina’s` : 'Pagina’s tellen…'}</small></>}
              </>}
              {step.kind === 'music' && <>
                <label>Muziekfragment<select className="input select-input" value={step.audioAssetId ?? ''} onChange={(e) => update(i, { audioAssetId: e.target.value || undefined })}><option value="">Kies een muziekbestand…</option>{audios.map((a) => <option key={a.id} value={a.id}>{a.original_name}</option>)}</select></label>
                <label className="plan-check"><input type="checkbox" checked={step.autoPlayMusic !== false} onChange={(e) => update(i, { autoPlayMusic: e.target.checked })} /> Start automatisch</label>
              </>}
              {isZuipbekerStep(step) && <small className="plan-hint plan-wide">Deze stap toont de prijsuitreiking van de zuipbeker (top 3: titel → derde → tweede → winnaar). Sleep ze in deze lijst waar je ze wil (bv. voor of na de prijsuitreiking).</small>}
              {step.kind === 'standings' && !step.zuipbeker && <label className="plan-wide">Wat toont de beamer?<select className="input select-input" value={step.standingsMode ?? 'full'} onChange={(e) => update(i, { standingsMode: e.target.value as StandingsMode })}>{STANDINGS_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
              {(step.kind === 'pause' || step.kind === 'submission') && <label className="plan-wide">Tekst op de beamer<TextField value={step.message ?? (step.kind === 'pause' ? 'PAUZE' : 'NU INDIENEN AUB')} onCommit={(v) => update(i, { message: v.trim() || (step.kind === 'pause' ? 'PAUZE' : 'NU INDIENEN AUB') })} /></label>}
              {step.kind === 'tiebreakCeremony' && <small className="plan-hint plan-wide">Eén scherm: wie het dichtst gokte (naam + gok) met daaronder het juiste antwoord. Prijs en animatie stel je in bij Prijzen → Schiftingsvraag.</small>}
              {rounds.length > 0 && (step.kind === 'pdf' || step.kind === 'music' || (step.kind === 'standings' && !step.zuipbeker) || step.kind === 'submission') && <label>Hoort bij ronde (optioneel)<select className="input select-input" value={step.roundId ?? ''} onChange={(e) => update(i, { roundId: e.target.value || undefined })}><option value="">— geen —</option>{rounds.map((r) => <option key={r.id} value={r.id}>{r.round_order}. {r.name}</option>)}</select></label>}
            </div>
            {errs.map((e, k) => <div className="plan-step-error" key={k}><AlertTriangle size={13} /> {e}</div>)}
            {shared.length > 0 && <div className="plan-step-error"><AlertTriangle size={13} /> Pagina {shared.join(', ')} staat ook bij een andere stap. Elke pauze en elk indienmoment hoort een eigen dia te hebben.</div>}
            {previewIndex === i && step.assetId && <StepPreview step={step} asset={bundle.assets.find((a) => a.id === step.assetId)} range={range} />}
          </div>;
        })}
      </div>
      <div className="plan-add-bar"><span>Stap toevoegen:</span>
        <button className="btn btn-secondary btn-small" onClick={() => add('pdf', 'question')} disabled={!pdfs.length} title={pdfs.length ? 'Vraagrij van een PDF' : 'Upload eerst een PDF'}><Plus size={13} /> Vraag (PDF)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('pdf', 'answer')} disabled={!pdfs.length} title={pdfs.length ? 'Antwoordrij van een PDF' : 'Upload eerst een PDF'}><Plus size={13} /> Antwoord (PDF)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('pdf', 'slide')} disabled={!pdfs.length} title={pdfs.length ? 'Gewone diarij van een PDF' : 'Upload eerst een PDF'}><Plus size={13} /> Dia (PDF)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('pdf', 'pause')} disabled={!pdfs.length} title={pdfs.length ? 'Pauze-dia in de PDF (elke pauze krijgt een eigen pagina)' : 'Upload eerst een PDF'}><Plus size={13} /> Pauze (PDF)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('pause')} title="Pauze als website-scherm (zonder PDF-dia, met eigen tekst op de beamer)"><Plus size={13} /> Pauze (scherm)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('pdf', 'submission')} disabled={!pdfs.length} title={pdfs.length ? 'Indienmoment-dia in de PDF (elk indienmoment krijgt een eigen pagina)' : 'Upload eerst een PDF'}><Plus size={13} /> Indienmoment (PDF)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('submission')} title="Indienmoment als website-scherm (zonder PDF-dia)"><Plus size={13} /> Indienmoment (scherm)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('music')} disabled={!audios.length} title={audios.length ? '' : 'Upload eerst muziek'}><Plus size={13} /> Muziek</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('standings')}><Plus size={13} /> Tussenstand</button>
        <button className="btn btn-secondary btn-small" onClick={addZuipbeker} disabled={timeline.some(isZuipbekerStep)} title={timeline.some(isZuipbekerStep) ? 'Er staat al een zuipbeker-stap in het draaiboek' : 'Prijsuitreiking zuipbeker (top 3)'}><Plus size={13} /> Zuipbeker</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('ceremony')} disabled={timeline.some((s) => s.kind === 'ceremony')} title={timeline.some((s) => s.kind === 'ceremony') ? 'Er staat al een prijsuitreiking in het draaiboek' : 'Prijsuitreiking van de rondes (plaatsen 1, 2, 3, …)'}><Plus size={13} /> Prijsuitreiking rondes</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('tiebreakCeremony')} disabled={timeline.some((s) => s.kind === 'tiebreakCeremony')} title={timeline.some((s) => s.kind === 'tiebreakCeremony') ? 'Er staat al een schiftingsvraag-stap in het draaiboek' : 'Prijsuitreiking schiftingsvraag: één scherm' }><Plus size={13} /> Schiftingsvraag</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('black')}><Plus size={13} /> Zwart scherm</button>
      </div>
    </section>
  </div>;
}

function TextField({ value, onCommit, ariaLabel }: { value: string; onCommit: (v: string) => void; ariaLabel?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <input className="input plan-text" aria-label={ariaLabel} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onCommit(draft); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}
function NumberField({ value, min, max, onCommit, allowZero }: { value: number; min: number; max?: number; onCommit: (v: number) => void; allowZero?: boolean }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    let v = allowZero && (draft === '' || Number(draft) === 0) ? 0 : clampPage(draft, value);
    v = Math.max(min, max ? Math.min(max, v) : v);
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return <input className="input plan-number" inputMode="numeric" value={draft} onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ''))} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

function PageInput({ value, min = 1, max, allowEmpty, onCommit, ariaLabel }: { value?: number; min?: number; max?: number; allowEmpty?: boolean; onCommit: (v: number | null) => void; ariaLabel?: string }) {
  const display = value && value > 0 ? String(value) : '';
  const [draft, setDraft] = useState(display);
  useEffect(() => setDraft(display), [display]);
  const commit = () => {
    if (allowEmpty && draft.trim() === '') { if (display !== '') onCommit(null); return; }
    let v = clampPage(draft === '' ? (value ?? min) : draft, value ?? min);
    v = Math.max(min, max ? Math.min(max, v) : v);
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return <input className="input plan-number" inputMode="numeric" aria-label={ariaLabel} value={draft} placeholder={allowEmpty ? '—' : undefined} onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 6))} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

function StepPreview({ step, asset, range }: { step: TimelineStep; asset?: Asset; range: { start: number; end: number } | null }) {
  const [page, setPage] = useState(range?.start ?? 1);
  useEffect(() => { if (range) setPage((p) => Math.min(Math.max(p, range.start), range.end)); }, [range?.start, range?.end]);
  if (!asset?.signed_url || !range) return null;
  return <div className="plan-preview"><div className="plan-preview-stage"><PdfViewer cacheKey={asset.id} url={asset.signed_url} page={page} /></div><div className="file-preview-controls"><button className="btn btn-secondary btn-small" disabled={page <= range.start} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /></button><span>Pagina {page} <small>(van {range.start}–{range.end})</small></span><button className="btn btn-secondary btn-small" disabled={page >= range.end} onClick={() => setPage(page + 1)}><ChevronRight size={14} /></button><small>Privé: het publiek ziet dit niet.</small></div><span className="sr-only">{step.title}</span></div>;
}

type BuilderProps = Props & { rounds: Bundle['rounds']; pdfs: Asset[]; open: boolean; setOpen: (v: boolean) => void; count: (id?: string) => number | undefined };
type PdfSegmentType = 'question' | 'answer' | 'slide' | 'pdfPause' | 'pdfSubmission';
const PDF_TYPE_LABEL: Record<PdfSegmentType, string> = {
  question: 'Vraag (uit een ronde)',
  answer: 'Antwoord',
  slide: 'Dia (welkom, uitleg, …)',
  pdfPause: 'Pauze (dia in PDF)',
  pdfSubmission: 'Indienmoment (dia in PDF)',
};
const isPdfSegment = (type: SegmentType): type is PdfSegmentType =>
  type === 'question' || type === 'answer' || type === 'slide' || type === 'pdfPause' || type === 'pdfSubmission';

const typeLabelFor = (type: PdfSegmentType, roundName?: string): string =>
  type === 'question' ? (roundName ?? 'Vraag')
    : type === 'answer' ? (roundName ? `Antwoorden ${roundName}` : 'Antwoord')
      : type === 'pdfPause' ? 'Pauze'
        : type === 'pdfSubmission' ? (roundName ? `Indienen ${roundName}` : 'Indienmoment')
          : 'Dia’s';

/** "Pages 3–12 are round 1, page 13 is a break slide…": describe the static PDF once; dynamic steps live in the draaiboek below. */
function LayoutBuilder(p: BuilderProps) {
  const confirm = useConfirm();
  const roundNames = new Map(p.rounds.map((r) => [r.id, r.name]));
  const initial = (): Segment[] => {
    if (p.timeline.some((x) => x.kind !== 'sponsors')) {
      return segmentsFromTimeline(p.timeline, roundNames).segments
        .filter((s) => isPdfSegment(s.type))
        .map((s) => ({ ...s, submission: false, standings: false }));
    }
    const asset = p.pdfs[0]?.id ?? '';
    return p.rounds.map((r, i) => ({ id: newStepId(), type: 'question', title: r.name, roundId: r.id, assetId: asset, startPage: i + 1, endPage: i + 1, submission: false, standings: false }));
  };
  const [rows, setRows] = useState<Segment[]>(initial);
  const [dragRow, setDragRow] = useState<number | null>(null);
  useEffect(() => { if (!p.pdfs.length) return; setRows((old) => old.map((r) => (r.assetId ? r : { ...r, assetId: p.pdfs[0].id }))); }, [p.pdfs.length]);

  const patch = (id: string, change: Partial<Segment>) => setRows((old) => old.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const reorderRow = (from: number, to: number) => setRows((old) => { if (from === to) return old; const n = [...old]; const [m] = n.splice(from, 1); n.splice(to, 0, m); return n; });
  const addRow = (type: PdfSegmentType) => setRows((old) => {
    const last = old[old.length - 1];
    const assetId = last?.assetId || p.pdfs[0]?.id || '';
    const used = new Set<number>();
    for (const r of old) if (r.assetId === assetId) for (let x = r.startPage; x <= r.endPage; x++) used.add(x);
    let start = last && last.assetId === assetId ? last.endPage + 1 : 1;
    while (used.has(start)) start++;
    const usedRounds = new Set(old.map((r) => r.roundId).filter(Boolean));
    const linked = type === 'question' || type === 'answer';
    const round = linked ? (p.rounds.find((r) => !usedRounds.has(r.id)) ?? p.rounds[0]) : undefined;
    return [...old, {
      id: newStepId(), type, title: typeLabelFor(type, round?.name), roundId: round?.id,
      assetId, startPage: start, endPage: start, submission: false, standings: false,
    }];
  });

  // Which pages of each PDF are still not placed anywhere?
  const coverage = p.pdfs.map((a) => {
    const total = p.count(a.id); if (!total) return null;
    const used = new Set<number>();
    rows.filter((r) => r.assetId === a.id).forEach((r) => { for (let x = r.startPage; x <= Math.min(r.endPage, total); x++) used.add(x); });
    const free: number[] = []; for (let x = 1; x <= total; x++) if (!used.has(x)) free.push(x);
    const ranges: string[] = []; for (let i = 0; i < free.length;) { let j = i; while (j + 1 < free.length && free[j + 1] === free[j] + 1) j++; ranges.push(free[i] === free[j] ? `${free[i]}` : `${free[i]}–${free[j]}`); i = j + 1; }
    return { asset: a, total, usedCount: used.size, free: ranges };
  }).filter((c): c is NonNullable<typeof c> => Boolean(c) && rows.some((r) => r.assetId === c!.asset.id));

  async function build() {
    if (p.timeline.some((x) => x.kind !== 'sponsors') && !await confirm({ title: 'Draaiboek vervangen?', body: 'De PDF-stappen in je draaiboek worden vervangen door deze indeling. Prijzen, schiftingsvraag, zuipbeker, sponsors en spreekteksten blijven bewaard.', confirmLabel: 'Doorgaan' })) return;
    let steps = buildTimelineFromSegments(rows, { submissionText: 'NU INDIENEN AUB', ending: 'none' });
    const preserved = p.timeline.filter((x) => x.kind === 'ceremony' || x.kind === 'tiebreakCeremony' || isZuipbekerStep(x));
    steps = [...steps, ...preserved];
    steps = inheritCeremonyState(steps, p.timeline);
    steps = applyCollectedNotes(steps, collectNotes(p.timeline), p.count);
    steps = [...steps, ...p.timeline.filter((x) => x.kind === 'sponsors')];
    if (!steps.some((x) => x.kind !== 'sponsors')) { void confirm({ title: 'Geen PDF gekozen', body: 'Kies bij minstens één rij een PDF.', confirmLabel: 'Oké', cancelLabel: null }); return; }
    p.onChange(steps, -1);
    p.setOpen(false);
  }

  return <section className="panel plan-wizard">
    <div className="panel-heading"><div><h2><Sparkles size={19} /> Indeling van je PDF</h2></div><button className="btn btn-secondary btn-small" onClick={() => p.setOpen(!p.open)}>{p.open ? 'Inklappen' : 'Openen'}</button></div>
    {p.open && <>
      {!p.pdfs.length ? <div className="form-info">Upload eerst een PDF bij Bestanden.</div> : <>
        <p className="subtle-label" style={{ marginBottom: 10 }}>Deel hier enkel de vaste structuur van je PDF in (vragen, antwoorden, gewone dia’s, pauze-dia’s en indienmoment-dia’s). Elke pauze en elk indienmoment dat je hier toevoegt is een eigen dia met een eigen pagina. Dynamische stappen zoals tussenstanden, muziek en prijsuitreikingen voeg je daarna toe in het draaiboek hieronder.</p>
        <div className="layout-rows">
          {rows.map((r, i) => <div className={`layout-row layout-${r.type} ${dragRow === i ? 'plan-step-dragging' : ''}`} key={r.id}
            onDragOver={(e) => { if (dragRow !== null && dragRow !== i) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => { e.preventDefault(); if (dragRow !== null && dragRow !== i) reorderRow(dragRow, i); setDragRow(null); }}
            onDragEnd={() => setDragRow(null)}>
            <div className="layout-line">
              <span className="plan-step-num">{String(i + 1).padStart(2, '0')}</span>
              <select className="input select-input layout-type" value={r.type} aria-label="Soort" onChange={(e) => { const type = e.target.value as PdfSegmentType; const linked = type === 'question' || type === 'answer' || type === 'pdfSubmission'; const round = linked ? (p.rounds.find((x) => x.id === r.roundId) ?? p.rounds[0]) : undefined; patch(r.id, { type, roundId: round?.id, title: typeLabelFor(type, round?.name) }); }}>{(Object.keys(PDF_TYPE_LABEL) as PdfSegmentType[]).map((t) => <option key={t} value={t}>{PDF_TYPE_LABEL[t]}</option>)}</select>
              {r.type === 'question' || r.type === 'answer' || r.type === 'pdfSubmission'
                ? <select className="input select-input layout-name" value={r.roundId ?? ''} aria-label="Welke ronde" onChange={(e) => patch(r.id, { roundId: e.target.value || undefined, title: typeLabelFor(r.type as PdfSegmentType, roundNames.get(e.target.value)) })}><option value="">— geen ronde —</option>{p.rounds.map((x) => <option key={x.id} value={x.id}>{x.round_order}. {x.name}</option>)}</select>
                : <input className="input layout-name" value={r.title} aria-label="Naam" onChange={(e) => patch(r.id, { title: e.target.value })} />}
              <select className="input select-input layout-pdf" value={r.assetId} aria-label="PDF" onChange={(e) => patch(r.id, { assetId: e.target.value })}>{p.pdfs.map((a) => <option key={a.id} value={a.id}>{a.original_name}</option>)}</select>
              <label className="layout-pages">pag. <PageInput value={r.startPage} min={1} max={p.count(r.assetId)} ariaLabel="Van pagina" onCommit={(v) => patch(r.id, { startPage: v ?? 1, endPage: Math.max(v ?? 1, r.endPage) })} /> tot <PageInput value={r.endPage} min={r.startPage} max={p.count(r.assetId)} ariaLabel="Tot pagina" onCommit={(v) => patch(r.id, { endPage: Math.max(r.startPage, v ?? r.startPage) })} /></label>
              {p.count(r.assetId) ? <button className="btn btn-secondary btn-small" title="Tot en met de laatste pagina van de PDF" onClick={() => patch(r.id, { endPage: p.count(r.assetId)! })}>Tot einde</button> : null}
              <span className="plan-step-actions"><span className="drag-handle" draggable title="Sleep om deze rij te verplaatsen" onDragStart={(e) => { setDragRow(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}><GripVertical size={16} /></span><button className="icon-button danger-icon" title="Rij verwijderen" onClick={() => setRows((old) => old.filter((x) => x.id !== r.id))}><Trash2 size={15} /></button></span>
            </div>
          </div>)}
          {!rows.length && <div className="subtle-label layout-empty">Nog geen rijen. Voeg hieronder je eerste vraag, antwoord of dia toe.</div>}
        </div>
        <div className="plan-add-bar"><span>Rij toevoegen:</span><button className="btn btn-secondary btn-small" onClick={() => addRow('question')} disabled={!p.rounds.length} title={p.rounds.length ? 'Vraagpagina’s van een ronde' : 'Maak eerst rondes aan'}><Plus size={13} /> Vragen</button><button className="btn btn-secondary btn-small" onClick={() => addRow('answer')} disabled={!p.rounds.length} title="Antwoordpagina’s van een ronde"><Plus size={13} /> Antwoorden</button><button className="btn btn-secondary btn-small" onClick={() => addRow('slide')} title="Gewone dia (welkom, uitleg, …)"><Plus size={13} /> Dia’s</button><button className="btn btn-secondary btn-small" onClick={() => addRow('pdfPause')} title="Pauze-dia in de PDF"><Plus size={13} /> Pauze</button><button className="btn btn-secondary btn-small" onClick={() => addRow('pdfSubmission')} title="Indienmoment-dia in de PDF"><Plus size={13} /> Indienmoment</button></div>
        {coverage.length > 0 && <div className="layout-coverage">{coverage.map((c) => <div key={c.asset.id} className={c.free.length ? 'coverage-warn' : 'coverage-ok'}>{c.free.length ? <AlertTriangle size={13} /> : <ListChecks size={13} />} <b>{c.asset.original_name}</b>: {c.total} pagina’s, {c.usedCount} ingedeeld{c.free.length ? ` · nog niet ingedeeld: ${c.free.join(', ')}` : ' · alles ingedeeld'}</div>)}</div>}
        <div className="wizard-foot">
          <button className="btn btn-primary" onClick={build}><Sparkles size={16} /> PDF-indeling in draaiboek zetten</button>
        </div>
      </>}
    </>}
  </section>;
}
