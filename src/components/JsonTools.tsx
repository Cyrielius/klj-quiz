import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, FileJson, FileUp, MessageSquareText, Search, Upload } from 'lucide-react';
import type { Bundle, Round, TimelineStep } from '../types';
import { NOTES_EXAMPLE, PAGES_EXAMPLE, PAGE_TYPES, PAGE_TYPE_HELP, QUIZ_JSON_AI_GUIDE, applyNotes, bindRoundIds, exportNotes, exportPages, parseJsonText, parseNotesJson, parsePagesJson } from '../lib/importExport';
import type { Issues, ParsedRoundSpec, PdfRef } from '../lib/importExport';
import { applyCollectedNotes, buildFrames, buildTimelineFromSegments, collectNotes, inheritCeremonyState, noteKey, withNote } from '../lib/timeline';
import { isPdfAsset } from '../lib/helpers';
import { useConfirm } from './ConfirmDialog';

interface Props {
  bundle: Bundle;
  pageCounts: Record<string, number>;
  timeline: TimelineStep[];
  currentStepIndex: number;
  busy: boolean;
  onChange: (timeline: TimelineStep[], cursor: number) => void;
  onEnsureRounds?: (rounds: ParsedRoundSpec[]) => Promise<Round[]>;
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Import / export of the page layout and of all speaker notes, plus a plain editor for the notes. */
export function JsonTools(p: Props) {
  const confirm = useConfirm();
  const [tab, setTab] = useState<'pages' | 'notes'>('pages');
  const [text, setText] = useState('');
  const [issues, setIssues] = useState<(Issues & { summary?: string }) | null>(null);
  const [mergeNotes, setMergeNotes] = useState(true);
  const [done, setDone] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const pc = (id?: string) => (id ? p.pageCounts[id] || undefined : undefined);
  const pdfs: PdfRef[] = p.bundle.assets.filter(isPdfAsset).map((a) => ({ id: a.id, name: a.original_name, pages: p.pageCounts[a.id] || undefined }));
  const rounds = [...p.bundle.rounds].sort((a, b) => a.round_order - b.round_order);
  const defaultId = useMemo(() => {
    const uses = new Map<string, number>(); p.timeline.forEach((s) => { if (s.kind === 'pdf' && s.assetId) uses.set(s.assetId, (uses.get(s.assetId) ?? 0) + 1); });
    return [...uses.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? pdfs[0]?.id;
  }, [p.timeline, pdfs.length]);
  const hasPlan = p.timeline.some((s) => s.kind !== 'sponsors');

  const switchTab = (t: 'pages' | 'notes') => { setTab(t); setText(''); setIssues(null); setDone(''); };
  const loadExample = () => { setText(tab === 'pages' ? PAGES_EXAMPLE : NOTES_EXAMPLE); setIssues(null); setDone(''); };
  const loadCurrent = () => { setText(tab === 'pages' ? exportPages(p.timeline, pdfs, rounds, pc) : exportNotes(p.timeline, pdfs, pc)); setIssues(null); setDone(''); };

  async function run(apply: boolean) {
    setDone('');
    const parsed = parseJsonText(text);
    if (parsed.error) { setIssues({ errors: [parsed.error], warnings: [] }); return; }
    if (tab === 'notes') {
      const r = parseNotesJson(parsed.value, pdfs, defaultId);
      if (r.errors.length || !apply) { setIssues({ ...r, summary: r.errors.length ? undefined : `${r.entries.length} dia’s gelezen (${r.empty} leeg). Klaar om te importeren.` }); return; }
      const out = applyNotes(p.timeline, r.entries, pc, mergeNotes ? 'merge' : 'replace');
      p.onChange(out.timeline, p.currentStepIndex);
      const warnings = [...r.warnings];
      if (out.skipped.length) warnings.push(`${out.skipped.length} dia’s met tekst zitten niet in het draaiboek en zijn niet opgeslagen (${out.skipped.slice(0, 12).join(', ')}${out.skipped.length > 12 ? ', …' : ''}). Deel ze eerst in bij “Indeling van je PDF”.`);
      setIssues({ errors: [], warnings });
      setDone(`${out.applied} spreekteksten geïmporteerd.`);
      return;
    }
    const r = parsePagesJson(parsed.value, pdfs, defaultId, rounds);
    if (r.errors.length || !apply) {
      const roundPart = r.rounds.length ? ` en ${r.rounds.length} ronde(s)` : '';
      setIssues({ ...r, summary: r.errors.length ? undefined : `${r.segments.length} blokken${roundPart} gevonden. Klaar om het draaiboek op te bouwen.` });
      return;
    }
    if (hasPlan && !await confirm({ title: 'Draaiboek vervangen?', body: 'Je huidige draaiboek wordt vervangen door deze indeling. Prijzen, sponsors en spreekteksten blijven bewaard.', confirmLabel: 'Doorgaan' })) return;
    let segments = r.segments;
    if (r.rounds.length && p.onEnsureRounds) {
      const ensured = await p.onEnsureRounds(r.rounds);
      segments = bindRoundIds(segments, ensured);
    }
    const saved = collectNotes(p.timeline);
    let steps = buildTimelineFromSegments(segments, { submissionText: r.settings.submissionText, ending: r.settings.ending });
    steps = inheritCeremonyState(steps, p.timeline);
    steps = applyCollectedNotes(steps, saved, pc);
    if (r.notes.length) steps = applyNotes(steps, r.notes, pc, 'merge').timeline;
    steps = [...steps, ...p.timeline.filter((x) => x.kind === 'sponsors')];
    if (!steps.some((x) => x.kind !== 'sponsors')) { setIssues({ errors: ['Er is niets om op te bouwen.'], warnings: [] }); return; }
    p.onChange(steps, -1);
    setIssues({ errors: [], warnings: r.warnings });
    setDone(`Draaiboek opgebouwd: ${steps.filter((x) => x.kind !== 'sponsors').length} stappen${r.rounds.length ? ` (${r.rounds.length} ronde(s) verwerkt)` : ''}.`);
  }

  function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 5_000_000) { setIssues({ errors: ['Dit bestand is te groot voor een JSON-bestand (max. 5 MB).'], warnings: [] }); return; }
    void file.text().then((t) => { setText(t); setIssues(null); setDone(''); });
    if (fileRef.current) fileRef.current.value = '';
  }

  return <section className="panel json-tools">
    <div className="panel-heading"><div><h2><FileJson size={19} /> Importeren en exporteren (JSON)</h2></div></div>
    <div className="score-filter-tabs json-tabs">
      <button className={tab === 'pages' ? 'selected' : ''} onClick={() => switchTab('pages')}>PDF-indeling &amp; draaiboek (JSON)</button>
      <button className={tab === 'notes' ? 'selected' : ''} onClick={() => switchTab('notes')}>Spreekteksten per dia</button>
    </div>
    <div className="json-actions">
      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
      <button className="btn btn-secondary btn-small" onClick={() => fileRef.current?.click()}><FileUp size={14} /> JSON-bestand kiezen</button>
      <button className="btn btn-secondary btn-small" onClick={loadCurrent} disabled={!hasPlan} title={hasPlan ? '' : 'Er is nog geen draaiboek'}>Huidige gegevens in het vak zetten</button>
      <button className="btn btn-secondary btn-small" onClick={loadExample}>Voorbeeld in het vak zetten</button>
      <button className="btn btn-secondary btn-small" onClick={() => download(tab === 'pages' ? 'pagina-indeling.json' : 'spreekteksten.json', tab === 'pages' ? exportPages(p.timeline, pdfs, rounds, pc) : exportNotes(p.timeline, pdfs, pc))} disabled={!hasPlan}><Download size={14} /> Huidige exporteren</button>
      <button className="btn btn-secondary btn-small" onClick={() => download(tab === 'pages' ? 'voorbeeld-pagina-indeling.json' : 'voorbeeld-spreekteksten.json', tab === 'pages' ? PAGES_EXAMPLE : NOTES_EXAMPLE)} title="Volledig voorbeeldbestand van dit JSON-formaat"><Download size={14} /> Voorbeeld-JSON</button>
      {tab === 'pages' && <button className="btn btn-secondary btn-small" onClick={() => download('quiz-json-uitleg-voor-ai.md', QUIZ_JSON_AI_GUIDE)} title="Uitleg van alle velden plus het volledige voorbeeld, om aan je AI-assistent te geven"><Download size={14} /> AI-uitleg + voorbeeld</button>}
    </div>
    <textarea className="input json-box" spellCheck={false} placeholder={tab === 'pages' ? '{\n  "pages": [ { "page": 1, "type": "intro", "title": "KLJ Quiz" } ]\n}' : '{\n  "slides": [ { "slide": 1, "text": "Welkom!" } ]\n}'} value={text} onChange={(e) => { setText(e.target.value); setIssues(null); setDone(''); }} />
    {tab === 'pages' && <details className="json-types"><summary>Welke velden en types kan ik in deze gecombineerde JSON gebruiken?</summary><ul>{PAGE_TYPES.map((t) => <li key={t}><code>{t}</code> — {PAGE_TYPE_HELP[t]}</li>)}</ul><p>Je kan optioneel <code>"rounds"</code> meegeven (<code>round</code>, <code>name</code>, <code>max_points</code>, of <code>tiebreak: true</code> + <code>answer</code>) om rondes automatisch aan te maken. <code>pauze</code> en <code>indienmoment</code> zijn gewone dia’s uit je PDF zodra je <code>page</code> meegeeft: elke pauze en elk indienmoment heeft dan haar eigen pagina en haar eigen stap in het draaiboek. Schermen zoals <code>tussenstand</code>, <code>prijsuitreiking</code>, <code>schiftingsvraag</code>, <code>zuipbeker</code> en <code>zwart</code> hebben geen <code>page</code> nodig.</p><p>Laat je de quiz door een AI omzetten? Download <b>AI-uitleg + voorbeeld</b>: daarin staan alle velden uitgelegd én het volledige voorbeeldbestand, klaar om aan je AI-assistent te geven.</p></details>}
    {tab === 'notes' && <label className="plan-check json-merge"><input type="checkbox" checked={mergeNotes} onChange={(e) => setMergeNotes(e.target.checked)} /> Alleen deze dia's wijzigen</label>}
    <div className="json-actions">
      <button className="btn btn-secondary" onClick={() => run(false)} disabled={!text.trim()}><Check size={15} /> Controleren</button>
      <button className="btn btn-primary" onClick={() => run(true)} disabled={!text.trim() || p.busy}><Upload size={15} /> {tab === 'pages' ? 'Importeren en draaiboek opbouwen' : 'Spreekteksten importeren'}</button>
    </div>
    {issues?.errors.length ? <div className="form-error json-issues"><AlertTriangle size={16} /><div><b>Niet geïmporteerd. Dit moet eerst aangepast worden:</b><ul>{issues.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div></div> : null}
    {issues?.summary && <div className="form-info json-issues"><Check size={16} /> {issues.summary}</div>}
    {done && <div className="form-info json-issues"><Check size={16} /> <b>{done}</b></div>}
    {issues?.warnings.length ? <div className="form-info json-issues json-warn"><AlertTriangle size={16} /><div><b>Opmerkingen:</b><ul>{issues.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul></div></div> : null}
    {tab === 'notes' && <NotesEditor {...p} />}
  </section>;
}

/** All notes in a list: pick a slide, type, done. */
function NotesEditor(p: Props) {
  const [query, setQuery] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [pageNo, setPageNo] = useState(0);
  const pc = (id?: string) => (id ? p.pageCounts[id] || undefined : undefined);
  const frames = useMemo(() => buildFrames(p.timeline, pc, 8, p.bundle.teams.length), [p.timeline, p.pageCounts, p.bundle.teams.length]);
  const rows = frames.map((f) => {
    const step = p.timeline[f.stepIndex]; const key = noteKey(f);
    const revealLabel = step.zuipbeker ? `Zuipbeker: ${f.reveal === 0 ? 'start' : `onthulling ${f.reveal}`}` : `Prijsuitreiking: ${f.reveal === 0 ? 'start' : `onthulling ${f.reveal}`}`;
    return { f, step, key, note: step.notes?.[key] ?? '', label: f.page != null ? `Dia ${f.page}` : f.reveal !== undefined ? revealLabel : step.title };
  }).filter((r) => (!onlyEmpty || !r.note.trim()) && (!query.trim() || `${r.label} ${r.step.title} ${r.note}`.toLowerCase().includes(query.trim().toLowerCase())));
  const PER = 15; const pages = Math.max(1, Math.ceil(rows.length / PER)); const cur = Math.min(pageNo, pages - 1);
  const filled = frames.filter((f) => (p.timeline[f.stepIndex].notes?.[noteKey(f)] ?? '').trim()).length;
  return <div className="notes-editor">
    <div className="panel-heading"><div><h3><MessageSquareText size={17} /> Spreekteksten bewerken</h3></div><span className="max-points-pill">{filled} / {frames.length} ingevuld</span></div>
    <div className="json-actions"><label className="notes-search"><Search size={14} /><input className="input" placeholder="Zoek in titels en teksten" value={query} onChange={(e) => { setQuery(e.target.value); setPageNo(0); }} /></label>
      <label className="plan-check"><input type="checkbox" checked={onlyEmpty} onChange={(e) => { setOnlyEmpty(e.target.checked); setPageNo(0); }} /> Alleen dia’s zonder tekst</label></div>
    {!rows.length && <div className="subtle-label">Geen dia’s gevonden. Bouw eerst een draaiboek op.</div>}
    {rows.slice(cur * PER, cur * PER + PER).map((r) => <NoteRow key={`${r.step.id}-${r.key}`} label={r.label} title={r.step.title} value={r.note} onCommit={(v) => p.onChange(withNote(p.timeline, r.f.stepIndex, r.key, v), p.currentStepIndex)} />)}
    {pages > 1 && <div className="file-preview-controls"><button className="btn btn-secondary btn-small" disabled={cur === 0} onClick={() => setPageNo(cur - 1)}>Vorige</button><span>Blok {cur + 1} van {pages}</span><button className="btn btn-secondary btn-small" disabled={cur >= pages - 1} onClick={() => setPageNo(cur + 1)}>Volgende</button></div>}
  </div>;
}

export function NoteRow({ label, title, value, onCommit }: { label: string; title: string; value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) { setSeen(value); setDraft(value); }
  return <label className="note-row"><span><b>{label}</b><small>{title}</small></span><textarea className="input" rows={2} placeholder="Wat zeg je bij deze dia? (mag leeg blijven)" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onCommit(draft); }} /></label>;
}
