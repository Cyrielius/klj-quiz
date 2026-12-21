/**
 * JSON import / export for speaker notes and for the page layout of a PDF.
 * Pure functions (no React, no network) so they can be tested in Node.
 *
 *  - Notes file:  { "file": "quiz.pdf", "slides": [ { "slide": 1, "text": "Welkom!" }, … ] }
 *  - Pages file:  { "file": "quiz.pdf", "settings": { … }, "pages": [ { "page": 1, "type": "dia", "title": "…" }, … ] }
 *
 * Slide number = PDF page number. Every function returns errors (block the import) and warnings (just information).
 */
import type { Round, TimelineStep } from '../types';
import { clampPage, newStepId, stepPageRange } from './timeline';
import type { EndingKind, PageCountLookup, Segment } from './timeline';
import { PRIZE_ANIMATIONS, TIEBREAK_PLACE } from './ceremony';
import type { CeremonyOrder, Prize, PrizeAnimation } from './ceremony';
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

/** The simple JSON model: dia / vraag / antwoord, plus the screens without a PDF page. */
export const PAGE_TYPES = ['dia', 'vraag', 'antwoord', 'pauze', 'zwart', 'tussenstand', 'indienmoment', 'prijsuitreiking', 'schiftingsvraag', 'zuipbeker'] as const;
export type PageType = typeof PAGE_TYPES[number];
export const PAGE_TYPE_HELP: Record<PageType, string> = {
  dia: 'gewone dia (welkom, uitleg, spelregels, …), met optioneel "round"',
  vraag: 'vraag van een ronde, met optioneel "round"',
  antwoord: 'antwoordpagina van een ronde, met optioneel "round"',
  pauze: 'pauze: met "page" wordt het de pauze-dia uit je PDF/PowerPoint (elke pauze heeft zo haar eigen dia). Zonder "page" wordt het een pauzescherm van de website; zet het dan met "after_page" na een pagina',
  zwart: 'zwart scherm: GEEN paginanummer nodig',
  tussenstand: 'tussenstand: GEEN paginanummer nodig. Zet "mode" op order, top3, hidden of full',
  indienmoment: 'indienmoment: met "page" wordt het de indienmoment-dia uit je PDF/PowerPoint (elk indienmoment heeft zo haar eigen dia). Zonder "page" wordt het een website-scherm; zet de tekst dan in "message"',
  prijsuitreiking: 'prijsuitreiking van de rondes (plaatsen 1, 2, 3, …): GEEN paginanummer nodig. Optioneel "prijzen" en "start"/"volgorde"',
  schiftingsvraag: 'prijsuitreiking schiftingsvraag: één scherm met wie het dichtst gokte + het juiste antwoord. Optioneel "prijs" en "animatie"',
  zuipbeker: 'prijsuitreiking zuipbeker (top 3): GEEN paginanummer nodig',
};
/** Older JSON files used other names; they still import as the same three row types / screens. */
const PAGE_ALIASES: Record<string, PageType> = {
  dia: 'dia', slide: 'dia', slides: 'dia', intro: 'dia', cover: 'dia', round_intro: 'dia', image: 'dia', interlude: 'dia', outro: 'dia', sponsor: 'dia',
  vraag: 'vraag', question: 'vraag', tiebreak_question: 'vraag',
  antwoord: 'antwoord', answer: 'antwoord', tiebreak_answer: 'antwoord',
  pauze: 'pauze', break: 'pauze',
  zwart: 'zwart', black: 'zwart', zwart_scherm: 'zwart',
  tussenstand: 'tussenstand', standings: 'tussenstand',
  indienmoment: 'indienmoment', submission: 'indienmoment', indienen: 'indienmoment',
  prijsuitreiking: 'prijsuitreiking', ceremony: 'prijsuitreiking', prijsuitreiking_rondes: 'prijsuitreiking', ceremony_rondes: 'prijsuitreiking',
  schiftingsvraag: 'schiftingsvraag', schifting: 'schiftingsvraag', tiebreak_ceremony: 'schiftingsvraag', prijsuitreiking_schiftingsvraag: 'schiftingsvraag', schiftingsvraag_ceremony: 'schiftingsvraag',
  zuipbeker: 'zuipbeker', prijsuitreiking_zuipbeker: 'zuipbeker', zuipbeker_ceremony: 'zuipbeker',
};
const normPageType = (raw: unknown): PageType | null => {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return PAGE_ALIASES[key] ?? null;
};
export interface PagesSettings { submission: boolean; submissionText: string; standingsAfterRounds: number[]; standingsMode: StandingsMode; ending: EndingKind }
export interface ParsedRoundSpec { round_order: number; name: string; description: string; max_points: number }
export interface PagesParse extends Issues { segments: Segment[]; settings: PagesSettings; notes: NoteEntry[]; pageTypes: Map<string, PageType>; rounds: ParsedRoundSpec[] }

/** Replace temporary/missing roundId on segments using roundOrder once rounds exist in the DB. */
export function bindRoundIds(segments: Segment[], rounds: Round[]): Segment[] {
  const byOrder = new Map(rounds.map((r) => [r.round_order, r.id]));
  return segments.map((s) => (s.roundId && byOrder.has(Number(s.roundId.replace(/^__order_/, '')))
    ? { ...s, roundId: byOrder.get(Number(s.roundId.replace(/^__order_/, ''))) }
    : s));
}

const STANDINGS_IDS: StandingsMode[] = ['order', 'top3', 'hidden', 'full'];
const PDF_PAGE_TYPES = new Set<PageType>(['dia', 'vraag', 'antwoord']);
const NO_PAGE_PAGE_TYPES = new Set<PageType>(['pauze', 'zwart', 'tussenstand', 'indienmoment', 'prijsuitreiking', 'schiftingsvraag', 'zuipbeker']);
const ANIMATION_IDS = new Set<string>(PRIZE_ANIMATIONS.map((a) => a.id));

function parsePrizeList(raw: unknown, label: string, errors: string[]): Prize[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) { errors.push(`${label}: "prijzen" moet een lijst zijn.`); return undefined; }
  const out: Prize[] = [];
  raw.forEach((v, i) => {
    if (!isObj(v)) { errors.push(`${label}: prijs ${i + 1} moet een object zijn.`); return; }
    const place = asInt(v.place ?? v.plaats);
    if (place === null) { errors.push(`${label}: prijs ${i + 1} heeft een geldig "place" nodig.`); return; }
    const text = typeof v.prize === 'string' ? v.prize : typeof v.prijs === 'string' ? v.prijs : null;
    if (text === null) { errors.push(`${label}: prijs ${i + 1} heeft "prijs" nodig.`); return; }
    const rawAnim = v.animation ?? v.animatie;
    if (rawAnim != null && (typeof rawAnim !== 'string' || !ANIMATION_IDS.has(rawAnim))) { errors.push(`${label}: onbekende animatie “${String(rawAnim)}” bij prijs ${i + 1}.`); return; }
    out.push({ place, prize: text.slice(0, 200), animation: (rawAnim as PrizeAnimation | undefined) ?? 'pop' });
  });
  return out;
}

export function parsePagesJson(value: unknown, pdfs: PdfRef[], defaultId: string | undefined, rounds: Round[]): PagesParse {
  const errors: string[] = []; const warnings: string[] = [];
  const settings: PagesSettings = { submission: true, submissionText: 'NU INDIENEN AUB', standingsAfterRounds: [], standingsMode: 'order', ending: 'ceremony' };
  const parsedRounds: ParsedRoundSpec[] = [];
  const empty = (): PagesParse => ({ errors: cap(errors), warnings: cap(warnings), segments: [], settings, notes: [], pageTypes: new Map(), rounds: [] });
  const list = Array.isArray(value) ? value : isObj(value) ? value.pages : undefined;
  if (!Array.isArray(list)) { errors.push('Verwacht {"pages": [ {"page": 1, "type": "dia"} ]}. Het veld "pages" ontbreekt of is geen lijst.'); return empty(); }

  const rawRounds = isObj(value) ? (value.rounds ?? value.rondes) : undefined;
  if (rawRounds !== undefined) {
    if (!Array.isArray(rawRounds)) { errors.push('"rounds" moet een lijst zijn.'); return empty(); }
    const seenOrder = new Set<number>();
    rawRounds.forEach((item, idx) => {
      const label = `Ronde ${idx + 1}`;
      if (!isObj(item)) { errors.push(`${label}: moet een object zijn met minstens "name".`); return; }
      const rawOrder = item.round ?? item.nummer ?? item.order ?? item.round_order;
      const order = rawOrder == null ? idx + 1 : asInt(rawOrder);
      if (order === null || order < 1) { errors.push(`${label}: "round" moet een heel getal van 1 of hoger zijn.`); return; }
      if (seenOrder.has(order)) { errors.push(`${label}: rondenummer ${order} komt dubbel voor.`); return; }
      seenOrder.add(order);
      const rawName = item.name ?? item.naam ?? item.title;
      if (typeof rawName !== 'string' || !rawName.trim()) { errors.push(`${label}: "name" moet een niet-lege tekst zijn.`); return; }
      const rawDesc = item.description ?? item.beschrijving;
      if (rawDesc != null && typeof rawDesc !== 'string') { errors.push(`${label}: "description" moet tekst zijn.`); return; }
      const rawMax = item.max_points ?? item.maxPoints ?? item.punten;
      let maxPoints = 10;
      if (rawMax != null) {
        const n = typeof rawMax === 'number' ? rawMax : Number(String(rawMax).replace(',', '.'));
        if (!Number.isFinite(n) || n < 0 || n > 999999.99) { errors.push(`${label}: "max_points" moet een getal tussen 0 en 999999,99 zijn.`); return; }
        maxPoints = Math.round(n * 100) / 100;
      }
      const isTb = item.tiebreak === true || item.schifting === true;
      const rawAns = item.answer ?? item.antwoord;
      let description = typeof rawDesc === 'string' ? rawDesc.trim() : '';
      if (isTb || rawAns != null) {
        const ansStr = rawAns != null ? String(rawAns).trim().replace(',', '.') : '';
        if (rawAns != null && (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(ansStr) || Number(ansStr) > 999999.99)) {
          errors.push(`${label}: "answer" van de schiftingsvraag moet een geldig getal zijn (0 tot 999999,99).`); return;
        }
        description = `schifting:${ansStr}`;
        maxPoints = 999999.99;
      }
      parsedRounds.push({ round_order: order, name: rawName.trim(), description, max_points: maxPoints });
    });
    if (errors.length) return empty();
  }

  if (isObj(value) && isObj(value.settings)) {
    const st = value.settings;
    if (typeof st.submission === 'boolean') settings.submission = st.submission;
    if (typeof st.submissionText === 'string' && st.submissionText.trim()) settings.submissionText = st.submissionText.trim();
    if (Array.isArray(st.standingsAfterRounds)) settings.standingsAfterRounds = st.standingsAfterRounds.map(asInt).filter((n): n is number => n !== null);
    if (typeof st.standingsMode === 'string') { if (STANDINGS_IDS.includes(st.standingsMode as StandingsMode)) settings.standingsMode = st.standingsMode as StandingsMode; else errors.push(`settings.standingsMode “${st.standingsMode}” is onbekend. Kies uit: ${STANDINGS_IDS.join(', ')}.`); }
    if (typeof st.ending === 'string') { if (['ceremony', 'standings', 'none'].includes(st.ending)) settings.ending = st.ending as EndingKind; else errors.push('settings.ending moet "ceremony", "standings" of "none" zijn.'); }
  }
  const topFile = isObj(value) ? value.file : undefined;
  const roundByNumber = new Map<number, Round>(rounds.map((r) => [r.round_order, r]));
  for (const pr of parsedRounds) {
    if (!roundByNumber.has(pr.round_order)) {
      roundByNumber.set(pr.round_order, { id: `__order_${pr.round_order}`, event_id: '', name: pr.name, description: pr.description, max_points: pr.max_points, round_order: pr.round_order });
    }
  }
  const effectiveRounds = [...roundByNumber.values()];
  const seen = new Map<string, number>();
  type P = { asset: string; page: number; type: PageType; title?: string; round?: number; question?: number; note?: string; message?: string; afterPage?: number; mode?: StandingsMode; prizes?: Prize[]; ceremonyStart?: number; ceremonyOrder?: CeremonyOrder };
  const pages: P[] = [];
  list.forEach((item, idx) => {
    const label = `Item ${idx + 1}`;
    if (!isObj(item)) { errors.push(`${label}: dit moet een object zijn met "type" (en "page" voor een dia, vraag of antwoord).`); return; }
    const type = normPageType(item.type);
    if (!type) { errors.push(`${label}: type “${String(item.type)}” is onbekend. Kies uit: ${PAGE_TYPES.join(', ')}.`); return; }
    // A pause or hand-in moment may also be a real slide in the PDF/PowerPoint. Then it has its own page,
    // its own step and its own place in the plan — exactly like a question or answer row.
    const pdfBackedScreen = (type === 'pauze' || type === 'indienmoment') && item.page != null;
    if (NO_PAGE_PAGE_TYPES.has(type) && !pdfBackedScreen) {
      // These screens are not a PDF page: no number needed, nothing is used up, and they can never collide with a real page.
      for (const f of ['title', 'message', 'note', 'text', 'mode'] as const) if (item[f] != null && typeof item[f] !== 'string') { errors.push(`${label} (${type}): "${f}" moet tekst zijn.`); return; }
      let afterPage: number | undefined;
      if (type === 'pauze') {
        const after = item.after_page ?? item.afterPage;
        afterPage = after == null ? undefined : asInt(after) ?? undefined;
        if (after != null && (!afterPage || afterPage < 1)) { errors.push(`${label} (pauze): "after_page" moet een paginanummer zijn.`); return; }
        if (item.page != null) warnings.push(`${label} (pauze): "page" wordt bij een pauze genegeerd. De pauze staat op haar plaats in de lijst; gebruik "after_page" om ze na een bepaalde pagina te zetten.`);
      } else if (item.page != null) {
        warnings.push(`${label} (${type}): "page" wordt genegeerd; deze stap staat op haar plaats in de lijst.`);
      }
      let mode: StandingsMode | undefined;
      if (type === 'tussenstand') {
        const raw = item.mode ?? item.standingsMode;
        if (raw != null && typeof raw === 'string') {
          if (!STANDINGS_IDS.includes(raw as StandingsMode)) { errors.push(`${label} (tussenstand): mode “${raw}” is onbekend. Kies uit: ${STANDINGS_IDS.join(', ')}.`); return; }
          mode = raw as StandingsMode;
        }
      }
      let prizes: Prize[] | undefined; let ceremonyStart: number | undefined; let ceremonyOrder: CeremonyOrder | undefined;
      if (type === 'prijsuitreiking') {
        prizes = parsePrizeList(item.prijzen ?? item.prizes, `${label} (prijsuitreiking)`, errors);
        const startRaw = item.start ?? item.ceremonyStart;
        if (startRaw != null) { const start = asInt(startRaw); if (start === null) { errors.push(`${label} (prijsuitreiking): "start" moet een getal zijn.`); return; } ceremonyStart = start; }
        const orderRaw = item.volgorde ?? item.order;
        if (orderRaw != null) { if (orderRaw !== 'winnerFirst' && orderRaw !== 'classic') { errors.push(`${label} (prijsuitreiking): "volgorde" moet "winnerFirst" of "classic" zijn.`); return; } ceremonyOrder = orderRaw; }
      }
      if (type === 'schiftingsvraag') {
        prizes = parsePrizeList(item.prijzen ?? item.prizes, `${label} (schiftingsvraag)`, errors);
        if (prizes === undefined) {
          const prizeText = item.prijs ?? item.prize;
          if (prizeText != null && typeof prizeText !== 'string') { errors.push(`${label} (schiftingsvraag): "prijs" moet tekst zijn.`); return; }
          if (typeof prizeText === 'string' && prizeText.trim()) {
            const rawAnim = item.animatie ?? item.animation;
            if (rawAnim != null && (typeof rawAnim !== 'string' || !ANIMATION_IDS.has(rawAnim))) { errors.push(`${label} (schiftingsvraag): onbekende animatie “${String(rawAnim)}”.`); return; }
            prizes = [{ place: TIEBREAK_PLACE, prize: prizeText.trim().slice(0, 200), animation: (rawAnim as PrizeAnimation | undefined) ?? 'pop' }];
          }
        }
      }
      const t = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined;
      pages.push({
        asset: '', page: 0, type, title: t,
        message: typeof item.message === 'string' && item.message.trim() ? item.message.trim() : undefined,
        note: typeof item.note === 'string' ? item.note : typeof item.text === 'string' ? item.text : undefined,
        afterPage, mode, prizes, ceremonyStart, ceremonyOrder,
      });
      return;
    }
    if (!PDF_PAGE_TYPES.has(type) && !pdfBackedScreen) { errors.push(`${label}: type “${String(item.type)}” is onbekend.`); return; }
    const n = asInt(item.page);
    if (n === null || n < 1) { errors.push(`${label}: "page" moet een heel getal van 1 of hoger zijn.`); return; }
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
    if (round !== undefined && !roundByNumber.has(round)) { errors.push(`Pagina ${n}: ronde ${round} bestaat niet. Je hebt ${effectiveRounds.length} ronde(s) (nummer ${effectiveRounds.map((r) => r.round_order).join(', ') || '—'}). Voeg ze toe in "rounds" of bij Rondes.`); return; }
    if (item.note != null && typeof item.note !== 'string') { errors.push(`Pagina ${n}: "note" moet tekst zijn.`); return; }
    if ((type === 'pauze' || type === 'indienmoment') && (item.after_page != null || item.afterPage != null)) {
      warnings.push(`${label} (${type}): "after_page" wordt genegeerd; deze dia staat op haar eigen pagina en op haar plaats in de lijst.`);
    }
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined;
    pages.push({ asset: ref.id, page: n, type, title, round, question, note: typeof item.note === 'string' ? item.note : typeof item.text === 'string' ? item.text : undefined });
  });
  if (errors.length) return empty();

  // "after_page": move a break to just behind the entry of that page.
  for (const b of pages.filter((x) => x.type === 'pauze' && x.afterPage !== undefined)) {
    pages.splice(pages.indexOf(b), 1);
    let at = -1; pages.forEach((x, i) => { if (x.type !== 'pauze' && x.page === b.afterPage) at = i; });
    if (at < 0) { errors.push(`Pauze "${b.title ?? 'Pauze'}": after_page ${b.afterPage} komt niet voor in de lijst met pagina’s.`); pages.push(b); } else pages.splice(at + 1, 0, b);
  }
  if (errors.length) return empty();

  // Walk in the order of the file (= the order of the quiz). Neighbouring pages of the same type become one row;
  // a different title (or a different round/file) starts a new row.
  const segments: Segment[] = []; const pageTypes = new Map<string, PageType>(); const notes: NoteEntry[] = [];
  const explicit = new Map<Segment, string | undefined>();
  let lastKey = ''; let last: Segment | undefined;
  const defaultTitle = (type: PageType, round?: Round) => (
    type === 'vraag' ? round?.name ?? 'Vraag'
      : type === 'antwoord' ? (round ? `Antwoorden ${round.name}` : 'Antwoord')
        : type === 'pauze' ? 'Pauze'
          : type === 'indienmoment' ? 'Indienmoment'
            : 'Dia’s'
  );
  for (const p of pages) {
    // A pauze/indienmoment with a real page number is a slide of the PDF, not a website screen.
    const ownPdfSlide = (p.type === 'pauze' || p.type === 'indienmoment') && p.page >= 1;
    if (NO_PAGE_PAGE_TYPES.has(p.type) && !ownPdfSlide) {
      const note = p.note?.trim() ? { note: p.note } : {};
      if (p.type === 'pauze') segments.push({ id: newStepId(), type: 'break', title: p.title || 'Pauze', assetId: '', startPage: 0, endPage: 0, ...(p.message || p.title ? { message: p.message ?? p.title!.toUpperCase() } : {}), ...note });
      else if (p.type === 'zwart') segments.push({ id: newStepId(), type: 'black', title: p.title || 'Zwart scherm', assetId: '', startPage: 0, endPage: 0, ...note });
      else if (p.type === 'indienmoment') segments.push({ id: newStepId(), type: 'submission', title: p.title || 'Indienmoment', assetId: '', startPage: 0, endPage: 0, message: p.message ?? settings.submissionText, ...note });
      else if (p.type === 'tussenstand') segments.push({ id: newStepId(), type: 'standings', title: p.title || 'Tussenstand', assetId: '', startPage: 0, endPage: 0, standingsMode: p.mode ?? 'full', ...note });
      else if (p.type === 'zuipbeker') segments.push({ id: newStepId(), type: 'zuipbeker', title: p.title || 'Prijsuitreiking zuipbeker', assetId: '', startPage: 0, endPage: 0, ...note });
      else if (p.type === 'prijsuitreiking') segments.push({ id: newStepId(), type: 'ceremony', title: p.title || 'Prijsuitreiking rondes', assetId: '', startPage: 0, endPage: 0, ...(p.prizes ? { prizes: p.prizes } : {}), ...(p.ceremonyStart !== undefined ? { ceremonyStart: p.ceremonyStart } : {}), ...(p.ceremonyOrder ? { ceremonyOrder: p.ceremonyOrder } : {}), ...note });
      else segments.push({ id: newStepId(), type: 'tiebreakCeremony', title: p.title || 'Prijsuitreiking schiftingsvraag', assetId: '', startPage: 0, endPage: 0, ...(p.prizes ? { prizes: p.prizes } : {}), ...note });
      last = undefined; lastKey = ''; // nothing merges across a screen of its own
      continue;
    }
    pageTypes.set(`${p.asset}|${p.page}`, p.type);
    if (p.note !== undefined) notes.push({ assetId: p.asset, page: p.page, text: p.note });
    const type: Segment['type'] = p.type === 'vraag' ? 'question' : p.type === 'antwoord' ? 'answer' : p.type === 'pauze' ? 'pdfPause' : p.type === 'indienmoment' ? 'pdfSubmission' : 'slide';
    // A pause slide and a hand-in slide are always their own row: two pauses must never become one block of pages.
    const ownSlide = type === 'pdfPause' || type === 'pdfSubmission';
    const key = `${type}:${p.round ?? ''}${ownSlide ? `#${segments.length}` : ''}`;
    const round = p.round !== undefined ? roundByNumber.get(p.round) : undefined;
    const titleAllows = p.title === undefined || p.title === explicit.get(last as Segment);
    if (last && key === lastKey && last.assetId === p.asset && p.page === last.endPage + 1 && titleAllows) {
      last.endPage = p.page;
      continue;
    }
    last = {
      id: newStepId(), type, title: p.title || defaultTitle(p.type, round), assetId: p.asset,
      startPage: p.page, endPage: p.page, ...(round ? { roundId: round.id } : {}), submission: false, standings: false,
    };
    explicit.set(last, p.title);
    lastKey = key; segments.push(last);
  }
  // Exactly one hand-in per ordinary round, after the last question block of that round (a break in the middle of a round changes nothing).
  const lastOfRound = new Map<string, Segment>();
  for (const sg of segments) if (sg.type === 'question' && sg.roundId) lastOfRound.set(sg.roundId, sg);
  for (const [rid, sg] of lastOfRound) {
    const r = effectiveRounds.find((x) => x.id === rid);
    if (r?.description?.startsWith('schifting:')) continue; // the schiftingsvraag never counts as a round
    sg.submission = settings.submission;
    sg.standings = Boolean(r && settings.standingsAfterRounds.includes(r.round_order));
    if (sg.standings) sg.standingsMode = settings.standingsMode;
  }
  // Ending chosen in settings, unless the file already lists that screen as a row.
  if (settings.ending === 'ceremony' && !segments.some((s) => s.type === 'ceremony')) {
    segments.push({ id: newStepId(), type: 'ceremony', title: 'Prijsuitreiking rondes', assetId: '', startPage: 0, endPage: 0 });
  }
  if (settings.ending === 'standings' && segments[segments.length - 1]?.type !== 'standings') {
    segments.push({ id: newStepId(), type: 'standings', title: 'Eindstand', assetId: '', startPage: 0, endPage: 0, standingsMode: 'full' });
  }
  for (const a of pdfs) {
    const total = a.pages; if (!total || !pages.some((p) => p.asset === a.id)) continue;
    const missing: number[] = []; for (let x = 1; x <= total; x++) if (!seen.has(`${a.id}|${x}`)) missing.push(x);
    if (missing.length) warnings.push(`${a.name}: ${missing.length} pagina’s staan niet in de indeling en worden niet getoond (${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ', …' : ''}).`);
  }
  return { errors: [], warnings: cap(warnings), segments, settings, notes, pageTypes, rounds: parsedRounds };
}

/** Describe the current plan as a pages file, ready to edit and import again (titles and break pages included). */
export function exportPages(timeline: TimelineStep[], pdfs: PdfRef[], rounds: Round[], pageCount: PageCountLookup): string {
  const roundNo = (id?: string) => rounds.find((r) => r.id === id)?.round_order;
  const files = new Set(timeline.filter((s) => s.assetId).map((s) => s.assetId));
  const single = files.size <= 1;
  const name = (id?: string) => pdfs.find((a) => a.id === id)?.name ?? '';
  const rows: Record<string, unknown>[] = [];
  const pdfKindOf = (s: TimelineStep): 'vraag' | 'antwoord' | 'dia' | 'pauze' | 'indienmoment' => {
    if (s.kind === 'pdf') return s.pdfKind === 'question' ? 'vraag' : s.pdfKind === 'answer' ? 'antwoord' : s.pdfKind === 'pause' ? 'pauze' : s.pdfKind === 'submission' ? 'indienmoment' : 'dia';
    if (s.kind === 'music' && s.segment === 'question') return 'vraag';
    return 'dia';
  };
  for (const s of timeline) {
    const stepNote = s.notes?.step ? { note: s.notes.step } : {};
    if (s.kind === 'sponsors') continue;
    if (s.kind === 'pause') { rows.push({ type: 'pauze', title: s.title, ...(s.message ? { message: s.message } : {}), ...stepNote }); continue; }
    if (s.kind === 'black') { rows.push({ type: 'zwart', title: s.title, ...stepNote }); continue; }
    if (s.kind === 'submission' && !s.roundId) { rows.push({ type: 'indienmoment', title: s.title, ...(s.message ? { message: s.message } : {}), ...stepNote }); continue; }
    if (s.kind === 'standings' && s.zuipbeker) { rows.push({ type: 'zuipbeker', title: s.title, ...stepNote }); continue; }
    if (s.kind === 'standings' && !s.roundId) { rows.push({ type: 'tussenstand', title: s.title, mode: s.standingsMode ?? 'full', ...stepNote }); continue; }
    if (s.kind === 'ceremony') {
      const prizes = (s.ceremonyPrizes ?? []).filter((p) => p.place >= 0);
      rows.push({
        type: 'prijsuitreiking', title: s.title,
        ...(s.ceremonyStart ? { start: s.ceremonyStart } : {}),
        ...(s.ceremonyOrder === 'classic' ? { volgorde: 'classic' } : {}),
        ...(prizes.length ? { prijzen: prizes } : {}),
        ...stepNote,
      });
      continue;
    }
    if (s.kind === 'tiebreakCeremony') {
      const tb = (s.ceremonyPrizes ?? []).find((p) => p.place === TIEBREAK_PLACE);
      rows.push({ type: 'schiftingsvraag', title: s.title, ...(tb ? { prijs: tb.prize, animatie: tb.animation } : {}), ...stepNote });
      continue;
    }
    const r = stepPageRange(s, pageCount); if (!r || !s.assetId) continue;
    const rn = roundNo(s.roundId);
    const type = pdfKindOf(s);
    for (let p = r.start; p <= r.end; p++) {
      const base: Record<string, unknown> = { ...(single ? {} : { file: name(s.assetId) }), page: p };
      const row: Record<string, unknown> = { ...base, type };
      if (rn !== undefined) row.round = rn;
      if (p === r.start) row.title = s.title;
      rows.push(row);
    }
  }
  const sub = timeline.find((s) => s.kind === 'submission' && s.roundId);
  const lastContent = [...timeline].reverse().find((s) => s.kind !== 'sponsors');
  const ending: EndingKind = timeline.some((s) => s.kind === 'ceremony') ? 'ceremony'
    : lastContent?.kind === 'standings' && !lastContent.roundId && !lastContent.zuipbeker ? 'standings' : 'none';
  const standingsAfterRounds = [...new Set(timeline.filter((s) => s.kind === 'standings' && s.roundId && !s.zuipbeker).map((s) => roundNo(s.roundId)).filter((n): n is number => n !== undefined))];
  const standingsMode = timeline.find((s) => s.kind === 'standings' && s.roundId)?.standingsMode ?? 'order';
  const exportedRounds = [...rounds].sort((a, b) => a.round_order - b.round_order).map((r) => {
    const isTb = r.description?.startsWith('schifting:');
    const ans = isTb ? r.description.slice('schifting:'.length).trim() : '';
    return {
      round: r.round_order,
      name: r.name,
      ...(isTb ? { tiebreak: true, ...(ans ? { answer: Number(ans.replace(',', '.')) || ans } : {}) } : { max_points: r.max_points, ...(r.description ? { description: r.description } : {}) }),
    };
  });
  return JSON.stringify({
    ...(single && files.size ? { file: name([...files][0]) } : {}),
    ...(exportedRounds.length ? { rounds: exportedRounds } : {}),
    settings: { submission: Boolean(sub), submissionText: sub?.message ?? 'NU INDIENEN AUB', standingsAfterRounds, standingsMode, ending },
    pages: rows,
  }, null, 2);
}

export const PAGES_EXAMPLE = JSON.stringify({
  file: 'hoofdquiz.pdf',
  rounds: [
    { round: 1, name: 'Ronde 1: Actualiteit', max_points: 10, description: 'Vragen over het afgelopen jaar' },
    { round: 2, name: 'Ronde 2: Muziek & Film', max_points: 10, description: 'Vragen over muziek en films' },
    { round: 3, name: 'Schiftingsvraag', tiebreak: true, answer: 250 },
  ],
  settings: {
    submission: false,
    submissionText: 'NU INDIENEN AUB',
    standingsAfterRounds: [],
    standingsMode: 'top3',
    ending: 'none',
  },
  pages: [
    { page: 1, type: 'dia', title: 'KLJ Quiz Ouwegem', note: 'Welkom allemaal bij onze quiz! Even stil graag, we beginnen zo.' },
    { page: 2, type: 'dia', title: 'Spelregels', note: 'Leg kort de regels uit: één antwoordblad per ploeg en geen gsm’s.' },
    { page: 3, type: 'vraag', round: 1, question: 1, title: 'Ronde 1: Actualiteit', note: 'Lees elke vraag twee keer voor.' },
    { page: 4, type: 'vraag', round: 1, question: 2 },
    { page: 5, type: 'vraag', round: 1, question: 3 },
    { page: 6, type: 'indienmoment', title: 'Indienen ronde 1', note: 'Geef de ploegen 30 seconden om in te dienen.' },
    { page: 7, type: 'antwoord', round: 1, title: 'Antwoorden ronde 1', note: 'Lees telkens eerst het antwoord voor en reken daarna de punten.' },
    { type: 'tussenstand', title: 'Tussenstand na ronde 1', mode: 'top3', note: 'Toon kort de top 3.' },
    { page: 8, type: 'pauze', title: 'Pauze 1', note: 'Korte pauze: kondig aan dat we zo verdergaan met ronde 2.' },
    { page: 9, type: 'vraag', round: 2, question: 1, title: 'Ronde 2: Muziek & Film', note: 'Start ronde 2 met een korte intro.' },
    { page: 10, type: 'vraag', round: 2, question: 2 },
    { type: 'indienmoment', title: 'Indienen ronde 2', message: 'NU INDIENEN AUB', note: 'Laatste oproep om in te dienen.' },
    { page: 11, type: 'antwoord', round: 2, title: 'Antwoorden ronde 2' },
    { type: 'pauze', title: 'Korte pauze', message: 'EVEN PAUZE', note: 'Even iets drinken.' },
    { page: 12, type: 'vraag', title: 'Schiftingsvraag', note: 'Benadruk dat dit de beslissende schiftingsvraag is.' },
    { page: 13, type: 'antwoord', title: 'Antwoord op de schiftingsvraag', note: 'Onthul het juiste antwoord en de winnaar.' },
    { page: 14, type: 'dia', title: 'Bedankt voor jullie deelname', note: 'Bedank alle ploegen en nodig hen uit voor de prijsuitreiking.' },
    { type: 'zwart', title: 'Zwart scherm', note: 'Even zwart scherm voor de prijsuitreiking.' },
    {
      type: 'prijsuitreiking',
      title: 'Prijsuitreiking rondes',
      start: 3,
      volgorde: 'winnerFirst',
      prijzen: [
        { place: 1, prijs: 'De gouden wisselbeker', animatie: 'confetti' },
        { place: 2, prijs: 'Een gevulde bierkrat', animatie: 'spotlight' },
        { place: 3, prijs: 'Een zak chips', animatie: 'shine' },
        { place: 0, prijs: 'De houten lepel', animatie: 'pop' },
      ],
      note: 'Onthul de plaatsen één voor één.',
    },
    { type: 'schiftingsvraag', title: 'Prijsuitreiking schiftingsvraag', prijs: 'Extra consumptie', animatie: 'fireworks', note: 'Maak de winnaar van de schiftingsvraag bekend.' },
    { type: 'zuipbeker', title: 'Prijsuitreiking zuipbeker', note: 'Bekendmaking van de zuipbekerwinnaar.' },
  ],
}, null, 2);

/** Plain-language field guide with the complete example, made to hand to an AI assistant. */
export const QUIZ_JSON_AI_GUIDE = `# KLJ Quiz — draaiboek-JSON (uitleg voor AI)

Gebruik deze uitleg en het voorbeeld onderaan om een quiz om te zetten naar één JSON-bestand voor de KLJ Quiz-app.
Importeer het resultaat in de app via: Draaiboek → Importeren en exporteren (JSON) → PDF-indeling & draaiboek (JSON) → Controleren → Importeren en draaiboek opbouwen.

## Regels voor het omzetten
- Lever één geldig JSON-object op (UTF-8, geen commentaar, geen trailing comma's).
- "file" is de bestandsnaam van de PDF die al in de app geüpload is, bijvoorbeeld "hoofdquiz.pdf". Zet dezelfde naam bovenaan; gebruik per rij "file" als je meerdere PDF's door elkaar gebruikt.
- "page" is het echte paginanummer in die PDF (1 = eerste pagina). Elke PDF-pagina mag maar één keer voorkomen. Een pagina die je niet vermeldt, wordt niet getoond.
- "dia", "vraag" en "antwoord" zijn PDF-pagina's en hebben verplicht "page".
- "pauze" en "indienmoment" zijn website-schermen zonder "page"; geef je er toch een "page" bij, dan wordt het die PDF-dia (eigen pagina en eigen stap).
- "zwart", "tussenstand", "prijsuitreiking", "schiftingsvraag" en "zuipbeker" hebben nooit een "page".
- De volgorde in "pages" is de volgorde van het draaiboek. Houd de quizvolgorde aan.
- "note" is de spreektekst voor de quizmaster (mag leeg of weggelaten worden).
- Gebruik de Nederlandse types en veldnamen hieronder; laat onbekende velden weg.

## Top-level velden
- "file": standaard PDF-bestandsnaam (tekst).
- "rounds": optionele lijst met rondes.
- "settings": optionele instellingen.
- "pages": verplichte lijst met dia's en schermen in volgorde.

### rounds
Elke ronde is een object:
- "round": rondenummer vanaf 1 (standaard: positie in de lijst).
- "name": verplichte naam van de ronde.
- "description": optionele beschrijving.
- "max_points": optioneel maximum aantal punten (standaard 10).
- Voor de schiftingsvraag: "tiebreak": true en optioneel "answer": het juiste antwoord (getal). Pagina's van de schiftingsvraag zelf krijgen géén "round"; het zijn gewone "vraag"- en "antwoord"-rijen zonder ronde.
Bestaande rondes met hetzelfde nummer worden bijgewerkt; ontbrekende rondes worden aangemaakt.

### settings
- "submission": true of false (standaard true). Bij true krijgt elke gewone ronde automatisch één indienmoment na de laatste vragen; bij false niet.
- "submissionText": tekst voor automatische indienmomenten (standaard "NU INDIENEN AUB").
- "standingsAfterRounds": lijst van rondenummers waarna automatisch een tussenstand komt, bijvoorbeeld [1].
- "standingsMode": "order" (alleen volgorde, zonder punten), "top3" (alleen top 3, zonder punten), "hidden" (verborgen/geheim) of "full" (volledige stand met punten). Standaard "order".
- "ending": "ceremony" (voegt automatisch een prijsuitreiking rondes toe als die niet in pages staat), "standings" (voegt een eindstand toe) of "none" (voegt niets toe). Standaard "ceremony".

## Paginatypes in "pages"
- "dia": gewone PDF-dia. Velden: "page" (verplicht), "title", "round" (optioneel), "note".
- "vraag": PDF-vraagdia. Velden: "page" (verplicht), "round" (optioneel), "question" (optioneel volgnummer), "title", "note". Opeenvolgende pagina's met dezelfde round en hetzelfde type vormen samen één rij; een afwijkende titel start een nieuwe rij.
- "antwoord": PDF-antwoorddia. Velden: "page" (verplicht), "round" (optioneel), "title", "note". Zelfde groepering als bij "vraag".
- "pauze": pauzescherm. Zonder "page": website-scherm met "title" en optioneel "message" (tekst op de beamer) en "after_page" (zet het scherm na die PDF-pagina). Met "page": PDF-dia met eigen paginanummer en "title". Ook "note" mag.
- "indienmoment": indienmoment. Zonder "page": website-scherm met "title" en optioneel "message" (standaard submissionText). Met "page": PDF-dia met eigen paginanummer en "title". Ook "note" mag.
- "tussenstand": website-scherm zonder "page". Velden: "title", "mode" ("order", "top3", "hidden" of "full"; standaard "full"), "note".
- "zwart": zwart scherm zonder "page". Velden: "title", "note".
- "zuipbeker": prijsuitreiking zuipbeker zonder "page". Velden: "title", "note".
- "prijsuitreiking": prijsuitreiking van de rondes zonder "page". Velden: "title", "start" (hoogste plaats die je nog onthult; 0 = vanaf de laatste plaats, 3 = alleen top 3), "volgorde" ("winnerFirst" of "classic"; standaard "winnerFirst"), "prijzen", "note". Elke prijs is een object: "place" (1, 2, 3, … of 0 voor de laatste plaats), "prijs" (tekst) en optioneel "animatie" ("pop", "confetti", "fireworks", "spotlight" of "shine"; standaard "pop").
- "schiftingsvraag": prijsuitreiking van de schiftingsvraag zonder "page". Velden: "title", "prijs" (tekst) en optioneel "animatie" (zelfde animaties), "note".

## Voorbeeld van een volledig bestand
\`\`\`json
${PAGES_EXAMPLE}
\`\`\`
`;
