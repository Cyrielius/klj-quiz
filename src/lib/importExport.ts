/**
 * JSON import / export for speaker notes and for the page layout of a PDF.
 * Pure functions (no React, no network) so they can be tested in Node.
 *
 *  - Notes file:  { "file": "quiz.pdf", "slides": [ { "slide": 1, "text": "Welkom!" }, … ] }
 *  - Pages file:  { "file": "quiz.pdf", "settings": { … }, "pages": [ { "page": 1, "type": "intro", "title": "…" }, … ] }
 *
 * Slide number = PDF page number. Every function returns errors (block the import) and warnings (just information).
 */
import type { Round, TimelineStep } from '../types';
import { clampPage, newStepId, stepPageRange } from './timeline';
import type { EndingKind, PageCountLookup, Segment } from './timeline';
import type { StandingsMode } from './sponsors';

export interface Issues { errors: string[]; warnings: string[] }
export interface PdfRef { id: string; name: string; pages?: number }

const normName = (v: string) => v.trim().toLowerCase().replace(/\.pdf$/, '');
export const MAX_ISSUES = 25;
const cap = (list: string[]) => (list.length > MAX_ISSUES ? [...list.slice(0, MAX_ISSUES), `… en nog ${list.length - MAX_ISSUES} andere.`] : list);

/** JSON.parse with a readable Dutch error message. */
export function parseJsonText(text: string): { value?: unknown; error?: string } {
  const raw = text.replace(/^\uFEFF/, '').trim();
  if (!raw) return { error: 'Er staat niets in het vak. Kies een bestand of plak de JSON.' };
  try { return { value: JSON.parse(raw) }; } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const pos = /position (\d+)/.exec(msg);
    let where = '';
    if (pos) { const before = raw.slice(0, Number(pos[1])); const line = before.split('\n').length; where = ` (ongeveer op regel ${line})`; }
    return { error: `Dit is geen geldige JSON${where}. Meestal ontbreekt er een komma, een aanhalingsteken of een accolade. Technisch: ${msg}` };
  }
}

/** Which PDF does a file name / default point to? */
export function resolvePdf(pdfs: PdfRef[], name: unknown, defaultId: string | undefined): { id?: string; error?: string } {
  if (name == null || name === '') return defaultId ? { id: defaultId } : { error: 'Er is geen PDF om aan te koppelen. Upload eerst een PDF bij Bestanden.' };
  if (typeof name !== 'string') return { error: '"file" moet een bestandsnaam zijn.' };
  const hit = pdfs.find((a) => normName(a.name) === normName(name));
  return hit ? { id: hit.id } : { error: `PDF “${name}” is niet geüpload. Beschikbaar: ${pdfs.map((a) => a.name).join(', ') || 'geen'}.` };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const asInt = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : null);

// ======================= Speaker notes =======================

export interface NoteEntry { assetId: string; page: number; text: string }
export interface NotesParse extends Issues { entries: NoteEntry[]; total: number; empty: number }

export function parseNotesJson(value: unknown, pdfs: PdfRef[], defaultId: string | undefined, answerTexts: string[] = [], guardedPages: Set<string> = new Set()): NotesParse {
  const errors: string[] = []; const warnings: string[] = []; const entries: NoteEntry[] = [];
  const list = Array.isArray(value) ? value : isObj(value) ? value.slides : undefined;
  if (!Array.isArray(list)) return { errors: ['Verwacht {"slides": [ {"slide": 1, "text": "…"} ]}. Het veld "slides" ontbreekt of is geen lijst.'], warnings, entries, total: 0, empty: 0 };
  const topFile = isObj(value) ? value.file : undefined;
  const seen = new Map<string, number>(); let empty = 0;
  list.forEach((item, idx) => {
    const label = `Item ${idx + 1}`;
    if (!isObj(item)) { errors.push(`${label}: dit moet een object zijn met "slide" en "text".`); return; }
    const n = asInt(item.slide ?? item.page);
    if (n === null || n < 1) { errors.push(`${label}: "slide" moet een heel getal van 1 of hoger zijn (nu: ${JSON.stringify(item.slide)}).`); return; }
    const t = item.text;
    if (t != null && typeof t !== 'string') { errors.push(`Dia ${n}: "text" moet tekst zijn (of leeg).`); return; }
    const ref = resolvePdf(pdfs, item.file ?? topFile, defaultId);
    if (!ref.id) { errors.push(`Dia ${n}: ${ref.error}`); return; }
    const key = `${ref.id}|${n}`;
    if (seen.has(key)) { errors.push(`Dia ${n} komt dubbel voor (item ${seen.get(key)} en ${idx + 1}). Elke dia mag maar één keer voorkomen.`); return; }
    seen.set(key, idx + 1);
    const pages = pdfs.find((a) => a.id === ref.id)?.pages;
    if (pages && n > pages) { errors.push(`Dia ${n} bestaat niet: de PDF heeft ${pages} pagina’s.`); return; }
    const text = (t ?? '') as string;
    if (!text.trim()) empty++;
    else if (!guardedPages.has(key)) {
      for (const a of answerTexts) if (a && new RegExp(`(^|[^\\d.,])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(',', '[.,]')}($|[^\\d])`).test(text)) { warnings.push(`Dia ${n}: de tekst bevat “${a}”, het antwoord op de schiftingsvraag. Dat mag pas bij de prijsuitreiking verschijnen.`); break; }
    }
    entries.push({ assetId: ref.id, page: n, text });
  });
  if (empty) warnings.push(`${empty} dia’s hebben een lege spreektekst (dat mag).`);
  return { errors: cap(errors), warnings: cap(warnings), entries, total: list.length, empty };
}

/** Put the notes on the steps that show those pages. Pages that are not in the plan are reported, not lost silently. */
export function applyNotes(timeline: TimelineStep[], entries: NoteEntry[], pageCount: PageCountLookup, mode: 'replace' | 'merge'): { timeline: TimelineStep[]; applied: number; skipped: number[] } {
  const map = new Map(entries.map((e) => [`${e.assetId}|${e.page}`, e.text]));
  const hit = new Set<string>();
  const out = timeline.map((s) => {
    const range = stepPageRange(s, pageCount);
    const notes: Record<string, string> = mode === 'merge' ? { ...(s.notes ?? {}) } : Object.fromEntries(Object.entries(s.notes ?? {}).filter(([k]) => !/^\d+$/.test(k)));
    if (range && s.assetId) for (let p = range.start; p <= range.end; p++) {
      const k = `${s.assetId}|${p}`;
      if (!map.has(k)) continue;
      hit.add(k);
      const text = map.get(k)!;
      if (text.trim()) notes[String(p)] = text; else delete notes[String(p)];
    }
    const { notes: _o, ...rest } = s; void _o;
    return Object.keys(notes).length ? { ...s, notes } : rest;
  });
  const skipped = entries.filter((e) => e.text.trim() && !hit.has(`${e.assetId}|${e.page}`)).map((e) => e.page);
  return { timeline: out, applied: hit.size, skipped };
}

export function exportNotes(timeline: TimelineStep[], pdfs: PdfRef[], pageCount: PageCountLookup): string {
  const used = new Set<string>(); const rows: { file?: string; slide: number; title: string; text: string }[] = [];
  for (const s of timeline) {
    const r = stepPageRange(s, pageCount); if (!r || !s.assetId) continue;
    for (let p = r.start; p <= r.end; p++) { const key = `${s.assetId}|${p}`; if (used.has(key)) continue; used.add(key); rows.push({ file: s.assetId, slide: p, title: s.title, text: s.notes?.[String(p)] ?? '' }); }
  }
  const files = new Set(rows.map((r) => r.file));
  const single = files.size <= 1;
  const name = (id?: string) => pdfs.find((a) => a.id === id)?.name ?? '';
  const body = rows.map((r) => ({ ...(single ? {} : { file: name(r.file) }), slide: r.slide, title: r.title, text: r.text }));
  return JSON.stringify({ ...(single && rows[0] ? { file: name(rows[0].file) } : {}), slides: body }, null, 2);
}

export const NOTES_EXAMPLE = JSON.stringify({
  file: 'hoofdquiz.pdf',
  slides: [
    { slide: 1, text: 'Welkom allemaal bij onze quiz! Even stil graag, we beginnen zo.' },
    { slide: 2, text: 'We beginnen met ronde 1. Eén antwoordblad per ploeg.' },
    { slide: 3, text: '' },
    { slide: 4, text: 'Dit is de eerste vraag. Lees ze twee keer voor.' },
  ],
}, null, 2);

// ======================= Page layout =======================

export const PAGE_TYPES = ['intro', 'cover', 'slides', 'round_intro', 'question', 'image', 'answer', 'interlude', 'outro', 'sponsor', 'break', 'tiebreak_question', 'tiebreak_answer', 'zuipbeker', 'standings', 'black', 'submission'] as const;
export type PageType = typeof PAGE_TYPES[number];
export const PAGE_TYPE_HELP: Record<PageType, string> = {
  intro: 'cover of openingsdia', cover: 'zelfde als intro', slides: 'gewone dia (welkom, uitleg, spelregels)', round_intro: 'dia die een ronde aankondigt (met "round")',
  question: 'vraag van een ronde (met "round" en "question")', image: 'pagina met afbeelding (met "round" als ze bij een ronde hoort)', answer: 'antwoordpagina van een ronde (met "round")',
  interlude: 'tussenpagina', outro: 'afsluiter', sponsor: 'sponsorpagina',
  break: 'pauze: GEEN paginanummer nodig. Staat precies waar je ze in de lijst zet (of na pagina N met "after_page"), ook midden in een ronde. Geen vraag, geen indienmoment',
  tiebreak_question: 'de schiftingsvraag: wordt NIET in een ronde getoond, enkel vlak voor de prijsuitreiking', tiebreak_answer: 'het antwoord op de schiftingsvraag: enkel vlak voor de prijsuitreiking, één klik na de vraag',
  zuipbeker: 'de zuipbeker top 3: GEEN paginanummer nodig. Onthult derde, tweede en winnaar, nooit alle plaatsen',
  standings: 'tussenstand: GEEN paginanummer nodig. Zet "mode" op order, top3, hidden of full',
  black: 'zwart scherm: GEEN paginanummer nodig', submission: 'indienmoment: GEEN paginanummer nodig. Zet de tekst in "message"',
};
export interface PagesSettings { submission: boolean; submissionText: string; standingsAfterRounds: number[]; standingsMode: StandingsMode; ending: EndingKind }
export interface PagesParse extends Issues { segments: Segment[]; settings: PagesSettings; notes: NoteEntry[]; pageTypes: Map<string, PageType> }

const STANDINGS_IDS: StandingsMode[] = ['order', 'top3', 'hidden', 'full'];
const DEFAULT_TITLE: Partial<Record<PageType, string>> = { intro: 'Cover', cover: 'Cover', interlude: 'Tussenpagina', outro: 'Afsluiter', sponsor: 'Sponsor', slides: 'Dia’s', image: 'Afbeelding', break: 'Pauze' };
/** Page types that are shown in the flow as a block of their own, never part of a round. */
const SPECIAL_TYPES: PageType[] = ['tiebreak_question', 'tiebreak_answer'];
/** Page types that need no PDF page: they are a full screen of their own. */
const NO_PAGE_PAGE_TYPES: PageType[] = ['break', 'black', 'standings', 'zuipbeker', 'submission'];

export function parsePagesJson(value: unknown, pdfs: PdfRef[], defaultId: string | undefined, rounds: Round[]): PagesParse {
  const errors: string[] = []; const warnings: string[] = [];
  const settings: PagesSettings = { submission: true, submissionText: 'NU INDIENEN AUB', standingsAfterRounds: [], standingsMode: 'order', ending: 'ceremony' };
  const empty = (): PagesParse => ({ errors: cap(errors), warnings: cap(warnings), segments: [], settings, notes: [], pageTypes: new Map() });
  const list = Array.isArray(value) ? value : isObj(value) ? value.pages : undefined;
  if (!Array.isArray(list)) { errors.push('Verwacht {"pages": [ {"page": 1, "type": "intro"} ]}. Het veld "pages" ontbreekt of is geen lijst.'); return empty(); }
  if (isObj(value) && isObj(value.settings)) {
    const st = value.settings;
    if (typeof st.submission === 'boolean') settings.submission = st.submission;
    if (typeof st.submissionText === 'string' && st.submissionText.trim()) settings.submissionText = st.submissionText.trim();
    if (Array.isArray(st.standingsAfterRounds)) settings.standingsAfterRounds = st.standingsAfterRounds.map(asInt).filter((n): n is number => n !== null);
    if (typeof st.standingsMode === 'string') { if (STANDINGS_IDS.includes(st.standingsMode as StandingsMode)) settings.standingsMode = st.standingsMode as StandingsMode; else errors.push(`settings.standingsMode “${st.standingsMode}” is onbekend. Kies uit: ${STANDINGS_IDS.join(', ')}.`); }
    if (typeof st.ending === 'string') { if (['ceremony', 'standings', 'none'].includes(st.ending)) settings.ending = st.ending as EndingKind; else errors.push('settings.ending moet "ceremony", "standings" of "none" zijn.'); }
  }
  const topFile = isObj(value) ? value.file : undefined;
  const roundByNumber = new Map(rounds.map((r) => [r.round_order, r]));
  const seen = new Map<string, number>();
  type P = { asset: string; page: number; type: PageType; title?: string; round?: number; question?: number; note?: string; message?: string; afterPage?: number; mode?: StandingsMode };
  const pages: P[] = [];
  list.forEach((item, idx) => {
    const label = `Item ${idx + 1}`;
    if (!isObj(item)) { errors.push(`${label}: dit moet een object zijn met "page" en "type".`); return; }
    if (NO_PAGE_PAGE_TYPES.includes(item.type as PageType)) {
      // These screens are not a PDF page: no number needed, nothing is used up, and they can never collide with a real page.
      const kind = item.type as PageType;
      const nameNl = kind === 'break' ? 'pauze' : kind === 'black' ? 'zwart scherm' : kind === 'standings' ? 'tussenstand' : kind === 'zuipbeker' ? 'zuipbeker' : 'indienmoment';
      for (const f of ['title', 'message', 'note', 'text', 'mode'] as const) if (item[f] != null && typeof item[f] !== 'string') { errors.push(`${label} (${nameNl}): "${f}" moet tekst zijn.`); return; }
      let afterPage: number | undefined;
      if (kind === 'break') {
        const after = item.after_page ?? item.afterPage;
        afterPage = after == null ? undefined : asInt(after) ?? undefined;
        if (after != null && (!afterPage || afterPage < 1)) { errors.push(`${label} (pauze): "after_page" moet een paginanummer zijn.`); return; }
        if (item.page != null) warnings.push(`${label} (pauze): "page" wordt bij een pauze genegeerd. De pauze staat op haar plaats in de lijst; gebruik "after_page" om ze na een bepaalde pagina te zetten.`);
      } else if (item.page != null) {
        warnings.push(`${label} (${nameNl}): "page" wordt genegeerd; deze stap staat op haar plaats in de lijst.`);
      }
      let mode: StandingsMode | undefined;
      if (kind === 'standings') {
        const raw = item.mode ?? item.standingsMode;
        if (raw != null && typeof raw === 'string') {
          if (!STANDINGS_IDS.includes(raw as StandingsMode)) { errors.push(`${label} (tussenstand): mode “${raw}” is onbekend. Kies uit: ${STANDINGS_IDS.join(', ')}.`); return; }
          mode = raw as StandingsMode;
        }
      }
      const t = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined;
      pages.push({
        asset: '', page: 0, type: kind, title: t,
        message: typeof item.message === 'string' && item.message.trim() ? item.message.trim() : undefined,
        note: typeof item.note === 'string' ? item.note : typeof item.text === 'string' ? item.text : undefined,
        afterPage, mode,
      });
      return;
    }
    const n = asInt(item.page);
    if (n === null || n < 1) { errors.push(`${label}: "page" moet een heel getal van 1 of hoger zijn.`); return; }
    const type = item.type as PageType;
    if (!PAGE_TYPES.includes(type)) { errors.push(`Pagina ${n}: type “${String(item.type)}” is onbekend. Kies uit: ${PAGE_TYPES.join(', ')}.`); return; }
    const ref = resolvePdf(pdfs, item.file ?? topFile, defaultId);
    if (!ref.id) { errors.push(`Pagina ${n}: ${ref.error}`); return; }
    const key = `${ref.id}|${n}`;
    if (seen.has(key)) { errors.push(`Pagina ${n} komt dubbel voor (item ${seen.get(key)} en ${idx + 1}). Elke pagina mag maar één keer voorkomen.`); return; }
    seen.set(key, idx + 1);
    const total = pdfs.find((a) => a.id === ref.id)?.pages;
    if (total && n > total) { errors.push(`Pagina ${n} bestaat niet: de PDF heeft ${total} pagina’s.`); return; }
    if (item.title != null && typeof item.title !== 'string') { errors.push(`Pagina ${n}: "title" moet tekst zijn.`); return; }
    let round: number | undefined; let question: number | undefined;
    if (item.round != null) { const r = asInt(item.round); if (r === null) { errors.push(`Pagina ${n}: "round" moet een getal zijn.`); return; } round = r; }
    if (item.question != null) { const q = asInt(item.question); if (q === null) { errors.push(`Pagina ${n}: "question" moet een getal zijn.`); return; } question = q; }
    if (['round_intro', 'question', 'answer'].includes(type) && round === undefined) { errors.push(`Pagina ${n} (${type}): "round" ontbreekt. Zeg bij welke ronde de pagina hoort.`); return; }
    if (round !== undefined && !roundByNumber.has(round)) { errors.push(`Pagina ${n}: ronde ${round} bestaat niet. Je hebt ${rounds.length} ronde(s) (nummer ${rounds.map((r) => r.round_order).join(', ') || '—'}). Maak ze eerst aan bij Rondes.`); return; }
    if (type === 'question' && question === undefined) warnings.push(`Pagina ${n}: vraagnummer ("question") ontbreekt.`);
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined;
    pages.push({ asset: ref.id, page: n, type, title, round, question, note: typeof item.note === 'string' ? item.note : typeof item.text === 'string' ? item.text : undefined });
  });
  const qSeen = new Map<string, number>();
  for (const p of pages) if (p.type === 'question' && p.round !== undefined && p.question !== undefined) {
    const k = `${p.round}:${p.question}`; if (qSeen.has(k)) warnings.push(`Ronde ${p.round}: vraag ${p.question} staat op pagina ${qSeen.get(k)} én ${p.page}.`); else qSeen.set(k, p.page);
  }
  // "after_page": move a break to just behind the entry of that page.
  for (const b of pages.filter((x) => x.type === 'break' && x.afterPage !== undefined)) {
    pages.splice(pages.indexOf(b), 1);
    let at = -1; pages.forEach((x, i) => { if (x.type !== 'break' && x.page === b.afterPage) at = i; });
    if (at < 0) { errors.push(`Pauze "${b.title ?? 'Pauze'}": after_page ${b.afterPage} komt niet voor in de lijst met pagina’s.`); pages.push(b); } else pages.splice(at + 1, 0, b);
  }
  if (errors.length) return empty();

  // Walk in the order of the file (= the order of the quiz). Neighbouring pages that belong together become one block.
  // A page with its own title starts a new block when the title differs from the block before it, so every part can be named separately.
  const segments: Segment[] = []; const pageTypes = new Map<string, PageType>(); const notes: NoteEntry[] = [];
  const tbQuestions: P[] = []; const tbAnswers: P[] = [];
  const explicit = new Map<Segment, string | undefined>();
  const roundTitle = new Map<number, string>(); // own name of a round (from its round_intro), reused when a break splits the round
  let lastKey = ''; let last: Segment | undefined;
  for (const p of pages) {
    if (p.type === 'break' || p.type === 'black' || p.type === 'standings' || p.type === 'zuipbeker' || p.type === 'submission') {
      const note = p.note?.trim() ? { note: p.note } : {};
      if (p.type === 'break') segments.push({ id: newStepId(), type: 'break', title: p.title || 'Pauze', assetId: '', startPage: 0, endPage: 0, ...(p.message || p.title ? { message: p.message ?? p.title!.toUpperCase() } : {}), ...note });
      else if (p.type === 'black') segments.push({ id: newStepId(), type: 'black', title: p.title || 'Zwart scherm', assetId: '', startPage: 0, endPage: 0, ...note });
      else if (p.type === 'submission') segments.push({ id: newStepId(), type: 'submission', title: p.title || 'Indienmoment', assetId: '', startPage: 0, endPage: 0, message: p.message ?? settings.submissionText, ...note });
      else if (p.type === 'standings') segments.push({ id: newStepId(), type: 'standings', title: p.title || 'Tussenstand', assetId: '', startPage: 0, endPage: 0, standingsMode: p.mode ?? 'full', ...note });
      else segments.push({ id: newStepId(), type: 'zuipbeker', title: p.title || 'Zuipbeker', assetId: '', startPage: 0, endPage: 0, ...note });
      last = undefined; lastKey = ''; // nothing merges across a screen of its own
      continue;
    }
    pageTypes.set(`${p.asset}|${p.page}`, p.type);
    if (p.note !== undefined) notes.push({ assetId: p.asset, page: p.page, text: p.note });
    if (SPECIAL_TYPES.includes(p.type)) { (p.type === 'tiebreak_question' ? tbQuestions : tbAnswers).push(p); continue; }
    const isRound = p.type === 'round_intro' || p.type === 'question' || (p.type === 'image' && p.round !== undefined);
    const type: Segment['type'] = isRound ? 'round' : p.type === 'answer' ? 'answers' : p.type === 'sponsor' ? 'sponsor' : 'slides';
    const key = isRound ? `round:${p.round}` : p.type === 'answer' ? `answers:${p.round}` : `${type}:${p.type === 'image' ? 'slides' : p.type}`;
    const round = p.round !== undefined ? roundByNumber.get(p.round) : undefined;
    if (isRound && p.round !== undefined && p.type === 'round_intro' && p.title) roundTitle.set(p.round, p.title);
    const titleAllows = isRound || p.title === undefined || p.title === explicit.get(last as Segment);
    if (last && key === lastKey && last.assetId === p.asset && p.page === last.endPage + 1 && titleAllows) {
      last.endPage = p.page;
      if (isRound && p.title && p.type === 'round_intro' && !explicit.get(last)) { last.title = p.title; explicit.set(last, p.title); }
      continue;
    }
    const roundName = p.round !== undefined ? roundTitle.get(p.round) ?? round?.name ?? 'Ronde' : undefined;
    const title = p.title || (type === 'round' ? roundName! : type === 'answers' ? `Antwoorden ${round?.name ?? ''}`.trim() : DEFAULT_TITLE[p.type] ?? 'Dia’s');
    last = { id: newStepId(), type, title, assetId: p.asset, startPage: p.page, endPage: p.page, ...(round ? { roundId: round.id } : {}), ...(!isRound && type !== 'answers' ? { pageType: p.type === 'cover' ? 'intro' : p.type } : {}), submission: false, standings: false };
    explicit.set(last, p.title);
    lastKey = key; segments.push(last);
  }
  // Exactly one hand-in per ordinary round, after the last block of that round (so a break in the middle of a round does not change anything).
  const lastOfRound = new Map<string, Segment>();
  for (const sg of segments) if (sg.type === 'round' && sg.roundId) lastOfRound.set(sg.roundId, sg);
  for (const [rid, sg] of lastOfRound) {
    const r = rounds.find((x) => x.id === rid);
    if (r?.description?.startsWith('schifting:')) continue; // a separate tiebreak round is answered together with the quiz, no hand-in of its own
    sg.submission = settings.submission;
    sg.standings = Boolean(r && settings.standingsAfterRounds.includes(r.round_order));
    if (sg.standings) sg.standingsMode = settings.standingsMode;
  }
  // The tiebreak never belongs to a round. Question and answer travel together to the ceremony (pairs in file order).
  const asset = (x?: P) => x?.asset;
  const pairs = Math.max(tbQuestions.length, tbAnswers.length);
  for (let i = 0; i < pairs; i++) {
    const q = tbQuestions[i]; const a = tbAnswers[i];
    segments.push({ id: newStepId(), type: 'tiebreakAnswer', title: 'Schiftingsvraag', assetId: (asset(a) ?? asset(q))!, startPage: a?.page ?? 0, endPage: a?.page ?? 0, ...(q ? { tiebreakQuestionPage: q.page } : {}), pageTitles: { ...(q?.title ? { question: q.title } : {}), ...(a?.title ? { answer: a.title } : {}) } });
  }
  if (tbAnswers.length && !tbQuestions.length) warnings.push('Er is een "tiebreak_answer" maar geen "tiebreak_question": bij de prijsuitreiking verschijnt dan alleen het antwoord.');
  if (tbQuestions.length && !tbAnswers.length) warnings.push('Er is een "tiebreak_question" maar geen "tiebreak_answer": bij de prijsuitreiking verschijnt enkel de vraag.');
  if (tbQuestions.length > 1 || tbAnswers.length > 1) warnings.push('Meer dan één schiftingsvraag/-antwoord: ze worden in volgorde van het bestand aan elkaar gekoppeld.');
  for (const a of pdfs) {
    const total = a.pages; if (!total || !pages.some((p) => p.asset === a.id)) continue;
    const missing: number[] = []; for (let x = 1; x <= total; x++) if (!seen.has(`${a.id}|${x}`)) missing.push(x);
    if (missing.length) warnings.push(`${a.name}: ${missing.length} pagina’s staan niet in de indeling en worden niet getoond (${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', …' : ''}).`);
  }
  return { errors: [], warnings: cap(warnings), segments, settings, notes, pageTypes };
}

/** Describe the current plan as a pages file, ready to edit and import again (titles and break pages included). */
export function exportPages(timeline: TimelineStep[], pdfs: PdfRef[], rounds: Round[], pageCount: PageCountLookup): string {
  const roundNo = (id?: string) => rounds.find((r) => r.id === id)?.round_order;
  const files = new Set(timeline.filter((s) => s.assetId).map((s) => s.assetId));
  const single = files.size <= 1;
  const name = (id?: string) => pdfs.find((a) => a.id === id)?.name ?? '';
  const rows: Record<string, unknown>[] = [];
  const counters = new Map<number, number>();
  const introSeen = new Set<string>();
  const defaultTitle = (type: string) => DEFAULT_TITLE[type as PageType];
  const lastContentIndex = timeline.reduce((acc, x, i) => (x.kind !== 'sponsors' ? i : acc), -1);
  for (const [sIndex, s] of timeline.entries()) {
    const stepNote = s.notes?.step ? { note: s.notes.step } : {};
    if (s.kind === 'pause') { rows.push({ type: 'break', title: s.title, ...(s.message ? { message: s.message } : {}), ...stepNote }); continue; }
    if (s.kind === 'black') { rows.push({ type: 'black', title: s.title, ...stepNote }); continue; }
    if (s.kind === 'submission' && !s.roundId) { rows.push({ type: 'submission', title: s.title, ...(s.message ? { message: s.message } : {}), ...stepNote }); continue; }
    if (s.kind === 'standings' && s.zuipbeker) { rows.push({ type: 'zuipbeker', title: s.title, ...stepNote }); continue; }
    if (s.kind === 'standings' && !s.roundId) {
      if (sIndex === lastContentIndex) continue; // the ending is represented by settings.ending
      rows.push({ type: 'standings', title: s.title, mode: s.standingsMode ?? 'full', ...stepNote });
      continue;
    }
    const r = stepPageRange(s, pageCount); if (!r || !s.assetId || s.kind === 'sponsors') continue;
    for (let p = r.start; p <= r.end; p++) {
      const base: Record<string, unknown> = { ...(single ? {} : { file: name(s.assetId) }), page: p };
      const rn = roundNo(s.roundId);
      const t = s.title && s.title !== defaultTitle(s.pageType ?? '') ? { title: s.title } : {};
      if (s.tiebreakReveal === 'answer') rows.push({ ...base, type: 'tiebreak_answer', ...t });
      else if (s.tiebreakReveal === 'question') rows.push({ ...base, type: 'tiebreak_question', ...t });
      else if (s.segment === 'answers' && rn) rows.push({ ...base, type: 'answer', round: rn });
      else if (s.segment === 'break') rows.push({ ...base, type: 'slides', title: s.title }); // old plan where a break still used a PDF page: keep the page
      else if (s.segment === 'sponsor') rows.push({ ...base, type: 'sponsor', ...t });
      else if (rn && (s.segment === 'round' || s.roundId)) {
        const rk = `${s.roundId}`; if (!introSeen.has(rk)) { introSeen.add(rk); rows.push({ ...base, type: 'round_intro', round: rn, title: s.title }); }
        else { const q = (counters.get(rn) ?? 0) + 1; counters.set(rn, q); rows.push({ ...base, type: 'question', round: rn, question: q }); }
      } else rows.push({ ...base, type: s.pageType ?? (rows.length === 0 ? 'intro' : 'slides'), title: s.title });
    }
  }
  const sub = timeline.find((s) => s.kind === 'submission');
  const lastContent = timeline[lastContentIndex];
  const ending: EndingKind = timeline.some((s) => s.kind === 'ceremony') ? 'ceremony' : lastContent?.kind === 'standings' && !lastContent.roundId && !lastContent.zuipbeker ? 'standings' : 'none';
  return JSON.stringify({ ...(single && files.size ? { file: name([...files][0]) } : {}), settings: { submission: Boolean(sub), submissionText: sub?.message ?? 'NU INDIENEN AUB', standingsAfterRounds: [...new Set(timeline.filter((s) => s.kind === 'standings' && s.roundId).map((s) => roundNo(s.roundId)).filter(Boolean))], standingsMode: 'order', ending }, pages: rows }, null, 2);
}

export const PAGES_EXAMPLE = JSON.stringify({
  file: 'hoofdquiz.pdf',
  settings: { submission: true, submissionText: 'NU INDIENEN AUB', standingsAfterRounds: [1], standingsMode: 'order', ending: 'ceremony' },
  pages: [
    { page: 1, type: 'intro', title: 'KLJ Quiz Ouwegem' },
    { page: 2, type: 'slides', title: 'Welkom en spelregels' },
    { page: 3, type: 'slides', title: 'Uitleg van de quiz' },
    { page: 4, type: 'round_intro', round: 1, title: 'Ronde 1: Actualiteit' },
    { page: 5, type: 'question', round: 1, question: 1 },
    { page: 6, type: 'question', round: 1, question: 2 },
    { type: 'break', title: 'Pauze', message: 'PAUZE', note: 'Tijd voor een drankje!' },
    { page: 8, type: 'question', round: 1, question: 3 },
    { page: 9, type: 'answer', round: 1 },
    { page: 10, type: 'tiebreak_question', title: 'Schiftingsvraag' },
    { page: 11, type: 'tiebreak_answer', title: 'Het antwoord op de schiftingsvraag' },
    { type: 'zuipbeker', title: 'Zuipbeker (top 3)' },
  ],
}, null, 2);
