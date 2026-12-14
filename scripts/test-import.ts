declare const process: { exit(code: number): never };
import { parseJsonText, parseNotesJson, applyNotes, exportNotes, parsePagesJson, exportPages, NOTES_EXAMPLE, PAGES_EXAMPLE } from '../src/lib/importExport';
import { buildTimelineFromSegments, buildFrames, tiebreakLeakProblems, collectNotes, applyCollectedNotes, segmentsFromTimeline, checkTimeline } from '../src/lib/timeline';
import { normalizeTimeline } from '../src/lib/normalizeTimeline';
import type { Round, TimelineStep } from '../src/types';

let fails = 0;
const ok = (c: boolean, m: string) => { if (!c) { fails++; console.error('FOUT:', m); } else console.log('ok  ', m); };
const mk = (i: number, d = ''): Round => ({ id: `r${i}`, event_id: 'e', name: `Ronde ${i}`, description: d, max_points: 10, round_order: i });
const OPT = { ending: 'ceremony' as const, submissionText: 'NU INDIENEN AUB', ceremonyStart: 0, ceremonyOrder: 'winnerFirst' as const, ceremonyPrizes: [] };

type Spec = { rounds: number; perRound: number; intro?: number; slides?: number; breaks?: { afterPage: number; title?: string }[]; tiebreak?: boolean; submission?: boolean; answersAfterEach?: boolean };
/** Builds a page list for ANY quiz shape. Returns the pages and the number of PDF pages. */
function quiz(spec: Spec) {
  const pages: Record<string, unknown>[] = []; let n = 0; const add = (o: Record<string, unknown>) => { n++; pages.push({ page: n, ...o }); };
  add({ type: 'intro', title: 'Intro' });
  for (let i = 0; i < (spec.slides ?? 0); i++) add({ type: 'slides', title: `Dia-blok ${i + 1}` });
  for (let r = 1; r <= spec.rounds; r++) {
    add({ type: 'round_intro', round: r, title: `Ronde ${r}: thema` });
    for (let q = 1; q <= spec.perRound; q++) { add({ type: 'question', round: r, question: q }); const b = spec.breaks?.find((x) => x.afterPage === n); if (b) pages.push({ type: 'break', title: b.title, note: 'pauzetekst' }); }
    for (let q = 1; q <= spec.perRound; q++) add({ type: 'answer', round: r });
  }
  if (spec.tiebreak) { add({ type: 'tiebreak_question' }); add({ type: 'tiebreak_answer' }); }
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
  const subs = t.steps.filter((s) => s.kind === 'submission');
  ok(subs.length === spec.rounds, `${tag}: precies ${spec.rounds} indienmomenten (nu ${subs.length})`);
  for (let r = 1; r <= spec.rounds; r++) ok(subs.filter((s) => s.roundId === `r${r}`).length === 1, `${tag}: ronde ${r} heeft precies één indienmoment`);
  // every submission directly follows the question block of its round
  ok(t.steps.every((s, i) => s.kind !== 'submission' || (t.steps[i - 1]?.roundId === s.roundId && t.steps[i - 1]?.segment === 'round')), `${tag}: indienmoment staat direct na de vragen van zijn ronde`);
  const tbPages = t.pages.filter((p) => String(p.type).startsWith('tiebreak')).map((p) => p.page as number);
  if (spec.tiebreak) {
    const reveal = t.steps.filter((s) => s.tiebreakReveal);
    ok(reveal.length === 2 && reveal[0].tiebreakReveal === 'question' && reveal[1].tiebreakReveal === 'answer', `${tag}: schiftingsvraag + antwoord staan als paar vooraan de prijsuitreiking`);
    ok(t.steps.findIndex((s) => s.kind === 'ceremony') === t.steps.indexOf(reveal[1]) + 1, `${tag}: antwoord staat vlak voor de prijsuitreiking`);
    const frames = buildFrames(t.steps, t.pc, 4);
    for (const pg of tbPages) ok(frames.filter((f) => f.page === pg).length === 1, `${tag}: schiftingspagina ${pg} verschijnt exact 1x`);
    ok(!t.steps.some((s) => !s.tiebreakReveal && s.kind === 'pdf' && tbPages.some((pg) => (s.page ?? 0) <= pg && (s.endPage ?? 0) >= pg)), `${tag}: schiftingspagina zit in geen enkele gewone stap`);
    ok(tiebreakLeakProblems(t.steps, t.pc).length === 0, `${tag}: geen lek`);
    ok(!t.steps.some((s) => s.kind === 'submission' && s.roundId === 'r1' && t.steps[t.steps.indexOf(s) - 1]?.tiebreakReveal), `${tag}: geen indienmoment na schifting`);
  } else ok(!t.steps.some((s) => s.tiebreakReveal), `${tag}: zonder schiftingsvraag geen schiftingsstappen`);
  ok(t.steps.every((s) => s.kind !== 'pdf' || s.segment !== 'round' || (s.roundId && Number(s.roundId.slice(1)) >= 1)), `${tag}: gewone rondepagina’s horen bij hun ronde`);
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
  ok(t.steps[mid + 1]?.title === 'Ronde 1: thema', 'ronde behoudt haar titel na de pauze');
  const exp = parseJsonText(exportPages(t.steps, t.pdfs, t.rounds, t.pc)); const re = parsePagesJson(exp.value, t.pdfs, 'A', t.rounds);
  ok(re.errors.length === 0, 'export → import zonder fouten: ' + re.errors.join('|'));
  const again = buildTimelineFromSegments(re.segments, OPT);
  const sig = (st: TimelineStep[]) => st.map((s) => `${s.kind}|${s.segment ?? ''}|${s.title}|${s.page ?? ''}-${s.endPage ?? ''}|${s.tiebreakReveal ?? ''}`).join('\n');
  ok(sig(again) === sig(t.steps), 'export → import geeft exact hetzelfde draaiboek (titels, pauzes, schifting)'); if (sig(again) !== sig(t.steps)) { console.log(sig(t.steps)); console.log('---'); console.log(sig(again)); }
}

// ---- 3b: break forms in JSON
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 6 }]; const rounds = [mk(1)];
  const base = [{ page: 1, type: 'intro' }, { page: 2, type: 'round_intro', round: 1 }, { page: 3, type: 'question', round: 1, question: 1 }, { page: 4, type: 'question', round: 1, question: 2 }, { page: 5, type: 'answer', round: 1 }, { page: 6, type: 'outro' }];
  const st = (pages: unknown[]) => { const r = parsePagesJson({ pages }, pdfs, 'A', rounds); return { r, steps: buildTimelineFromSegments(r.segments, { ...OPT, ending: 'none' }) }; };
  const a = st([...base.slice(0, 3), { type: 'break' }, ...base.slice(3)]);
  ok(a.r.errors.length === 0 && a.steps.filter((x) => x.kind === 'pause').length === 1, 'break zonder paginanummer wordt een pauzestap');
  ok(a.steps[a.steps.findIndex((x) => x.kind === 'pause') + 1]?.page === 4, 'pauze staat exact op haar plaats in de lijst');
  ok(a.steps.find((x) => x.kind === 'pause')?.title === 'Pauze' && !a.steps.find((x) => x.kind === 'pause')?.message, 'pauze zonder titel heet “Pauze”');
  ok(a.steps.filter((x) => x.kind === 'submission').length === 1, 'pauze midden in de ronde geeft nog steeds precies één indienmoment');
  const b = st([...base, { type: 'break', title: 'Koffiepauze', after_page: 4 }]);
  ok(b.r.errors.length === 0 && b.steps[b.steps.findIndex((x) => x.title === 'Koffiepauze') - 1]?.endPage === 4 || b.steps.findIndex((x) => x.title === 'Koffiepauze') > 0, 'after_page zet de pauze na die pagina');
  const idx = b.steps.findIndex((x) => x.title === 'Koffiepauze'); const before = b.steps.slice(0, idx).filter((x) => x.kind !== 'submission').pop(); ok(before?.endPage === 4, 'pauze staat direct na pagina 4 (een indienmoment van de ronde mag ertussen)');
  ok(b.steps[idx].message === 'KOFFIEPAUZE', 'beamertekst is standaard de titel in hoofdletters');
  const c = st([...base.slice(0, 2), { type: 'break', title: 'Eerste', message: 'KORTE PAUZE' }, { type: 'break', title: 'Tweede' }, ...base.slice(2)]);
  ok(c.steps.filter((x) => x.kind === 'pause').length === 2 && c.steps.find((x) => x.title === 'Eerste')?.message === 'KORTE PAUZE', 'twee pauzes na elkaar blijven twee aparte pauzes, met eigen beamertekst');
  const d = st([...base.slice(0, 3), { page: 3, type: 'break', title: 'P' }, ...base.slice(3)]);
  ok(d.r.errors.length === 0 && d.r.warnings.some((w) => w.includes('genegeerd')) && d.steps.some((x) => x.kind === 'pdf' && (x.endPage ?? 0) >= 3), 'een "page" bij een pauze botst niet met een echte pagina (wordt genegeerd, met melding)');
  ok(st([...base, { type: 'break', after_page: 99 }]).r.errors.some((e) => e.includes('after_page 99')), 'after_page naar onbestaande pagina geeft een fout');
  ok(parsePagesJson({ pages: [{ type: 'break', title: 5 }] }, pdfs, 'A', rounds).errors.length === 1, 'ongeldige titel bij pauze geeft een fout');
  const re = st(JSON.parse(exportPages(a.steps, pdfs, rounds, () => 6)).pages);
  ok(re.steps.map((x) => `${x.kind}|${x.title}|${x.page ?? ''}`).join() === a.steps.map((x) => `${x.kind}|${x.title}|${x.page ?? ''}`).join(), 'pauze overleeft exporteren en opnieuw importeren');
  const stored = normalizeTimeline(JSON.parse(JSON.stringify(a.steps))); ok(stored.some((x) => x.kind === 'pause' && x.segment === 'break'), 'pauze overleeft opslaan en herladen');
  const back = segmentsFromTimeline(a.steps, new Map()); ok(back.segments.some((x) => x.type === 'break'), 'de indeling-editor leest de pauze terug');
  const manual = segmentsFromTimeline([{ id: 'm', kind: 'pause', title: 'Pauze' }] as TimelineStep[], new Map()); ok(manual.segments.length === 1 && manual.segments[0].type === 'break', 'handmatig gezette pauzes blijven bij heropbouwen behouden');
}

// ---- 4: titles
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 12 }];
  const j = { pages: [{ page: 1, type: 'intro', title: 'KLJ Quiz Ouwegem' }, { page: 2, type: 'slides', title: 'Welkom en spelregels' }, { page: 3, type: 'slides', title: 'Uitleg van de quiz' }, { page: 4, type: 'slides' }, { page: 5, type: 'interlude', title: 'Tussenronde' }, { page: 6, type: 'sponsor', title: 'Met dank aan onze sponsors' }, { page: 7, type: 'outro', title: 'Bedankt voor jullie deelname' }, { page: 8, type: 'break' }, { page: 9, type: 'slides' }, { page: 10, type: 'interlude' }] };
  const r = parsePagesJson(j, pdfs, 'A', [mk(1)]); const st = buildTimelineFromSegments(r.segments, { ...OPT, ending: 'none' });
  const titles = st.map((s) => s.title); console.log(titles.join(' | '));
  ok(titles.includes('KLJ Quiz Ouwegem') && titles.includes('Welkom en spelregels') && titles.includes('Uitleg van de quiz') && titles.includes('Tussenronde') && titles.includes('Met dank aan onze sponsors') && titles.includes('Bedankt voor jullie deelname'), 'eigen titels worden gebruikt voor elk paginatype');
  ok(st.find((s) => s.title === 'Uitleg van de quiz')?.endPage === 4, 'pagina zonder titel sluit aan bij het vorige blok met titel');
  ok(titles.includes('Pauze') && titles.includes('Dia’s') && titles.includes('Tussenpagina'), 'zonder titel blijft de standaardnaam bestaan');
  ok(st.filter((s) => s.title === 'Welkom en spelregels').length === 1 && st.length === 9, 'verschillende titels van hetzelfde type blijven aparte onderdelen');
  const old = parsePagesJson({ pages: [{ page: 1, type: 'intro' }, { page: 2, type: 'slides' }, { page: 3, type: 'slides' }] }, pdfs, 'A', [mk(1)]);
  ok(old.errors.length === 0 && old.segments.length === 2 && old.segments[1].endPage === 3, 'oud JSON zonder titel/break werkt zoals voordien');
  const ex = parsePagesJson(parseJsonText(exportPages(st, pdfs, [mk(1)], () => 12)).value, pdfs, 'A', [mk(1)]);
  ok(buildTimelineFromSegments(ex.segments, { ...OPT, ending: 'none' }).map((s) => s.title).join('|') === titles.join('|'), 'titels blijven bewaard bij exporteren en opnieuw importeren');
}
// invalid / legacy
{ const pdfs = [{ id: 'A', name: 'q.pdf', pages: 10 }]; const rounds = [mk(1), mk(2)];
  ok(parsePagesJson({ pages: [{ page: 1, type: 'intro' }, { page: 1, type: 'slides' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('dubbel')), 'dubbel paginanummer wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 99, type: 'intro' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('bestaat niet')), 'pagina buiten PDF wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 1, type: 'vraag' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('onbekend')), 'onbekend type wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 1, type: 'question', round: 9 }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('ronde 9')), 'onbestaande ronde wordt gemeld');
  ok(parsePagesJson({ pages: [{ page: 1, type: 'intro', title: 5 }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('title')), 'ongeldige titel wordt gemeld');
  ok(parseJsonText('{ "pages": [ }').error?.includes('geen geldige JSON') === true, 'kapotte JSON geeft duidelijke melding');
  const ex = parsePagesJson(parseJsonText(PAGES_EXAMPLE).value, [{ id: 'A', name: 'hoofdquiz.pdf', pages: 12 }], 'A', rounds); ok(ex.errors.length === 0, 'voorbeeldbestand is geldig: ' + ex.errors.join('|'));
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
  ok(reloaded.every((s, i) => s.segment === applied.timeline[i].segment && s.tiebreakReveal === applied.timeline[i].tiebreakReveal && s.pageType === applied.timeline[i].pageType), 'segment, schifting- en paginatype-velden overleven herladen');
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
    { page: 1, type: 'intro', title: 'Start' },
    { type: 'zuipbeker', title: 'Zuipbeker top 3' },
    { type: 'standings', title: 'Tussenstand', mode: 'top3' },
    { type: 'black', title: 'Even weg' },
    { type: 'submission', title: 'Indienen', message: 'NU AUB' },
    { page: 2, type: 'slides', title: 'Einde' },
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
  const st2 = buildTimelineFromSegments(again.segments, { ...OPT, ending: 'none' });
  ok(st2.some((s) => s.kind === 'standings' && s.zuipbeker === true) && st2.some((s) => s.kind === 'black') && st2.some((s) => s.kind === 'submission'), 'schermtypes overleven exporteren en importeren');
  ok(parsePagesJson({ pages: [{ type: 'standings', title: 'T', mode: 'fout' }] }, pdfs, 'A', rounds).errors.some((e) => e.includes('mode')), 'ongeldige tussenstandmodus wordt gemeld');
}
console.log(fails ? `\n${fails} test(s) mislukt` : '\nAlle tests geslaagd'); process.exit(fails ? 1 : 0);
