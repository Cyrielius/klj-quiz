import { parseJsonText, parseNotesJson, applyNotes, exportNotes, parsePagesJson, exportPages, bindRoundIds, NOTES_EXAMPLE, PAGES_EXAMPLE, QUIZ_JSON_AI_GUIDE } from '../src/lib/importExport';
import { buildTimelineFromSegments, buildFrames, collectNotes, applyCollectedNotes, segmentsFromTimeline, checkTimeline, isZuipbekerStep } from '../src/lib/timeline';
import { normalizeTimeline } from '../src/lib/normalizeTimeline';
import { TIEBREAK_PLACE } from '../src/lib/ceremony';
import type { Round, TimelineStep } from '../src/types';

declare const process: { exit(code: number): never };
let fails = 0;
const ok = (c: boolean, m: string) => { if (!c) { fails++; console.error('FOUT:', m); } else console.log('ok  ', m); };
const mk = (i: number, d = ''): Round => ({ id: `r${i}`, event_id: 'e', name: `Ronde ${i}`, description: d, max_points: 10, round_order: i });
const OPT = { ending: 'ceremony' as const, submissionText: 'NU INDIENEN AUB' };
const sigPdf = (st: TimelineStep[]) => st.map((s) => `${s.kind}|${s.segment ?? ''}|${s.pdfKind ?? ''}|${s.title}|${s.page ?? ''}-${s.endPage ?? ''}|${s.roundId ?? ''}`).join('\n');

type Spec = { rounds: number; perRound: number; intro?: number; slides?: number; breaks?: { afterPage: number; title?: string }[]; tiebreak?: boolean; submission?: boolean; answersAfterEach?: boolean };
/** Builds a page list for ANY quiz shape. Returns the pages and the number of PDF pages. */
function quiz(spec: Spec) {
  const pages: Record<string, unknown>[] = []; let n = 0; const add = (o: Record<string, unknown>) => { n++; pages.push({ page: n, ...o }); };
  add({ type: 'dia', title: 'Intro' });
  for (let i = 0; i < (spec.slides ?? 0); i++) add({ type: 'dia', title: `Dia-blok ${i + 1}` });
  for (let r = 1; r <= spec.rounds; r++) {
    add({ type: 'dia', round: r, title: `Ronde ${r}: thema` });
    for (let q = 1; q <= spec.perRound; q++) { add({ type: 'vraag', round: r, question: q }); const b = spec.breaks?.find((x) => x.afterPage === n); if (b) pages.push({ type: 'pauze', title: b.title, note: 'pauzetekst' }); }
    for (let q = 1; q <= spec.perRound; q++) add({ type: 'antwoord', round: r });
  }
  if (spec.tiebreak) { add({ type: 'vraag', title: 'Schiftingsvraag' }); add({ type: 'antwoord', title: 'Antwoord op de schiftingsvraag' }); }
  return { pages, total: n };
}
function build(spec: Spec) {
  const { pages, total } = quiz(spec);
  const rounds = Array.from({ length: spec.rounds }, (_, i) => mk(i + 1));
  const pdfs = [{ id: 'A', name: 'q.pdf', pages: total }];
  const parsed = parsePagesJson({ settings: { submission: spec.submission ?? true, ending: 'ceremony' }, pages }, pdfs, 'A', rounds);
  const steps = buildTimelineFromSegments(parsed.segments, OPT);
  return { pages, total, rounds, pdfs, parsed, steps, pc: (id?: string) => (id === 'A' ? total : undefined) };
}

// ---- 1+2: the exact structure from the bug report, then other shapes
for (const spec of [
  { rounds: 4, perRound: 10, slides: 4, tiebreak: true },
  { rounds: 2, perRound: 3, tiebreak: true }, { rounds: 3, perRound: 7, tiebreak: false }, { rounds: 6, perRound: 1, slides: 1, tiebreak: true },
] as Spec[]) {
  const t = build(spec); const tag = `${spec.rounds} rondes × ${spec.perRound}${spec.tiebreak ? ' + schifting' : ''}`;
  ok(t.parsed.errors.length === 0, `${tag}: geen importfouten ${t.parsed.errors.join('|')}`);
  // Consecutive pages of the same type + round merge into one Vraag/Antwoord row.
  for (let r = 1; r <= spec.rounds; r++) {
    const qRows = t.steps.filter((s) => s.kind === 'pdf' && s.pdfKind === 'question' && s.roundId === `r${r}`);
    const aRows = t.steps.filter((s) => s.kind === 'pdf' && s.pdfKind === 'answer' && s.roundId === `r${r}`);
    ok(qRows.length === 1 && qRows[0].endPage! - qRows[0].page! + 1 === spec.perRound, `${tag}: vragen van ronde ${r} zijn één Vraag-rij met ${spec.perRound} pagina’s`);
    ok(aRows.length === 1 && aRows[0].endPage! - aRows[0].page! + 1 === spec.perRound, `${tag}: antwoorden van ronde ${r} zijn één Antwoord-rij met ${spec.perRound} pagina’s`);
  }
  const subs = t.steps.filter((s) => s.kind === 'submission');
  ok(subs.length === spec.rounds, `${tag}: precies ${spec.rounds} indienmomenten (nu ${subs.length})`);
  for (let r = 1; r <= spec.rounds; r++) ok(subs.filter((s) => s.roundId === `r${r}`).length === 1, `${tag}: ronde ${r} heeft precies één indienmoment`);
  // every submission directly follows the question block of its round
  ok(t.steps.every((s, i) => s.kind !== 'submission' || (t.steps[i - 1]?.roundId === s.roundId && t.steps[i - 1]?.segment === 'question' && t.steps[i - 1]?.kind === 'pdf')), `${tag}: indienmoment staat direct na de vragen van zijn ronde`);
  const tbPages = t.pages.filter((p) => String(p.title ?? '').toLowerCase().includes('schifting')).map((p) => p.page as number);
  if (spec.tiebreak) {
    const q = t.steps.find((s) => s.title === 'Schiftingsvraag');
    const a = t.steps.find((s) => s.title === 'Antwoord op de schiftingsvraag');
    ok(q?.kind === 'pdf' && q.pdfKind === 'question' && !q.roundId && q.page === tbPages[0], `${tag}: schiftingsvraag is een gewone Vraag-rij zonder ronde`);
    ok(a?.kind === 'pdf' && a.pdfKind === 'answer' && !a.roundId && a.page === tbPages[1], `${tag}: antwoord op de schifting is een gewone Antwoord-rij zonder ronde`);
    ok(t.steps.findIndex((s) => s.kind === 'ceremony') === t.steps.indexOf(a!) + 1, `${tag}: schiftingsvraag-antwoord staat vlak voor de prijsuitreiking`);
    ok(!t.steps.some((s) => s.kind === 'submission' && !s.roundId), `${tag}: geen indienmoment na de schiftingsvraag`);
    const frames = buildFrames(t.steps, t.pc, 4);
    for (const pg of tbPages) ok(frames.filter((f) => f.page === pg).length === 1, `${tag}: schiftingspagina ${pg} verschijnt exact 1x`);
    ok(!t.steps.some((s) => s.kind === 'pdf' && s.roundId && tbPages.some((pg) => (s.page ?? 0) <= pg && (s.endPage ?? 0) >= pg)), `${tag}: schiftingspagina zit in geen enkele ronde-rij`);
  } else ok(!t.steps.some((s) => s.title.toLowerCase().includes('schifting')), `${tag}: zonder schiftingsvraag geen schiftingsstappen`);
  ok(t.steps.every((s) => s.kind !== 'pdf' || s.pdfKind === 'slide' || !s.roundId || /^r\d+$/.test(s.roundId)), `${tag}: gewone vraag/antwoordpagina’s horen bij hun ronde`);
}
{ const t = build({ rounds: 3, perRound: 4, submission: false });
  ok(!t.steps.some((s) => s.kind === 'submission'), 'submission:false → geen enkel indienmoment'); }

// ---- 3: breaks
{ const t = build({ rounds: 3, perRound: 6, slides: 2, tiebreak: true, breaks: [{ afterPage: 6, title: 'Pauze 1' }, { afterPage: 20 }, { afterPage: 33, title: 'Late pauze' }] });
  const breaks = t.steps.filter((s) => s.segment === 'break');
  ok(breaks.length === 3, `meerdere pauzes mogelijk (${breaks.length})`);
  ok(breaks.some((b) => b.title === 'Pauze 1'), 'eigen titel van pauze verschijnt');
  ok(breaks.some((b) => b.title === 'Pauze'), 'pauze zonder titel krijgt standaardnaam “Pauze”');
  ok(breaks.every((b) => b.kind === 'pause' && !b.roundId && !b.assetId && b.page === undefined), 'pauze is een echte pauzestap zonder PDF-pagina, geen vraag/antwoord/ronde');
  ok(breaks.every((b) => b.notes?.step === 'pauzetekst'), 'spreektekst van de pauze staat op de pauzestap');
  ok(t.total === 1 + 2 + 2 * 0 + 3 * (1 + 6 + 6) + 2 + 0, 'pauzes gebruiken geen PDF-pagina’s (paginatelling klopt)');
  const subs = t.steps.filter((s) => s.kind === 'submission'); ok(subs.length === 3, `pauzes veroorzaken geen extra indienmomenten (${subs.length})`);
  ok(t.steps.every((s, i) => s.kind !== 'submission' || t.steps[i - 1]?.roundId === s.roundId), 'indienmoment volgt altijd de vragen van de ronde, ook na een pauze midden in de ronde');
  const mid = t.steps.findIndex((s) => s.segment === 'break' && s.title === 'Pauze 1'); ok(t.steps[mid - 1]?.roundId === 'r1' && t.steps[mid + 1]?.roundId === 'r1', 'pauze midden in ronde 1 splitst de ronde zonder iets te verliezen');
  ok(t.steps[mid + 1]?.title === 'Ronde 1' && t.steps[mid + 1]?.pdfKind === 'question', 'vraagrij na de pauze behoudt haar ronde en titel');
  const exp = parseJsonText(exportPages(t.steps, t.pdfs, t.rounds, t.pc)); const re = parsePagesJson(exp.value, t.pdfs, 'A', t.rounds);
  ok(re.errors.length === 0, 'export → import zonder fouten: ' + re.errors.join('|'));
  const again = buildTimelineFromSegments(re.segments, { submissionText: re.settings.submissionText, ending: re.settings.ending });
  ok(sigPdf(again) === sigPdf(t.steps), 'export → import geeft exact hetzelfde draaiboek (titels, pauzes, schifting)'); if (sigPdf(again) !== sigPdf(t.steps)) { console.log(sigPdf(t.steps)); console.log('---'); console.log(sigPdf(again)); }
}

// ---- 3b: break forms in JSON (legacy aliases still work)
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 7 }]; const rounds = [mk(1)];
  const base = [{ page: 1, type: 'intro' }, { page: 2, type: 'round_intro', round: 1 }, { page: 3, type: 'question', round: 1, question: 1 }, { page: 4, type: 'question', round: 1, question: 2 }, { page: 5, type: 'answer', round: 1 }, { page: 6, type: 'outro' }];
  const st = (pages: unknown[]) => { const r = parsePagesJson({ pages }, pdfs, 'A', rounds); return { r, steps: buildTimelineFromSegments(r.segments, { ...OPT, ending: 'none' }) }; };
  const a = st([...base.slice(0, 3), { type: 'break' }, ...base.slice(3)]);
  ok(a.r.errors.length === 0 && a.steps.filter((x) => x.kind === 'pause').length === 1, 'break zonder paginanummer wordt een pauzestap');
  ok(a.steps[a.steps.findIndex((x) => x.kind === 'pause') + 1]?.page === 4, 'pauze staat exact op haar plaats in de lijst');
  ok(a.steps.find((x) => x.kind === 'pause')?.title === 'Pauze' && !a.steps.find((x) => x.kind === 'pause')?.message, 'pauze zonder titel heet “Pauze”');
  ok(a.steps.filter((x) => x.kind === 'submission').length === 1, 'pauze midden in de ronde geeft nog steeds precies één indienmoment');
  const b = st([...base, { type: 'break', title: 'Koffiepauze', after_page: 4 }]);
  ok(b.r.errors.length === 0 && b.steps.findIndex((x) => x.title === 'Koffiepauze') > 0, 'after_page zet de pauze na die pagina');
  const idx = b.steps.findIndex((x) => x.title === 'Koffiepauze'); const before = b.steps.slice(0, idx).filter((x) => x.kind !== 'submission').pop(); ok(before?.endPage === 4, 'pauze staat direct na pagina 4 (een indienmoment van de ronde mag ertussen)');
  ok(b.steps[idx].message === 'KOFFIEPAUZE', 'beamertekst is standaard de titel in hoofdletters');
  const c = st([...base.slice(0, 2), { type: 'break', title: 'Eerste', message: 'KORTE PAUZE' }, { type: 'break', title: 'Tweede' }, ...base.slice(2)]);
  ok(c.steps.filter((x) => x.kind === 'pause').length === 2 && c.steps.find((x) => x.title === 'Eerste')?.message === 'KORTE PAUZE', 'twee pauzes na elkaar blijven twee aparte pauzes, met eigen beamertekst');
  const d = st([...base.slice(0, 3), { page: 7, type: 'break', title: 'Pauze op dia' }, ...base.slice(3)]);
  ok(d.r.errors.length === 0 && d.steps.some((x) => x.kind === 'pdf' && x.pdfKind === 'pause' && x.page === 7), 'een pauze met "page" is een gewone PDF-dia met eigen pagina: ' + d.r.errors.join('|'));
  ok(st([...base, { type: 'break', after_page: 99 }]).r.errors.some((e) => e.includes('after_page 99')), 'after_page naar onbestaande pagina geeft een fout');
  ok(parsePagesJson({ pages: [{ type: 'break', title: 5 }] }, pdfs, 'A', rounds).errors.length === 1, 'ongeldige titel bij pauze geeft een fout');
  const re = st(JSON.parse(exportPages(a.steps, pdfs, rounds, () => 6)).pages);
  ok(re.steps.map((x) => `${x.kind}|${x.title}|${x.page ?? ''}`).join() === a.steps.map((x) => `${x.kind}|${x.title}|${x.page ?? ''}`).join(), 'pauze overleeft exporteren en opnieuw importeren');
  const stored = normalizeTimeline(JSON.parse(JSON.stringify(a.steps))); ok(stored.some((x) => x.kind === 'pause' && x.segment === 'break'), 'pauze overleeft opslaan en herladen');
  const back = segmentsFromTimeline(a.steps, new Map()); ok(back.segments.some((x) => x.type === 'break'), 'de indeling-editor leest de pauze terug');
  const manual = segmentsFromTimeline([{ id: 'm', kind: 'pause', title: 'Pauze' }] as TimelineStep[], new Map()); ok(manual.segments.length === 1 && manual.segments[0].type === 'break', 'handmatig gezette pauzes blijven bij heropbouwen behouden');
}

// ---- 3c: meerdere pauzes en indienmomenten zijn elk een eigen PPTX-dia
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 12 }]; const rounds = [mk(1)]; const count = (id?: string) => (id ? (id === 'A' ? 12 : undefined) : undefined);
  const json = {
    file: 'q.pdf',
    settings: { submission: false, ending: 'none' },
    pages: [
      { page: 1, type: 'dia', title: 'Intro' },
      { page: 2, type: 'vraag', round: 1, title: 'Ronde 1' },
      { page: 3, type: 'pauze', title: 'Pauze 1' },
      { page: 4, type: 'pauze', title: 'Pauze 2' }, // adjacent: still two separate slides, never one block
      { page: 5, type: 'antwoord', round: 1, title: 'Antwoorden ronde 1' },
      { page: 6, type: 'indienmoment', title: 'Indienmoment 1' },
      { page: 7, type: 'indienmoment', title: 'Indienmoment 2' },
      { page: 8, type: 'pauze', title: 'Pauze 3' },
      { page: 9, type: 'indienmoment', title: 'Indienmoment 3' },
      { page: 10, type: 'dia', title: 'Finale' },
    ],
  };
  const r = parsePagesJson(json, pdfs, 'A', rounds);
  ok(r.errors.length === 0, 'meerdere pauzes en indienmomenten met eigen pagina zijn geldig: ' + r.errors.join('|'));
  const steps = buildTimelineFromSegments(r.segments, { submissionText: 'NU INDIENEN AUB', ending: 'none' });
  const pauses = steps.filter((s) => s.kind === 'pdf' && s.pdfKind === 'pause');
  const subs = steps.filter((s) => s.kind === 'pdf' && s.pdfKind === 'submission');
  ok(pauses.length === 3, `drie aparte pauzes (nu ${pauses.length})`);
  ok(subs.length === 3, `drie aparte indienmomenten (nu ${subs.length})`);
  ok(pauses.map((s) => s.page).join() === '3,4,8' && pauses.map((s) => s.endPage).join() === '3,4,8', 'elke pauze staat op haar eigen pagina: ' + pauses.map((s) => s.page).join());
  ok(subs.map((s) => s.page).join() === '6,7,9', 'elk indienmoment staat op haar eigen pagina: ' + subs.map((s) => s.page).join());
  ok(pauses.map((s) => s.title).join('|') === 'Pauze 1|Pauze 2|Pauze 3' && subs.map((s) => s.title).join('|') === 'Indienmoment 1|Indienmoment 2|Indienmoment 3', 'elke dia bewaart haar eigen titel');
  ok(new Set(steps.map((s) => s.id)).size === steps.length, 'elke stap (en dus elke pauze en elk indienmoment) heeft een unieke id');
  ok(pauses.concat(subs).every((s) => s.assetId === 'A' && s.kind === 'pdf'), 'pauzes en indienmomenten zijn gewone PDF-dia’s, geen website-schermen');
  ok(!steps.some((s) => s.kind === 'pause' || s.kind === 'submission'), 'geen enkel website-pauzescherm of -indienmoment gemaakt');
  // Draaiboek-volgorde: elke pauze/indienmoment staat exact tussen de dia’s waar ze in de lijst stond.
  ok(steps.map((s) => s.page).join() === '1,2,3,4,5,6,7,8,9,10', 'draaiboek volgt de lijst en wijst naar de juiste pagina: ' + steps.map((s) => s.page).join());
  // JSON-export bewaart de aparte dia’s en de import bouwt exact hetzelfde draaiboek.
  const exported = exportPages(steps, pdfs, rounds, count);
  const ej = JSON.parse(exported);
  ok(ej.pages.filter((p: { type: string }) => p.type === 'pauze').map((p: { page: number }) => p.page).join() === '3,4,8', 'export bewaart elke pauze als eigen pauze-dia');
  ok(ej.pages.filter((p: { type: string }) => p.type === 'indienmoment').map((p: { page: number }) => p.page).join() === '6,7,9', 'export bewaart elk indienmoment als eigen indienmoment-dia');
  const back = parsePagesJson(parseJsonText(exported).value, pdfs, 'A', rounds);
  const again = buildTimelineFromSegments(back.segments, { submissionText: back.settings.submissionText, ending: back.settings.ending });
  ok(back.errors.length === 0 && sigPdf(again) === sigPdf(steps), 'export → import bewaart alle pauzes en indienmomenten als aparte dia’s');
  // Herladen uit de database bewaart ze ook.
  const stored = normalizeTimeline(JSON.parse(JSON.stringify(steps)));
  ok(stored.filter((s) => s.pdfKind === 'pause').map((s) => s.page).join() === '3,4,8' && stored.filter((s) => s.pdfKind === 'submission').map((s) => s.page).join() === '6,7,9', 'pauzes en indienmomenten overleven opslaan en herladen');
  // De indeling-editor leest ze terug als eigen rijen.
  const segs = segmentsFromTimeline(steps, new Map()).segments;
  ok(segs.filter((s) => s.type === 'pdfPause').map((s) => s.startPage).join() === '3,4,8' && segs.filter((s) => s.type === 'pdfSubmission').map((s) => s.startPage).join() === '6,7,9', 'indeling leest elke pauze en elk indienmoment als eigen rij');
  // Twee dia’s op dezelfde pagina is een fout: dan verwijzen ze naar dezelfde dia.
  const dup = parsePagesJson({ pages: [{ page: 1, type: 'pauze', title: 'Pauze 1' }, { page: 1, type: 'pauze', title: 'Pauze 2' }] }, pdfs, 'A', rounds);
  ok(dup.errors.some((e) => e.includes('komt dubbel voor')), 'twee pauzes op dezelfde pagina geeft een duidelijke fout');
  // Een andere stap die de pauze-dia ook toont, wordt gemeld door de controle.
  const clash = checkTimeline(steps.map((s) => (s.pdfKind === 'pause' && s.page === 4 ? { ...s, page: 3 } : s)), () => null, count);
  ok(clash.some((p) => p.text.includes('eigen dia')), 'controle meldt een pauze die naar dezelfde dia als een andere stap verwijst');
  ok(checkTimeline(steps, () => null, count).length === 0, 'correcte indeling heeft geen problemen');
  // after_page bij een pauze-dia wordt genegeerd met melding (de pagina bepaalt de dia).
  const ap = parsePagesJson({ pages: [{ page: 1, type: 'pauze', title: 'Pauze', after_page: 5 }] }, pdfs, 'A', rounds);
  ok(ap.errors.length === 0 && ap.warnings.some((w) => w.includes('after_page')) && buildTimelineFromSegments(ap.segments, { submissionText: '', ending: 'none' })[0].page === 1, 'after_page bij een pauze-dia wordt genegeerd met melding');
}

// ---- 4: titles
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 12 }];
  const j = { pages: [{ page: 1, type: 'intro', title: 'KLJ Quiz Ouwegem' }, { page: 2, type: 'slides', title: 'Welkom en spelregels' }, { page: 3, type: 'slides', title: 'Uitleg van de quiz' }, { page: 4, type: 'slides' }, { page: 5, type: 'interlude', title: 'Tussenronde' }, { page: 6, type: 'sponsor', title: 'Met dank aan onze sponsors' }, { page: 7, type: 'outro', title: 'Bedankt voor jullie deelname' }, { page: 8, type: 'break' }, { page: 9, type: 'slides' }, { page: 10, type: 'interlude' }] };
  const r = parsePagesJson(j, pdfs, 'A', [mk(1)]); const st = buildTimelineFromSegments(r.segments, { ...OPT, ending: 'none' });
  const titles = st.map((s) => s.title); console.log(titles.join(' | '));
  ok(r.errors.length === 0, 'titels-JSON is geldig: ' + r.errors.join('|'));
  ok(titles.includes('KLJ Quiz Ouwegem') && titles.includes('Welkom en spelregels') && titles.includes('Uitleg van de quiz') && titles.includes('Tussenronde') && titles.includes('Met dank aan onze sponsors') && titles.includes('Bedankt voor jullie deelname'), 'eigen titels worden gebruikt voor elke dia');
  ok(st.find((s) => s.title === 'Uitleg van de quiz')?.endPage === 4, 'pagina zonder titel sluit aan bij het vorige blok met titel');
  ok(titles.includes('Pauze') && titles.includes('Dia’s'), 'zonder titel krijgt een dia de standaardnaam “Dia’s”');
  ok(st.filter((s) => s.title === 'Welkom en spelregels').length === 1 && st.length === 9, 'verschillende titels van hetzelfde type blijven aparte onderdelen');
  const old = parsePagesJson({ pages: [{ page: 1, type: 'intro' }, { page: 2, type: 'slides' }, { page: 3, type: 'slides' }] }, pdfs, 'A', [mk(1)]);
  ok(old.errors.length === 0 && old.segments.length === 2 && old.segments[0].type === 'slide' && old.segments[0].endPage === 3 && old.segments[1].type === 'ceremony', 'oud JSON zonder titel: opeenvolgende dia’s worden één rij, standaard einde blijft');
  const ex = parsePagesJson(parseJsonText(exportPages(st, pdfs, [mk(1)], () => 12)).value, pdfs, 'A', [mk(1)]);
  ok(ex.errors.length === 0, 'export van titels-JSON is geldig: ' + ex.errors.join('|'));
  ok(buildTimelineFromSegments(ex.segments, { submissionText: ex.settings.submissionText, ending: ex.settings.ending }).map((s) => s.title).join('|') === titles.join('|'), 'titels blijven bewaard bij exporteren en opnieuw importeren');
}
// invalid JSON
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 10 }]; const rounds = [mk(1), mk(2)];
  ok(parsePagesJson({ pages: [{ page: 1, type: 'intro' }, { page: 1, type: 'slides' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('dubbel')), 'dubbel paginanummer wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 99, type: 'intro' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('bestaat niet')), 'pagina buiten PDF wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 1, type: 'bogus' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('onbekend')), 'onbekend type wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 1, type: 'question', round: 9 }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('ronde 9')), 'onbestaande ronde wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 1, type: 'intro', title: 5 }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('title')), 'ongeldige titel wordt gemeld');
  ok(parseJsonText('{ "pages": [ }').error?.includes('geen geldige JSON') === true, 'kapotte JSON geeft duidelijke melding');
  const ex = parsePagesJson(parseJsonText(PAGES_EXAMPLE).value, [{ id: 'A', name: 'hoofdquiz.pdf', pages: 14 }], 'A', rounds); ok(ex.errors.length === 0, 'voorbeeldbestand is geldig: ' + ex.errors.join('|'));
  ok(QUIZ_JSON_AI_GUIDE.includes(PAGES_EXAMPLE) && QUIZ_JSON_AI_GUIDE.includes('Paginatypes'), 'AI-uitleg bevat het volledige voorbeeldbestand en de velduitleg');
  // ceremony blocks: errors
  ok(parsePagesJson({ pages: [{ type: 'schiftingsvraag', prijs: 5 }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('prijs')), 'ongeldige prijs bij schiftingsvraag wordt gemeld');
  ok(parsePagesJson({ pages: [{ type: 'prijsuitreiking', volgorde: 'fout' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('volgorde')), 'ongeldige volgorde bij prijsuitreiking wordt gemeld');
  ok(parsePagesJson({ pages: [{ type: 'prijsuitreiking', prijzen: [{ place: 'x', prijs: 'a' }] }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('place')), 'ongeldige prijsplaats wordt gemeld');
  ok(parsePagesJson({ pages: [{ type: 'prijsuitreiking', start: 'x' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('start')), 'ongeldige start bij prijsuitreiking wordt gemeld');
}

// ---- 5: speaker notes survive saving, reloading, navigating, rebuilding
{ const t = build({ rounds: 2, perRound: 4, slides: 2, tiebreak: true, breaks: [{ afterPage: 5, title: 'Pauze' }] });
  const slides = Array.from({ length: t.total }, (_, i) => ({ slide: i + 1, text: i % 3 === 0 ? '' : `Tekst voor dia ${i + 1}` }));
  const np = parseNotesJson({ slides }, t.pdfs, 'A', []); ok(np.errors.length === 0, 'spreekteksten JSON geldig');
  const applied = applyNotes(t.steps, np.entries, t.pc, 'merge');
  const count = (st: TimelineStep[]) => st.reduce((n, s) => n + Object.keys(s.notes ?? {}).filter((k) => /^\d+$/.test(k)).length, 0);
  const expected = slides.filter((x) => x.text).length;
  ok(count(applied.timeline) === expected - applied.skipped.length && applied.skipped.length === 0, `alle ${expected} ingevulde teksten gekoppeld`);
  // This is exactly what the page does ~2s after saving: the stored JSON comes back through normalizeTimeline.
  const reloaded = normalizeTimeline(JSON.parse(JSON.stringify(applied.timeline)));
  ok(count(reloaded) === count(applied.timeline), 'spreekteksten overleven opslaan + opnieuw laden (normalizeTimeline)');
  ok(JSON.stringify(reloaded.map((s) => s.notes ?? null)) === JSON.stringify(applied.timeline.map((s) => s.notes ?? null)), 'teksten blijven aan dezelfde dia’s gekoppeld na herladen');
  ok(reloaded.every((s, i) => s.segment === applied.timeline[i].segment && s.pdfKind === applied.timeline[i].pdfKind && s.pageType === applied.timeline[i].pageType), 'segment-, pdfsoort- en paginatype-velden overleven herladen');
  const frames = buildFrames(reloaded, t.pc, 4);
  const withNote = frames.filter((f) => f.page != null && reloaded[f.stepIndex].notes?.[String(f.page)]).length;
  ok(withNote === expected, 'na herladen en navigeren heeft elke dia nog zijn tekst');
  ok(count(applyCollectedNotes(reloaded.map((s) => { const { notes: _n, ...r } = s; void _n; return r; }), collectNotes(reloaded), t.pc)) === count(reloaded), 'teksten blijven bij heropbouwen van het draaiboek');
  ok(normalizeTimeline([{ id: 'x', kind: 'pdf', title: 'a', page: 1, notes: { '1': 'ok', evil: 'x', '2': 5 } }])[0].notes?.['1'] === 'ok', 'ongeldige notitiesleutels worden netjes weggefilterd');
  const ex = parseJsonText(exportNotes(reloaded, t.pdfs, t.pc)); const again = parseNotesJson(ex.value, t.pdfs, 'A', []);
  ok(again.errors.length === 0 && again.entries.length === t.total, 'export spreekteksten → import werkt, alle dia’s aanwezig');
  ok(parseNotesJson(parseJsonText(NOTES_EXAMPLE).value, [{ id: 'A', name: 'hoofdquiz.pdf', pages: 10 }], 'A', []).errors.length === 0, 'voorbeeld spreekteksten OK');
  ok(parseNotesJson({ slides: [{ slide: 2, text: 'a' }, { slide: 2, text: 'b' }] }, t.pdfs, 'A').errors.length === 1, 'dubbele dia wordt gemeld');
  ok(parseNotesJson({ slides: [{ slide: 2, text: 'Het antwoord is 516 hoor' }] }, t.pdfs, 'A', ['516']).warnings.some((w) => w.includes('516')), 'waarschuwing bij verklapt schiftingsantwoord');
  ok(checkTimeline(reloaded, () => null, t.pc).length === 0, 'het gegenereerde draaiboek heeft geen controleproblemen');
}
// ---- 6: schermen zonder PDF-pagina (zuipbeker, tussenstand, zwart, indienmoment)
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 6 }]; const rounds = [mk(1)];
  const r = parsePagesJson({ pages: [
    { page: 1, type: 'dia', title: 'Start' },
    { type: 'zuipbeker', title: 'Zuipbeker top 3' },
    { type: 'tussenstand', title: 'Tussenstand', mode: 'top3' },
    { type: 'zwart', title: 'Even weg' },
    { type: 'indienmoment', title: 'Indienen', message: 'NU AUB' },
    { page: 2, type: 'dia', title: 'Einde' },
  ] }, pdfs, 'A', rounds);
  ok(r.errors.length === 0, 'JSON met zuipbeker en schermtypes zonder pagina is geldig: ' + r.errors.join('|'));
  const st = buildTimelineFromSegments(r.segments, { ...OPT, ending: 'none' });
  ok(st.some((s) => s.kind === 'standings' && s.zuipbeker === true), 'zuipbeker uit JSON wordt een zuipbekerstap');
  ok(st.some((s) => s.kind === 'standings' && !s.zuipbeker && s.standingsMode === 'top3'), 'tussenstand uit JSON bewaart de modus');
  ok(st.some((s) => s.kind === 'black'), 'zwart scherm uit JSON wordt een stap');
  ok(st.some((s) => s.kind === 'submission' && s.message === 'NU AUB'), 'indienmoment uit JSON bewaart de tekst');
  const ex = exportPages(st, pdfs, rounds, () => 6);
  const again = parsePagesJson(parseJsonText(ex).value, pdfs, 'A', rounds);
  ok(again.errors.length === 0, 'export met schermtypes is opnieuw geldig: ' + again.errors.join('|'));
  const st2 = buildTimelineFromSegments(again.segments, { submissionText: again.settings.submissionText, ending: 'none' });
  ok(st2.some((s) => s.kind === 'standings' && s.zuipbeker === true) && st2.some((s) => s.kind === 'black') && st2.some((s) => s.kind === 'submission'), 'schermtypes overleven exporteren en importeren');
  ok(parsePagesJson({ pages: [{ type: 'tussenstand', title: 'T', mode: 'fout' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('mode')), 'ongeldige tussenstandmodus wordt gemeld');
}

// ---- 7: nieuw JSON-model (dia/vraag/antwoord) + 3 prijsuitreiking-blokken
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 8 }]; const rounds = [mk(1)];
  const en = parsePagesJson({ settings: { ending: 'none' }, pages: [
    { page: 1, type: 'slides', title: 'Dia EN' },
    { page: 2, type: 'question', round: 1 },
    { page: 3, type: 'answer', round: 1 },
  ] }, pdfs, 'A', rounds);
  ok(en.errors.length === 0 && en.segments.map((s) => s.type).join('|') === 'slide|question|answer', 'Engelse aliassen slides/question/answer werken');
  ok(en.segments[1].roundId === 'r1' && en.segments[2].roundId === 'r1', 'rondekoppeling werkt via Engelse aliassen');
  const nl = parsePagesJson({ settings: { ending: 'none' }, pages: [
    { page: 1, type: 'dia', title: 'Dia NL' },
    { page: 2, type: 'vraag', round: 1 },
    { page: 3, type: 'antwoord', round: 1 },
  ] }, pdfs, 'A', rounds);
  ok(nl.errors.length === 0 && nl.segments.map((s) => s.type).join('|') === 'slide|question|answer', 'Nederlandse dia/vraag/antwoord werken');
  ok(nl.segments[0].roundId === undefined && nl.segments[1].roundId === 'r1', 'dia zonder ronde, vraag met ronde');
  const unknown = parsePagesJson({ pages: [{ page: 1, type: 'bogus' }] }, pdfs, 'A', rounds);
  ok(unknown.errors.some((e) => e.includes('onbekend') && e.includes('dia') && e.includes('vraag') && e.includes('antwoord')), 'onbekend type noemt de toegestane waarden');
}
// grouping: same type + same round merge, a title or another round starts a new row
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 9 }]; const rounds = [mk(1), mk(2)];
  const r = parsePagesJson({ settings: { ending: 'none' }, pages: [
    { page: 1, type: 'vraag', round: 1 },
    { page: 2, type: 'vraag', round: 1 },
    { page: 3, type: 'vraag', round: 1, title: 'Extra vraag' },
    { page: 4, type: 'vraag', round: 1, title: 'Extra vraag' },
    { page: 5, type: 'vraag', round: 2 },
    { page: 6, type: 'antwoord', round: 1 },
    { page: 7, type: 'antwoord', round: 1 },
    { page: 8, type: 'dia' },
    { page: 9, type: 'dia', round: 2 },
  ] }, pdfs, 'A', rounds);
  ok(r.errors.length === 0, 'groepeer-JSON is geldig: ' + r.errors.join('|'));
  const q = r.segments.filter((s) => s.type === 'question');
  ok(q.length === 3, `opeenvolgende vragen: 3 rijen (nu ${q.length})`);
  ok(q[0].startPage === 1 && q[0].endPage === 2 && q[0].roundId === 'r1' && q[0].title === 'Ronde 1', 'vragen 1-2 van ronde 1 worden één rij met rondetitel');
  ok(q[1].startPage === 3 && q[1].endPage === 4 && q[1].title === 'Extra vraag' && q[1].roundId === 'r1', 'een titel start een nieuwe rij; dezelfde titel erop volgt die rij');
  ok(q[2].startPage === 5 && q[2].endPage === 5 && q[2].roundId === 'r2', 'een andere ronde start een nieuwe rij');
  const a = r.segments.filter((s) => s.type === 'answer');
  ok(a.length === 1 && a[0].startPage === 6 && a[0].endPage === 7 && a[0].title === 'Antwoorden Ronde 1', 'antwoorden van dezelfde ronde worden één rij');
  const d = r.segments.filter((s) => s.type === 'slide');
  ok(d.length === 2 && d[0].startPage === 8 && d[0].endPage === 8 && d[0].roundId === undefined && d[1].startPage === 9 && d[1].roundId === 'r2', 'dia met en zonder ronde worden aparte rijen');
  ok(new Set(r.segments.map((s) => s.id)).size === r.segments.length, 'elke rij heeft een eigen id');
}
// round is optional on vraag/antwoord/dia and no submission appears without a round
{ const r = parsePagesJson({ settings: { ending: 'none' }, pages: [{ page: 1, type: 'vraag' }, { page: 2, type: 'antwoord' }, { page: 3, type: 'dia' }] }, [{ id: 'A', name: 'q.pdf', pages: 3 }], 'A', [mk(1)]);
  ok(r.errors.length === 0 && r.segments.length === 3, 'vraag/antwoord/dia zonder ronde zijn geldig: ' + r.errors.join('|'));
  ok(r.segments.every((s) => !s.roundId), 'round is optioneel');
  ok(r.segments.map((s) => s.title).join('|') === 'Vraag|Antwoord|Dia’s', 'standaardtitels zonder ronde');
  const st = buildTimelineFromSegments(r.segments, { submissionText: 'X', ending: 'none' });
  ok(st.every((s) => s.kind === 'pdf' && !s.roundId) && !st.some((s) => s.kind === 'submission'), 'zonder ronde geen indienmoment');
  ok(st.map((s) => s.pdfKind).join('|') === 'question|answer|slide', 'vraag/antwoord/dia worden de drie PDF-soorten');
}
// the 3 ceremony blocks in JSON
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 4 }]; const rounds = [mk(1), mk(2)];
  const r = parsePagesJson({ settings: { ending: 'none' }, pages: [
    { page: 1, type: 'dia', title: 'Welkom' },
    { type: 'prijsuitreiking', title: 'Rondes', prijzen: [{ place: 1, prijs: 'Beker', animatie: 'confetti' }, { place: 0, prijs: 'Fles' }], start: 2, volgorde: 'classic' },
    { type: 'schiftingsvraag', title: 'Schifting', prijs: 'Extra consumptie', animatie: 'fireworks' },
    { type: 'zuipbeker', title: 'Zuipbeker' },
  ] }, pdfs, 'A', rounds);
  ok(r.errors.length === 0, 'ceremonie-blokken JSON is geldig: ' + r.errors.join('|'));
  const st = buildTimelineFromSegments(r.segments, { submissionText: 'NU', ending: 'none' });
  ok(st.map((s) => s.kind).join('|') === 'pdf|ceremony|tiebreakCeremony|standings', 'drie losse stappen: rondes, schiftingsvraag, zuipbeker');
  ok(st[1].ceremonyStart === 2 && st[1].ceremonyOrder === 'classic', 'rondes bewaren start en volgorde');
  ok(st[1].ceremonyPrizes?.length === 2 && st[1].ceremonyPrizes?.[0].prize === 'Beker' && st[1].ceremonyPrizes?.[0].animation === 'confetti' && st[1].ceremonyPrizes?.[1].place === 0 && st[1].ceremonyPrizes?.[1].prize === 'Fles' && st[1].ceremonyPrizes?.[1].animation === 'pop', 'rondes bewaren prijzen (ook laatste plaats) en animaties');
  ok(st[2].title === 'Schifting' && st[2].ceremonyPrizes?.length === 1 && st[2].ceremonyPrizes?.[0].place === TIEBREAK_PLACE && st[2].ceremonyPrizes?.[0].prize === 'Extra consumptie' && st[2].ceremonyPrizes?.[0].animation === 'fireworks', 'schiftingsvraag bewaart de aparte prijs (-1)');
  ok(isZuipbekerStep(st[3]) && st[3].title === 'Zuipbeker' && st[3].kind === 'standings', 'zuipbeker wordt een zuipbeker-standingsstap');
  const frames = buildFrames(st, () => 4, 6);
  ok(frames.filter((f) => f.stepIndex === 1).length === 4 && frames.filter((f) => f.stepIndex === 2).length === 2 && frames.filter((f) => f.stepIndex === 3).length === 4, 'frames: rondes 4 (start 2, klassiek + volledige ranking), schifting 2, zuipbeker 4');
  const ex = exportPages(st, pdfs, rounds, () => 4);
  const re = parsePagesJson(parseJsonText(ex).value, pdfs, 'A', rounds);
  ok(re.errors.length === 0, 'export van prijsuitreiking-blokken is geldig: ' + re.errors.join('|'));
  const again = buildTimelineFromSegments(re.segments, { submissionText: re.settings.submissionText, ending: re.settings.ending });
  ok(again.map((s) => s.kind).join('|') === 'pdf|ceremony|tiebreakCeremony|standings', 'blokken overleven exporteren en importeren');
  ok(again[1].ceremonyStart === 2 && again[1].ceremonyOrder === 'classic' && again[1].ceremonyPrizes?.length === 2 && again[1].ceremonyPrizes?.[1].place === 0 && again[1].ceremonyPrizes?.[1].prize === 'Fles' && again[1].ceremonyPrizes?.[1].animation === 'pop', 'rondes: start, volgorde en prijzen overleven export → import');
  ok(again[2].ceremonyPrizes?.length === 1 && again[2].ceremonyPrizes?.[0].place === TIEBREAK_PLACE && again[2].ceremonyPrizes?.[0].prize === 'Extra consumptie' && again[2].ceremonyPrizes?.[0].animation === 'fireworks', 'schiftingsprijs overleeft export → import');
  ok(isZuipbekerStep(again[3]) && again[3].title === 'Zuipbeker', 'zuipbeker overleeft export → import');
}
// legacy tiebreak page types are normal Vraag/Antwoord rows now
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 4 }]; const rounds = [mk(1)];
  const r = parsePagesJson({ settings: { ending: 'none' }, pages: [
    { page: 1, type: 'tiebreak_question' },
    { page: 2, type: 'tiebreak_answer' },
    { page: 3, type: 'question', round: 1 },
    { page: 4, type: 'answer', round: 1 },
  ] }, pdfs, 'A', rounds);
  ok(r.errors.length === 0, 'oude tiebreak_question/tiebreak_answer-typen blijven geldig: ' + r.errors.join('|'));
  const st = buildTimelineFromSegments(r.segments, { submissionText: 'NU', ending: 'none' });
  ok(st.filter((s) => s.kind === 'pdf').map((s) => s.pdfKind).join('|') === 'question|answer|question|answer', 'oude schiftingstypen worden gewone Vraag/Antwoord-rijen');
  ok(r.segments[0].type === 'question' && !r.segments[0].roundId && r.segments[0].title === 'Vraag' && r.segments[1].type === 'answer' && !r.segments[1].roundId && r.segments[1].title === 'Antwoord', 'schiftingsrijen hebben geen ronde');
  ok(st.filter((s) => s.kind === 'submission').length === 1 && st.find((s) => s.kind === 'submission')?.roundId === 'r1', 'alleen de gewone ronde krijgt een indienmoment');
}
// the example file builds the 3 ceremony steps and round-trips
{ const pdfs = [{ id: 'A', name: 'hoofdquiz.pdf', pages: 14 }]; const rounds = [mk(1), mk(2)];
  const ex = parsePagesJson(parseJsonText(PAGES_EXAMPLE).value, pdfs, 'A', rounds);
  ok(ex.errors.length === 0, 'voorbeeldbestand parseert: ' + ex.errors.join('|'));
  const st = buildTimelineFromSegments(ex.segments, { submissionText: ex.settings.submissionText, ending: ex.settings.ending });
  ok(st.some((s) => s.kind === 'ceremony') && st.some((s) => s.kind === 'tiebreakCeremony') && st.some(isZuipbekerStep), 'voorbeeld bevat de drie prijsuitreiking-stappen');
  ok(ex.segments.filter((s) => s.type === 'question').length === 3, 'voorbeeld: vragen van beide rondes zijn elk één rij, schiftingsvraag is een gewone Vraag-rij');
  ok(ex.segments.filter((s) => s.type === 'answer').length === 3, 'voorbeeld: antwoorden zijn gewone Antwoord-rijen');
  const back = parsePagesJson(parseJsonText(exportPages(st, pdfs, rounds, () => 14)).value, pdfs, 'A', rounds);
  ok(back.errors.length === 0, 'voorbeeld export → import geldig: ' + back.errors.join('|'));
  const again = buildTimelineFromSegments(back.segments, { submissionText: back.settings.submissionText, ending: back.settings.ending });
  const sig = (x: TimelineStep[]) => x.map((s) => [s.kind, s.segment ?? '', s.pdfKind ?? '', s.title, s.page ?? '', s.endPage ?? '', s.roundId ?? '', s.standingsMode ?? '', s.zuipbeker ? 'z' : '', s.ceremonyStart ?? '', s.ceremonyOrder ?? '', JSON.stringify(s.ceremonyPrizes ?? []), s.message ?? '', JSON.stringify(s.notes ?? {})].join('~')).join('\n');
  ok(sig(again) === sig(st), 'voorbeeld: export → import geeft exact hetzelfde draaiboek'); if (sig(again) !== sig(st)) { console.log(sig(st)); console.log('---'); console.log(sig(again)); }
}
// rounds defined in JSON create/link without pre-existing rounds
{ const pdfs = [{ id: 'A', name: 'hoofdquiz.pdf', pages: 12 }];
  const res = parsePagesJson({
    rounds: [
      { round: 1, name: 'Sport', max_points: 15, description: 'Sportvragen' },
      { round: 2, name: 'Schiftingsvraag', tiebreak: true, answer: 123.5 },
    ],
    settings: { submission: false, ending: 'none' },
    pages: [
      { page: 1, type: 'vraag', round: 1 },
      { type: 'indienmoment', title: 'Indienen ronde 1' },
      { page: 2, type: 'antwoord', round: 1 },
    ],
  }, pdfs, 'A', []);
  ok(res.errors.length === 0, 'JSON met "rounds" zonder bestaande rondes is geldig: ' + res.errors.join('|'));
  ok(res.rounds.length === 2 && res.rounds[0].max_points === 15 && res.rounds[1].description === 'schifting:123.5', 'rondes worden correct geparseerd (inclusief schiftingsvraag)');
  const createdRounds: Round[] = res.rounds.map((r, i) => ({ ...r, id: `db-${i + 1}`, event_id: 'e' }));
  const bound = bindRoundIds(res.segments, createdRounds);
  ok(bound[0].roundId === 'db-1' && bound[2].roundId === 'db-1', 'bindRoundIds koppelt nieuwe ronde-ID’s op alle stappen');
}

console.log(fails ? `\n${fails} test(s) mislukt` : '\nAlle tests geslaagd'); process.exit(fails ? 1 : 0);
