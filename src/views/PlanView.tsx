import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Eye, GripVertical, ListChecks, Music, Pause, Plus, Send, Sparkles, Trash2, Trophy, LockKeyhole, FileText, AlertTriangle } from 'lucide-react';
import type { Asset, Bundle, TimelineKind, TimelineStep } from '../types';
import { STEP_LABEL, applyCollectedNotes, collectNotes, buildTimelineFromSegments, clampPage, cursorAfterRemoval, newStepId, segmentsFromTimeline, stepPageRange, stepShowsPdf } from '../lib/timeline';
import type { EndingKind, PlanProblem, Segment, SegmentType } from '../lib/timeline';
import { isAudioAsset, isPdfAsset } from '../lib/helpers';
import PdfViewer from '../components/PdfViewer';
import { JsonTools } from '../components/JsonTools';
import { useConfirm } from '../components/ConfirmDialog';
import { STANDINGS_MODES } from '../lib/sponsors';
import type { StandingsMode } from '../lib/sponsors';

const KIND_ICON: Record<TimelineKind, typeof FileText> = { pdf: FileText, submission: Send, black: LockKeyhole, pause: Pause, standings: Trophy, music: Music, ceremony: Trophy, sponsors: FileText };

interface Props {
  bundle: Bundle;
  pageCounts: Record<string, number>;
  timeline: TimelineStep[];
  currentStepIndex: number;
  problems: PlanProblem[];
  busy: boolean;
  onChange: (timeline: TimelineStep[], cursor: number) => void;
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
  const add = (kind: TimelineKind) => {
    const lastPdf = [...timeline].reverse().find((s) => s.kind === 'pdf' && s.assetId);
    const assetId = lastPdf?.assetId ?? pdfs[0]?.id;
    const lastEnd = lastPdf ? (stepPageRange(lastPdf, count)?.end ?? 0) : 0;
    const base: TimelineStep = { id: newStepId(), kind, title: STEP_LABEL[kind] };
    if (kind === 'pdf') Object.assign(base, { title: 'Nieuwe ronde', assetId, page: lastEnd + 1, endPage: lastEnd + 1 });
    if (kind === 'submission') Object.assign(base, { title: 'Indienmoment', message: 'NU INDIENEN AUB' });
    if (kind === 'music') Object.assign(base, { title: 'Muziekfragment', audioAssetId: audios[0]?.id, autoPlayMusic: true });
    if (kind === 'ceremony') Object.assign(base, { title: 'Prijsuitreiking', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] });
    if (kind === 'standings') Object.assign(base, { standingsMode: 'order' });
    props.onChange([...timeline, base], props.currentStepIndex);
  };
  /** The zuipbeker is a standings step with its own reveal (top 3 only), so it needs its own button. */
  const addZuipbeker = () => {
    const base: TimelineStep = { id: newStepId(), kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true };
    props.onChange([...timeline, base], props.currentStepIndex);
  };

  return <div className="plan-page">
    <JsonTools bundle={bundle} pageCounts={props.pageCounts} timeline={timeline} currentStepIndex={props.currentStepIndex} busy={props.busy} onChange={props.onChange} />
    <LayoutBuilder {...props} rounds={rounds} pdfs={pdfs} audios={audios} open={wizardOpen} setOpen={setWizardOpen} count={count} />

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
          return <div key={step.id}
            className={`plan-step ${i === props.currentStepIndex ? 'plan-step-live' : ''} ${errs.length ? 'plan-step-bad' : ''} ${dragIndex === i ? 'plan-step-dragging' : ''}`}
            onDragOver={(e) => { if (dragIndex !== null && dragIndex !== i) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => { e.preventDefault(); if (dragIndex !== null && dragIndex !== i) reorder(dragIndex, i); setDragIndex(null); }}
            onDragEnd={() => setDragIndex(null)}>
            <div className="plan-step-head">
              <span className="plan-step-num">{String(timeline.slice(0, i + 1).filter((x) => x.kind !== 'sponsors').length).padStart(2, '0')}</span>
              <span className={`plan-step-icon plan-kind-${step.kind}`}><Icon size={16} /></span>
              <div className="plan-step-title"><TextField value={step.title} onCommit={(v) => update(i, { title: v.trim() || STEP_LABEL[step.kind] })} ariaLabel="Naam van de stap" /><small>{STEP_LABEL[step.kind]}{range ? ` · ${range.start === range.end ? `pagina ${range.start}` : `pagina’s ${range.start}–${range.end}`}` : ''}{i === props.currentStepIndex ? ' · NU LIVE' : ''}</small></div>
              <div className="plan-step-actions">
                {stepShowsPdf(step) && step.assetId && <button className="icon-button" title="Voorbeeld bekijken" onClick={() => setPreviewIndex(previewIndex === i ? null : i)}><Eye size={15} /></button>}
                <span className="drag-handle" draggable={!props.busy} title="Sleep om deze stap te verplaatsen" onDragStart={(e) => { setDragIndex(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}><GripVertical size={16} /></span>
                <button className="icon-button danger-icon" title="Stap verwijderen" disabled={props.busy} onClick={() => remove(i)}><Trash2 size={15} /></button>
              </div>
            </div>
            <div className="plan-step-fields">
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
              {step.kind === 'standings' && step.zuipbeker && <small className="plan-hint plan-wide">Deze stap toont de zuipbekerstand. Verplaats ze bij <b>Zuipbeker</b> (voor/na de prijsuitreiking) of sleep ze in deze lijst.</small>}
              {step.kind === 'standings' && !step.zuipbeker && <label className="plan-wide">Wat toont de beamer?<select className="input select-input" value={step.standingsMode ?? 'full'} onChange={(e) => update(i, { standingsMode: e.target.value as StandingsMode })}>{STANDINGS_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
              {step.kind === 'submission' && <label className="plan-wide">Tekst op de beamer<TextField value={step.message ?? 'NU INDIENEN AUB'} onCommit={(v) => update(i, { message: v.trim() || 'NU INDIENEN AUB' })} /></label>}
              {rounds.length > 0 && step.kind !== 'black' && step.kind !== 'pause' && <label>Hoort bij ronde<select className="input select-input" value={step.roundId ?? ''} onChange={(e) => update(i, { roundId: e.target.value || undefined })}><option value="">— geen —</option>{rounds.map((r) => <option key={r.id} value={r.id}>{r.round_order}. {r.name}</option>)}</select></label>}
            </div>
            {errs.map((e, k) => <div className="plan-step-error" key={k}><AlertTriangle size={13} /> {e}</div>)}
            {previewIndex === i && step.assetId && <StepPreview step={step} asset={bundle.assets.find((a) => a.id === step.assetId)} range={range} />}
          </div>;
        })}
      </div>
      <div className="plan-add-bar"><span>Stap toevoegen:</span>
        <button className="btn btn-secondary btn-small" onClick={() => add('pdf')} disabled={!pdfs.length} title={pdfs.length ? '' : 'Upload eerst een PDF'}><Plus size={13} /> Vragen (PDF)</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('submission')}><Plus size={13} /> Indienmoment</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('music')} disabled={!audios.length} title={audios.length ? '' : 'Upload eerst muziek'}><Plus size={13} /> Muziek</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('standings')}><Plus size={13} /> Tussenstand</button>
        <button className="btn btn-secondary btn-small" onClick={addZuipbeker} disabled={timeline.some((s) => s.kind === 'standings' && s.zuipbeker)} title={timeline.some((s) => s.kind === 'standings' && s.zuipbeker) ? 'Er staat al een zuipbeker-stap in het draaiboek' : ''}><Plus size={13} /> Zuipbeker</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('ceremony')}><Plus size={13} /> Prijsuitreiking</button>
        <button className="btn btn-secondary btn-small" onClick={() => add('pause')}><Plus size={13} /> Pauze</button>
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

type BuilderProps = Props & { rounds: Bundle['rounds']; pdfs: Asset[]; audios: Asset[]; open: boolean; setOpen: (v: boolean) => void; count: (id?: string) => number | undefined };
const TYPE_LABEL: Record<SegmentType, string> = { round: 'Vragen (ronde)', answers: 'Antwoorden', sponsor: 'Sponsors', slides: 'Dia’s (welkom, uitleg, …)', tiebreakAnswer: 'Schiftingsvraag + antwoord (alleen prijsuitreiking)', break: 'Pauze', black: 'Zwart scherm', standings: 'Tussenstand', zuipbeker: 'Zuipbeker (top 3)', submission: 'Indienmoment' };

const typeLabelFor = (type: SegmentType, roundName?: string): string => type === 'round' ? roundName ?? 'Ronde' : type === 'answers' ? `Antwoorden ${roundName ?? ''}`.trim() : type === 'sponsor' ? 'Sponsor' : type === 'tiebreakAnswer' ? 'Schiftingsvraag' : type === 'break' ? 'Pauze' : type === 'black' ? 'Zwart scherm' : type === 'standings' ? 'Tussenstand' : type === 'zuipbeker' ? 'Zuipbeker' : type === 'submission' ? 'Indienmoment' : 'Dia’s';
/** These screens have no PDF page of their own. */
export const NO_PAGE_TYPES = new Set<SegmentType>(['break', 'black', 'standings', 'zuipbeker', 'submission']);

/** "Pages 3–12 are round 1, page 13 is a sponsor…": describe the PDF once, the plan builds itself. */
function LayoutBuilder(p: BuilderProps) {
  const confirm = useConfirm();
  const roundNames = new Map(p.rounds.map((r) => [r.id, r.name]));
  const initial = () => {
    if (p.timeline.some((x) => x.kind !== 'sponsors')) return segmentsFromTimeline(p.timeline, roundNames);
    // Nothing yet: start with one row per round, one page each, in order. Only the end pages still need adjusting.
    const asset = p.pdfs[0]?.id ?? '';
    const segments: Segment[] = p.rounds.map((r, i) => ({ id: newStepId(), type: 'round', title: r.name, roundId: r.id, assetId: asset, startPage: i + 1, endPage: i + 1, submission: true, standings: false }));
    return { segments, ending: 'ceremony' as EndingKind, ceremonyStart: 0, ceremonyOrder: 'winnerFirst' as const, ceremonyPrizes: [], ceremonyTiebreak: 'before' as const, ceremonyZuipbeker: 'none' as const, submissionText: 'NU INDIENEN AUB' };
  };
  const [init] = useState(initial);
  const [rows, setRows] = useState<Segment[]>(init.segments);
  const [dragRow, setDragRow] = useState<number | null>(null);
  const [ending, setEnding] = useState<EndingKind>(init.ending);
  const [tiebreakPlacement, setTiebreakPlacement] = useState<'before' | 'after' | 'none'>(init.ceremonyTiebreak);
  const [zuipbekerPlacement, setZuipbekerPlacement] = useState<'before' | 'after' | 'none'>(init.ceremonyZuipbeker);
  const [submissionText, setSubmissionText] = useState(init.submissionText);
  // Rows can only be prefilled once a PDF exists.
  useEffect(() => { if (!p.pdfs.length) return; setRows((old) => old.map((r) => (r.assetId ? r : { ...r, assetId: p.pdfs[0].id }))); }, [p.pdfs.length]);

  const patch = (id: string, change: Partial<Segment>) => setRows((old) => old.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const reorderRow = (from: number, to: number) => setRows((old) => { if (from === to) return old; const n = [...old]; const [m] = n.splice(from, 1); n.splice(to, 0, m); return n; });
  const moveRow = (i: number, d: -1 | 1) => setRows((old) => { const n = [...old]; const j = i + d; if (j < 0 || j >= n.length) return old; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const addRow = (type: SegmentType) => setRows((old) => {
    const last = [...old].reverse().find((r) => !NO_PAGE_TYPES.has(r.type)); // these screens use no pages
    const assetId = last?.assetId || p.pdfs[0]?.id || '';
    const start = last && last.assetId === assetId ? last.endPage + 1 : 1;
    const usedRounds = new Set(old.map((r) => r.roundId).filter(Boolean));
    const round = type === 'round' ? p.rounds.find((r) => !usedRounds.has(r.id)) ?? p.rounds[0] : type === 'answers' ? p.rounds[0] : undefined;
    const noPage = NO_PAGE_TYPES.has(type);
    return [...old, { id: newStepId(), type, title: typeLabelFor(type, round?.name), roundId: round?.id, assetId: noPage ? '' : assetId, startPage: noPage ? 0 : start, endPage: noPage ? 0 : start, submission: type === 'round', standings: false, ...(type === 'standings' ? { standingsMode: 'full' as StandingsMode } : {}), ...(type === 'submission' ? { message: 'NU INDIENEN AUB' } : {}) }];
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
    if (p.timeline.some((x) => x.kind !== 'sponsors') && !await confirm({ title: 'Draaiboek vervangen?', body: 'Je huidige draaiboek wordt vervangen door deze indeling.', confirmLabel: 'Doorgaan' })) return;
    let steps = buildTimelineFromSegments(rows, { submissionText, ending, ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [], ceremonyTiebreak: tiebreakPlacement, ceremonyZuipbeker: zuipbekerPlacement });
    // Keep the prizes you already set up, and the sponsor screen (they have their own pages).
    const oldCeremony = p.timeline.find((x) => x.kind === 'ceremony');
    if (oldCeremony) steps = steps.map((x) => {
      if (x.kind !== 'ceremony') return x;
      const merged: TimelineStep = { ...oldCeremony, ceremonyTiebreak: tiebreakPlacement, ceremonyZuipbeker: zuipbekerPlacement };
      if (tiebreakPlacement === 'before') delete merged.ceremonyTiebreak;
      if (zuipbekerPlacement === 'none') delete merged.ceremonyZuipbeker;
      return merged;
    });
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
        <div className="layout-rows">
          {rows.map((r, i) => <div className={`layout-row layout-${r.type} ${dragRow === i ? 'plan-step-dragging' : ''}`} key={r.id}
            onDragOver={(e) => { if (dragRow !== null && dragRow !== i) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => { e.preventDefault(); if (dragRow !== null && dragRow !== i) reorderRow(dragRow, i); setDragRow(null); }}
            onDragEnd={() => setDragRow(null)}>
            <div className="layout-line">
              <span className="plan-step-num">{String(i + 1).padStart(2, '0')}</span>
              <select className="input select-input layout-type" value={r.type} aria-label="Soort" onChange={(e) => { const type = e.target.value as SegmentType; const linked = type === 'round' || type === 'answers'; const round = linked ? (p.rounds.find((x) => x.id === r.roundId) ?? p.rounds[0]) : undefined; patch(r.id, { type, roundId: round?.id, title: typeLabelFor(type, round?.name), submission: type === 'round' ? r.submission ?? true : false, standings: type === 'round' ? r.standings : false }); }}>{(Object.keys(TYPE_LABEL) as SegmentType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
              {r.type === 'round' || r.type === 'answers'
                ? <select className="input select-input layout-name" value={r.roundId ?? ''} aria-label="Welke ronde" onChange={(e) => patch(r.id, { roundId: e.target.value, title: typeLabelFor(r.type, roundNames.get(e.target.value) ?? r.title) })}>{p.rounds.map((x) => <option key={x.id} value={x.id}>{x.round_order}. {x.name}</option>)}{!p.rounds.length && <option value="">Maak eerst rondes aan</option>}</select>
                : <input className="input layout-name" value={r.title} aria-label="Naam" onChange={(e) => patch(r.id, { title: e.target.value })} />}
              <select className="input select-input layout-pdf" hidden={NO_PAGE_TYPES.has(r.type)} value={r.assetId} aria-label="PDF" onChange={(e) => patch(r.id, { assetId: e.target.value })}>{p.pdfs.map((a) => <option key={a.id} value={a.id}>{a.original_name}</option>)}</select>
              <label className="layout-pages" hidden={NO_PAGE_TYPES.has(r.type)}>pag. <PageInput value={r.startPage} min={1} max={p.count(r.assetId)} ariaLabel="Van pagina" onCommit={(v) => patch(r.id, { startPage: v ?? 1, endPage: Math.max(v ?? 1, r.endPage) })} /> tot <PageInput value={r.endPage} min={r.startPage} max={p.count(r.assetId)} ariaLabel="Tot pagina" onCommit={(v) => patch(r.id, { endPage: Math.max(r.startPage, v ?? r.startPage) })} /></label>
              {!NO_PAGE_TYPES.has(r.type) && p.count(r.assetId) ? <button className="btn btn-secondary btn-small" title="Tot en met de laatste pagina van de PDF" onClick={() => patch(r.id, { endPage: p.count(r.assetId)! })}>Tot einde</button> : null}
              <span className="plan-step-actions"><span className="drag-handle" draggable title="Sleep om deze rij te verplaatsen" onDragStart={(e) => { setDragRow(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}><GripVertical size={16} /></span><button className="icon-button danger-icon" title="Rij verwijderen" onClick={() => setRows((old) => old.filter((x) => x.id !== r.id))}><Trash2 size={15} /></button></span>
            </div>
            {r.type === 'tiebreakAnswer' && <div className="layout-line layout-extras"><label className="plan-check">De schiftingsvraag zelf staat op pagina <PageInput value={r.tiebreakQuestionPage} min={1} max={p.count(r.assetId)} allowEmpty ariaLabel="Pagina van de schiftingsvraag" onCommit={(v) => patch(r.id, { tiebreakQuestionPage: v ?? undefined })} /></label></div>}
            {r.type === 'standings' && <div className="layout-line layout-extras"><label className="plan-check">Wat toont de beamer? <select className="input select-input" aria-label="Wat toont de tussenstand" value={r.standingsMode ?? 'full'} onChange={(e) => patch(r.id, { standingsMode: e.target.value as StandingsMode })}>{STANDINGS_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label></div>}
            {r.type === 'submission' && <div className="layout-line layout-extras"><label className="plan-check">Tekst op de beamer <input className="input" value={r.message ?? 'NU INDIENEN AUB'} onChange={(e) => patch(r.id, { message: e.target.value })} /></label></div>}
            {r.type === 'round' && <div className="layout-line layout-extras">
              <label className="plan-check"><input type="checkbox" checked={r.submission ?? false} onChange={(e) => patch(r.id, { submission: e.target.checked })} /> Indienmoment erna</label>
              <label className="plan-check"><input type="checkbox" checked={r.standings ?? false} onChange={(e) => patch(r.id, { standings: e.target.checked })} /> Tussenstand erna</label>
              {r.standings && <label className="plan-check"><select className="input select-input" aria-label="Wat toont de tussenstand" value={r.standingsMode ?? 'order'} onChange={(e) => patch(r.id, { standingsMode: e.target.value as StandingsMode })}>{STANDINGS_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
              {p.audios.length > 0 && <label className="plan-check">Muziek <select className="input select-input" value={r.audioAssetId ?? ''} onChange={(e) => patch(r.id, { audioAssetId: e.target.value || undefined })}><option value="">geen</option>{p.audios.map((a) => <option key={a.id} value={a.id}>{a.original_name}</option>)}</select></label>}
            </div>}
          </div>)}
          {!rows.length && <div className="subtle-label layout-empty">Nog geen rijen. Voeg hieronder je eerste ronde of sponsor toe.</div>}
        </div>
        <div className="plan-add-bar"><span>Rij toevoegen:</span><button className="btn btn-secondary btn-small" onClick={() => addRow('round')} disabled={!p.rounds.length} title={p.rounds.length ? '' : 'Maak eerst rondes aan'}><Plus size={13} /> Ronde</button><button className="btn btn-secondary btn-small" onClick={() => addRow('sponsor')}><Plus size={13} /> Sponsor</button><button className="btn btn-secondary btn-small" onClick={() => addRow('slides')}><Plus size={13} /> Dia’s</button><button className="btn btn-secondary btn-small" onClick={() => addRow('answers')} disabled={!p.rounds.length} title="Antwoordpagina’s van een ronde"><Plus size={13} /> Antwoorden</button><button className="btn btn-secondary btn-small" onClick={() => addRow('tiebreakAnswer')} disabled={rows.some((x) => x.type === 'tiebreakAnswer')} title="Het antwoord op de schiftingsvraag, alleen zichtbaar bij de prijsuitreiking"><Plus size={13} /> Schiftingsvraag</button><button className="btn btn-secondary btn-small" onClick={() => addRow('break')} title="Een pauze (beamer toont PAUZE) op deze plaats, zonder PDF-pagina"><Plus size={13} /> Pauze</button><button className="btn btn-secondary btn-small" onClick={() => addRow('black')} title="Zwart scherm op deze plaats, zonder PDF-pagina"><Plus size={13} /> Zwart scherm</button><button className="btn btn-secondary btn-small" onClick={() => addRow('standings')} title="Tussenstand op deze plaats, zonder PDF-pagina"><Plus size={13} /> Tussenstand</button><button className="btn btn-secondary btn-small" onClick={() => addRow('zuipbeker')} title="Zuipbeker top 3 op deze plaats, zonder PDF-pagina"><Plus size={13} /> Zuipbeker</button><button className="btn btn-secondary btn-small" onClick={() => addRow('submission')} title="Indienmoment op deze plaats, zonder PDF-pagina"><Plus size={13} /> Indienmoment</button></div>
        {coverage.length > 0 && <div className="layout-coverage">{coverage.map((c) => <div key={c.asset.id} className={c.free.length ? 'coverage-warn' : 'coverage-ok'}>{c.free.length ? <AlertTriangle size={13} /> : <ListChecks size={13} />} <b>{c.asset.original_name}</b>: {c.total} pagina’s, {c.usedCount} ingedeeld{c.free.length ? ` · nog niet ingedeeld: ${c.free.join(', ')}` : ' · alles ingedeeld'}</div>)}</div>}
        <div className="wizard-foot">
          <label className="plan-wide">Einde van de quiz<select className="input select-input" value={ending} onChange={(e) => setEnding(e.target.value as EndingKind)}><option value="ceremony">Prijsuitreiking met animatie (instellen bij stap 6)</option><option value="standings">Gewone eindstand</option><option value="none">Niets</option></select></label>
          {ending === 'ceremony' && <label className="plan-wide">Schiftingsvraag<select className="input select-input" value={tiebreakPlacement} onChange={(e) => setTiebreakPlacement(e.target.value as 'before' | 'after' | 'none')}><option value="before">Eerst de vraag en het antwoord, dan de prijzen</option><option value="after">Eerst de prijzen, dan vraag en antwoord</option><option value="none">Niet tonen</option></select></label>}
          {ending === 'ceremony' && <label className="plan-wide">Zuipbeker<select className="input select-input" value={zuipbekerPlacement} onChange={(e) => setZuipbekerPlacement(e.target.value as 'before' | 'after' | 'none')}><option value="none">Niet tonen in het draaiboek</option><option value="before">Voor de prijsuitreiking</option><option value="after">Na de prijsuitreiking</option></select></label>}
          <label className="plan-wide">Tekst bij indienmoment<input className="input" value={submissionText} onChange={(e) => setSubmissionText(e.target.value)} /></label>
          <button className="btn btn-primary" onClick={build}><Sparkles size={16} /> Draaiboek opbouwen</button>
        </div>
      </>}
    </>}
  </section>;
}
