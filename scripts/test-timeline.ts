// Run: npm run test:logic   (uses tsx)
import assert from 'node:assert/strict';
import { buildFrames, findFrameIndex, nextFrame, previousFrame, cursorAfterRemoval, buildTimelineFromSegments, segmentsFromTimeline, remapTimeline, checkTimeline, stepPageRange, stepLabel, pdfKindLabel, inheritCeremonyState, isZuipbekerStep, isPauseStep, isSubmissionStep, STEP_LABEL } from '../src/lib/timeline';
import type { Team, TimelineStep } from '../src/types';
import { applyDrawMsg, frameKey } from '../src/lib/drawing';
import { applyDrawMsg as applyPresenterDrawMsg, frameKey as presenterFrameKey } from '../src/presenter/lib/drawing';
import type { DrawState } from '../src/lib/drawing';
import { isValidPointsInput, isValidPointsValue } from '../src/lib/pointsInput';
import { rankTeams, tiebreakAnswer, tiebreakWinner, isTiebreakRound, tiebreakDescription } from '../src/lib/tiebreak';
import { encodeSponsors, parseSponsors, sponsorPage, parseStandings, encodeStandings } from '../src/lib/sponsors';
import { encodeDirectOverlay, encodeQuickMessage, isQuickMessage, parseDirectOverlay, presentationMessageText } from '../src/lib/direct';
import { normalizeTimeline } from '../src/lib/normalizeTimeline';
import { resolvePresentationScreenState } from '../src/presenter/presentationState';
import { computeZuipbekerTables, encodeZuipbeker, parseZuipbeker, zuipbekerHasRevealedPlace, zuipbekerRanking, zuipbekerRevealSequence } from '../src/lib/zuipbeker';
import { animationFor, ceremonyConfigForRevealAll, ceremonyConfigOf, ceremonyEvents, encodeCeremony, hasRevealedPlace, ceremonyRevealCountForPreview, shouldShowPrivateTopTwoPreview, hasTiebreakPrize, isLastPlace, parseCeremony, placeWord, prizeFor, revealedPlaces, startPlaceOf, TIEBREAK_PLACE, encodeTiebreakAnnouncement, parseTiebreakAnnouncement, encodeTiebreakCard, parseTiebreakCard } from '../src/lib/ceremony';

const counts: Record<string, number> = { A: 10, B: 4 };
const pc = (id?: string) => (id ? counts[id] : undefined);
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('ok  ', name); };

test('live pauze zonder tekst blijft een pauzescherm; setup-wachtscherm blijft normaal', () => {
  assert.equal(resolvePresentationScreenState('live', 'waiting', '').isMessageScreen, true);
  assert.equal(resolvePresentationScreenState('setup', 'waiting', '').isMessageScreen, false);
});
test('Alles tonen negeert een opgeslagen top-N limiet', () => {
  const saved = ceremonyConfigOf({ ceremonyStart: 1 });
  const all = ceremonyConfigForRevealAll(saved);
  assert.equal(startPlaceOf(8, all), 8);
  assert.deepEqual(ceremonyEvents(8, all), [[8], [7], [6], [5], [4], [3], [1], [2]]);
});

const plan: TimelineStep[] = [
  { id: '1', kind: 'pdf', title: 'Welkom', assetId: 'A', page: 1, endPage: 2 },
  { id: '2', kind: 'pdf', title: 'Ronde 1', assetId: 'A', page: 3, endPage: 5 },
  { id: '3', kind: 'submission', title: 'Indienen' },
  { id: '4', kind: 'standings', title: 'Stand' },
  { id: '5', kind: 'pdf', title: 'Hele B', assetId: 'B', page: 1 }, // no endPage -> whole PDF (4 pages)
];

test('quick screens: marker stripped for parsing and audience text', () => {
  const quickStandings = encodeQuickMessage(encodeStandings('top3'));
  assert.equal(isQuickMessage(quickStandings), true);
  assert.equal(isQuickMessage(encodeStandings('top3')), false);
  assert.equal(parseStandings(quickStandings), 'top3');
  assert.equal(parseStandings(encodeStandings('order')), 'order');
  const quickSponsors = encodeQuickMessage(encodeSponsors({ seconds: 8, start: 2, end: 5 }));
  assert.equal(isQuickMessage(quickSponsors), true);
  assert.deepEqual(parseSponsors(quickSponsors), { seconds: 8, start: 2, end: 5 });
  assert.equal(parseSponsors(quickSponsors) !== null, true);
  assert.equal(presentationMessageText(encodeQuickMessage('PAUZE'), 'PAUZE'), 'PAUZE');
  assert.equal(presentationMessageText(encodeQuickMessage(''), 'NU INDIENEN AUB'), 'NU INDIENEN AUB');
  assert.equal(presentationMessageText(encodeQuickMessage('Eigen tekst'), 'PAUZE'), 'Eigen tekst');
  assert.equal(parseCeremony(encodeQuickMessage(encodeCeremony(0, { start: 0, order: 'winnerFirst' }))), null);
});
test('direct pause payload is decoded for the audience and metadata never leaks', () => {
  const reported = '__klj-direct-v1__:89:pause:step-mxwmbqqy-7i-h5i3:PAUZE%20%C2%B7%20TIEN%20MINUTEN';
  assert.deepEqual(parseDirectOverlay(reported), {
    prevPage: 89, kind: 'pause', stepId: 'step-mxwmbqqy-7i-h5i3', text: 'PAUZE · TIEN MINUTEN',
  });
  assert.equal(presentationMessageText(reported, 'PAUZE'), 'PAUZE · TIEN MINUTEN');
  assert.equal(presentationMessageText('__klj-direct-v1__:kapot', 'PAUZE'), 'PAUZE');
  assert.equal(presentationMessageText('gewone boodschap', 'PAUZE'), 'gewone boodschap');
});
test('Zuipbeker reveal sequence supports both podium orders and smaller teams', () => {
  assert.deepEqual(zuipbekerRevealSequence(3, 'winnerFirst'), [3, 1, 2]);
  assert.deepEqual(zuipbekerRevealSequence(3, 'classic'), [3, 2, 1]);
  assert.deepEqual(zuipbekerRevealSequence(5, 'winnerFirst'), [5, 4, 3, 1, 2]);
  assert.deepEqual(zuipbekerRevealSequence(2, 'winnerFirst'), [1, 2]);
  assert.deepEqual(zuipbekerRevealSequence(2, 'classic'), [2, 1]);
  assert.deepEqual(zuipbekerRevealSequence(1, 'classic'), [1]);
  assert.deepEqual(zuipbekerRevealSequence(3, 'winnerFirst', 'winnerOnly'), [1]);
  assert.deepEqual(zuipbekerRevealSequence(0, 'classic', 'winnerOnly'), []);
});
test('Zuipbeker privévoorbeeld start pas nadat plaats 3 echt onthuld is', () => {
  assert.equal(zuipbekerHasRevealedPlace(0, 3, 3, 'winnerFirst'), false);
  assert.equal(zuipbekerHasRevealedPlace(1, 3, 3, 'winnerFirst'), true);
  assert.equal(zuipbekerHasRevealedPlace(1, 3, 3, 'classic'), true);
  assert.equal(zuipbekerHasRevealedPlace(2, 3, 5, 'classic'), false);
  assert.equal(zuipbekerHasRevealedPlace(3, 3, 5, 'classic'), true);
});
test('Zuipbeker op consumpties rangschikt uitsluitend op aantal, niet op prijs', () => {
  const teams: Team[] = [
    { id: 'a', event_id: 'e', name: 'Alpha', contact_name: '', team_number: 1, table_number: 1 },
    { id: 'b', event_id: 'e', name: 'Bravo', contact_name: '', team_number: 2, table_number: 2 },
    { id: 'c', event_id: 'e', name: 'Charlie', contact_name: '', team_number: 3, table_number: 3 },
  ];
  const data = {
    rankBy: 'drinks' as const,
    tables: {
      '1': { total: 5, largestOrder: 5, orders: 1, drinks: 4 },
      '2': { total: 1000, largestOrder: 1000, orders: 1, drinks: 4 },
      '3': { total: 1, largestOrder: 1, orders: 1, drinks: 5 },
    },
  };
  assert.deepEqual(zuipbekerRanking(teams, data).map((row) => row.name), ['Charlie', 'Alpha', 'Bravo']);
});
test('frames: pdf ranges expand per page, other steps are one frame', () => {
  const f = buildFrames(plan, pc);
  assert.deepEqual(f.map((x) => `${x.stepIndex}:${x.page}`), ['0:1', '0:2', '1:3', '1:4', '1:5', '2:null', '3:null', '4:1', '4:2', '4:3', '4:4']);
});
test('no end page and unknown page count => single page', () => {
  assert.equal(stepPageRange({ id: 'x', kind: 'pdf', title: 't', assetId: 'Z', page: 7 }, pc)?.end, 7);
});
test('end page is capped to the real page count', () => {
  assert.equal(stepPageRange({ id: 'x', kind: 'pdf', title: 't', assetId: 'B', page: 2, endPage: 99 }, pc)?.end, 4);
});
test('next walks page by page, then to the next step', () => {
  const f = buildFrames(plan, pc);
  let i = findFrameIndex(f, 0, 1);
  const seen: string[] = [];
  for (let n = nextFrame(f, i); n; n = nextFrame(f, i)) { i++; seen.push(`${n.stepIndex}:${n.page}`); }
  assert.equal(seen.length, f.length - 1);
  assert.equal(seen[1], '1:3');
});
test('last frame has no next, first frame has no previous', () => {
  const f = buildFrames(plan, pc);
  assert.equal(nextFrame(f, f.length - 1), null);
  assert.equal(previousFrame(f, 0), null);
  assert.equal(previousFrame(f, 2)?.page, 2);
});
test('not started (-1) => frame index -1, next is the first frame', () => {
  const f = buildFrames(plan, pc);
  assert.equal(findFrameIndex(f, -1, 1), -1);
  assert.equal(nextFrame(f, -1)?.stepIndex, 0);
});
test('live page outside the step range snaps to the nearest page', () => {
  const f = buildFrames(plan, pc);
  assert.equal(f[findFrameIndex(f, 1, 9)].page, 5);
  assert.equal(f[findFrameIndex(f, 1, 1)].page, 3);
});
test('cursor after removal', () => {
  assert.equal(cursorAfterRemoval(2, 2, 4), 2);
  assert.equal(cursorAfterRemoval(3, 1, 4), 2);
  assert.equal(cursorAfterRemoval(0, 2, 4), 0);
  assert.equal(cursorAfterRemoval(3, 3, 3), 2);
  assert.equal(cursorAfterRemoval(0, 0, 0), -1);
  assert.equal(cursorAfterRemoval(-1, 0, 3), -1);
});
test('stepLabel: Vraag, Antwoord, Dia en de drie prijsuitreiking-stappen', () => {
  assert.equal(pdfKindLabel('question'), 'Vraag');
  assert.equal(pdfKindLabel('answer'), 'Antwoord');
  assert.equal(pdfKindLabel('slide'), 'Dia');
  assert.equal(pdfKindLabel(undefined), 'Dia');
  assert.equal(stepLabel({ kind: 'pdf', pdfKind: 'question' }), 'Vraag');
  assert.equal(stepLabel({ kind: 'pdf', pdfKind: 'answer' }), 'Antwoord');
  assert.equal(stepLabel({ kind: 'pdf', pdfKind: 'slide' }), 'Dia');
  assert.equal(stepLabel({ kind: 'pdf' }), 'Dia');
  assert.equal(stepLabel({ kind: 'ceremony' }), 'Prijsuitreiking rondes');
  assert.equal(stepLabel({ kind: 'tiebreakCeremony' }), 'Prijsuitreiking schiftingsvraag');
  assert.equal(stepLabel({ kind: 'standings', zuipbeker: true }), 'Prijsuitreiking zuipbeker');
  assert.equal(stepLabel({ kind: 'standings' }), 'Tussenstand');
  assert.equal(stepLabel({ kind: 'submission' }), 'Indienmoment');
  assert.equal(isZuipbekerStep({ id: 'z', kind: 'standings', title: 'z', zuipbeker: true }), true);
  assert.equal(isZuipbekerStep({ id: 'z', kind: 'standings', title: 'z' }), false);
  assert.equal(STEP_LABEL.ceremony, 'Prijsuitreiking rondes');
  assert.equal(STEP_LABEL.tiebreakCeremony, 'Prijsuitreiking schiftingsvraag');
});
test('pauze en indienmoment: zowel PDF-dia als website-scherm', () => {
  assert.equal(isPauseStep({ kind: 'pause' }), true);
  assert.equal(isPauseStep({ kind: 'pdf', pdfKind: 'pause' }), true);
  assert.equal(isPauseStep({ kind: 'pdf', pdfKind: 'submission' }), false);
  assert.equal(isSubmissionStep({ kind: 'submission' }), true);
  assert.equal(isSubmissionStep({ kind: 'pdf', pdfKind: 'submission' }), true);
  assert.equal(isSubmissionStep({ kind: 'pdf', pdfKind: 'pause' }), false);
  const frames = buildFrames([
    { id: 'p1', kind: 'pause', title: 'Pauze 1' },
    { id: 's1', kind: 'submission', title: 'Indienmoment 1', message: 'NU INDIENEN AUB' },
    { id: 'p2', kind: 'pdf', title: 'Pauze 2', assetId: 'B', page: 2, endPage: 2, pdfKind: 'pause' },
    { id: 's2', kind: 'pdf', title: 'Indienmoment 2', assetId: 'B', page: 3, endPage: 3, pdfKind: 'submission' },
  ], pc);
  assert.deepEqual(frames.map((f) => `${f.stepIndex}:${f.page}`), ['0:null', '1:null', '2:2', '3:3']);
});
test('layout: rounds, slides and the ceremony become a full plan', () => {
  const opts = { submissionText: 'NU INDIENEN AUB', ending: 'ceremony' as const };
  const t = buildTimelineFromSegments([
    { id: 'a', type: 'slide', title: 'Welkom', assetId: 'A', startPage: 1, endPage: 2 },
    { id: 'b', type: 'question', title: 'Ronde 1', roundId: 'r1', assetId: 'A', startPage: 3, endPage: 5, submission: true, standings: false },
    { id: 'c', type: 'slide', title: 'Sponsor', assetId: 'A', startPage: 6, endPage: 6 },
    { id: 'd', type: 'question', title: 'Muziek', roundId: 'r2', assetId: 'A', startPage: 7, endPage: 9, submission: true, standings: true },
  ], opts);
  assert.deepEqual(t.map((s) => s.kind), ['pdf', 'pdf', 'submission', 'pdf', 'pdf', 'submission', 'standings', 'ceremony']);
  assert.equal(t[0].pdfKind, 'slide');
  assert.equal(t[1].pdfKind, 'question');
  assert.equal(t[3].segment, 'slide');
  assert.equal(t[3].title, 'Sponsor');
  assert.equal(t[4].page, 7);
  assert.equal(t[4].endPage, 9);
  assert.equal(t[4].pdfKind, 'question');
  assert.equal(t[4].roundId, 'r2');
  assert.equal(t[5].roundId, 'r2');
  assert.equal(t[6].roundId, 'r2');
  assert.equal(t[6].standingsMode, 'order');
  assert.equal(t[7].title, 'Prijsuitreiking rondes');
  assert.equal(new Set(t.map((s) => s.id)).size, t.length);
});
test('layout: rows without a PDF are skipped, bad end page is fixed, other endings work', () => {
  const t = buildTimelineFromSegments([
    { id: 'a', type: 'question', title: 'Leeg', assetId: '', startPage: 1, endPage: 1, submission: true },
    { id: 'b', type: 'question', title: 'Fout', roundId: 'r', assetId: 'A', startPage: 5, endPage: 2 },
  ], { submissionText: '', ending: 'standings' });
  assert.equal(t.length, 2);
  assert.equal(t[0].endPage, 5);
  assert.equal(t[1].kind, 'standings');
  assert.equal(t[1].title, 'Eindstand');
  const none = buildTimelineFromSegments([
    { id: 's', type: 'slide', title: 'Dia', assetId: 'A', startPage: 1, endPage: 1 },
    { id: 'c', type: 'ceremony', title: 'Mijn prijs', assetId: '', startPage: 0, endPage: 0, ceremonyStart: 2, ceremonyOrder: 'classic', prizes: [{ place: 1, prize: 'Beker', animation: 'confetti' }] },
  ], { submissionText: '', ending: 'ceremony' });
  assert.deepEqual(none.map((s) => s.kind), ['pdf', 'ceremony']); // an explicit ceremony row is not doubled by the ending
  assert.equal(none[1].ceremonyStart, 2);
  assert.equal(none[1].ceremonyOrder, 'classic');
  assert.deepEqual(none[1].ceremonyPrizes, [{ place: 1, prize: 'Beker', animation: 'confetti' }]);
});
test('layout round-trips: plan -> segments -> plan', () => {
  const opts = { submissionText: 'KLAAR!', ending: 'ceremony' as const };
  const segs = [
    { id: 'a', type: 'slide' as const, title: 'Bar Jef', assetId: 'A', startPage: 1, endPage: 1 },
    { id: 'b', type: 'question' as const, title: 'Muziek', roundId: 'r2', assetId: 'A', startPage: 2, endPage: 4, submission: true, standings: true, standingsMode: 'top3' as const },
  ];
  const built = buildTimelineFromSegments(segs, opts);
  const back = segmentsFromTimeline(built, new Map([['r2', 'Ronde 2']]));
  assert.equal(back.segments.length, 3);
  assert.equal(back.segments[0].type, 'slide');
  assert.equal(back.segments[1].type, 'question');
  assert.equal(back.segments[1].startPage, 2);
  assert.equal(back.segments[1].endPage, 4);
  assert.equal(back.segments[1].roundId, 'r2');
  assert.equal(back.segments[1].submission, true);
  assert.equal(back.segments[1].standings, true);
  assert.equal(back.segments[1].standingsMode, 'top3');
  assert.equal(back.segments[2].type, 'ceremony');
  assert.equal(back.ending, 'ceremony');
  assert.equal(back.submissionText, 'KLAAR!');
  const again = buildTimelineFromSegments(back.segments, { submissionText: back.submissionText, ending: back.ending });
  const sig = (st: TimelineStep[]) => st.map((s) => `${s.kind}|${s.title}|${s.page ?? ''}-${s.endPage ?? ''}|${s.standingsMode ?? ''}`).join('\n');
  assert.equal(sig(again), sig(built));
});
test('zuipbeker reveal order supports winner-first and classic podium order', () => {
  const rows = [{ table: 1, name: 'A', total: 3, largestOrder: 3, orders: 1, drinks: 1 }, { table: 2, name: 'B', total: 2, largestOrder: 2, orders: 1, drinks: 1 }, { table: 3, name: 'C', total: 1, largestOrder: 1, orders: 1, drinks: 1 }];
  const winnerFirst = parseZuipbeker(encodeZuipbeker({ title: 'Zuipbeker', rows, reveal: 2, revealOrder: 'winnerFirst' }));
  const classic = parseZuipbeker(encodeZuipbeker({ title: 'Zuipbeker', rows, reveal: 2, revealOrder: 'classic' }));
  assert.equal(winnerFirst?.revealOrder, 'winnerFirst');
  assert.equal(classic?.revealOrder, 'classic');
  assert.equal(parseZuipbeker(encodeZuipbeker({ title: 'oud', rows }))?.revealOrder, 'winnerFirst');
});
test('ceremony frames: title + one frame per reveal + full ranking; navigation finds them', () => {
  const all: TimelineStep[] = [{ id: 'c', kind: 'ceremony', title: 'Prijs' }];
  assert.equal(buildFrames(all, pc, 8).length, 11); // title + places + empty podium intro + full ranking
  const top5: TimelineStep[] = [{ id: 'c', kind: 'ceremony', title: 'Prijs', ceremonyStart: 5 }];
  const f = buildFrames(top5, pc, 8);
  assert.deepEqual(f.map((x) => x.reveal), [0, 1, 2, 2, 3, 4, 5, 6]);
  assert.equal(f.find((x) => x.podiumIntro)?.reveal, 2);
  assert.equal(findFrameIndex(f, 0, f.find((x) => x.podiumIntro)!.cursor!), f.findIndex((x) => x.podiumIntro));
  assert.equal(f[findFrameIndex(f, 0, 3)].reveal, 2);
  assert.equal(f.at(-1)?.finalRanking, true);
  assert.equal(buildFrames([{ id: 'c', kind: 'ceremony', title: 'P', ceremonyPlaces: 5 }], pc, 8).length, 8); // older plans (top 5) + empty podium intro + full ranking
  assert.equal(buildFrames(top5, pc, 3).length, 5); // title, 3 podium reveals, full ranking
});
test('ceremony order: from the last place up, after 3 straight to the winner, then 2', () => {
  const w = { start: 0, order: 'winnerFirst' as const };
  assert.deepEqual(ceremonyEvents(8, w), [[8], [7], [6], [5], [4], [3], [1], [2]]);
  assert.deepEqual(ceremonyEvents(8, { start: 5, order: 'winnerFirst' }), [[5], [4], [3], [1], [2]]);
  assert.deepEqual(ceremonyEvents(8, { start: 5, order: 'classic' }), [[5], [4], [3], [2], [1]]);
  assert.deepEqual(ceremonyEvents(3, { start: 10, order: 'winnerFirst' }), [[3], [1], [2]]); // start beyond the team count
  assert.deepEqual(ceremonyEvents(3, { start: 0, order: 'winnerFirst' }), [[3], [1], [2]]);
  assert.deepEqual(ceremonyEvents(2, w), [[1], [2]]);
  assert.deepEqual(ceremonyEvents(1, w), [[1]]);
  assert.deepEqual(revealedPlaces(ceremonyEvents(8, w), 7), [8, 7, 6, 5, 4, 3, 1]);
  assert.equal(startPlaceOf(8, w), 8); assert.equal(startPlaceOf(8, { start: 5, order: 'classic' }), 5);
});
test('prizes: any place, "last place" prize follows whoever is last, light animation without prize', () => {
  const prizes = [{ place: 1, prize: ' Geschenkmand ', animation: 'fireworks' as const }, { place: 7, prize: 'Pizza', animation: 'shine' as const }, { place: 0, prize: 'Lege fles', animation: 'spotlight' as const }];
  assert.equal(prizeFor(prizes, 1, 10).prize, 'Geschenkmand'); assert.equal(prizeFor(prizes, 7, 10).hasPrize, true);
  assert.equal(prizeFor(prizes, 10, 10).prize, 'Lege fles'); assert.equal(prizeFor(prizes, 9, 10).hasPrize, false);
  assert.equal(prizeFor(prizes, 8, 8).prize, 'Lege fles'); // 8 teams: place 8 is last
  assert.equal(animationFor(prizes, 1, 10), 'fireworks'); assert.equal(animationFor(prizes, 10, 10), 'spotlight');
  assert.equal(animationFor(prizes, 9, 10), 'pop'); assert.equal(animationFor([], 1, 10), 'confetti'); assert.equal(animationFor(undefined, 4, 10), 'pop');
  assert.equal(isLastPlace(10, 10), true); assert.equal(isLastPlace(1, 1), false); assert.equal(placeWord(1, 8), 'de winnaar'); assert.equal(placeWord(8, 8), 'de laatste plaats'); assert.equal(placeWord(5, 8), 'plaats 5');
  assert.equal(placeWord(TIEBREAK_PLACE, 3), 'de schiftingsvraag');
});
test('ceremony config (older plans) and message encoding', () => {
  assert.deepEqual(ceremonyConfigOf({ ceremonySecondApart: true }), { start: 0, order: 'classic' });
  assert.deepEqual(ceremonyConfigOf({ ceremonyPlaces: 5 }), { start: 5, order: 'winnerFirst' });
  assert.deepEqual(ceremonyConfigOf({ ceremonyStart: 12 }), { start: 12, order: 'winnerFirst' });
  const cfg = { start: 10, order: 'classic' as const };
  assert.deepEqual(parseCeremony(encodeCeremony(2, cfg)), { k: 2, cfg, podiumIntro: false });
  assert.deepEqual(parseCeremony(encodeCeremony(2, cfg, true)), { k: 2, cfg, podiumIntro: true });
  assert.equal(parseCeremony('PAUZE'), null); assert.equal(parseCeremony('podium:1:5:1:0'), null);
  assert.equal(parseCeremony(encodeTiebreakCard()), null);
});
test('copying a quiz remaps files/rounds and drops live state', () => {
  const src: TimelineStep[] = [{ id: 's1', kind: 'pdf', title: 'R1', assetId: 'oldA', roundId: 'oldR', page: 1, endPage: 3 }, { id: 's2', kind: 'submission', title: 'In', roundId: 'oldR', receivedTeamIds: ['t1'] }, { id: 's3', kind: 'standings', title: 'S', roundId: 'oldR' }];
  const out = remapTimeline(src, new Map([['oldA', 'newA']]), new Map([['oldR', 'newR']]));
  assert.equal(out[0].assetId, 'newA'); assert.equal(out[0].roundId, 'newR');
  assert.equal(out[1].receivedTeamIds, undefined); assert.equal(out[2].roundId, 'newR');
  const missing = remapTimeline([{ id: 'x', kind: 'pdf', title: 'Weg', assetId: 'gone', roundId: 'gone', page: 1 }], new Map(), new Map());
  assert.ok(!('assetId' in missing[0])); assert.ok(!('roundId' in missing[0]));
});
test('checkTimeline finds missing files and pages that do not exist', () => {
  const problems = checkTimeline([
    { id: '1', kind: 'pdf', title: 'A', page: 1 },
    { id: '2', kind: 'pdf', title: 'B', assetId: 'B', page: 9 },
    { id: '4', kind: 'pdf', title: 'D', assetId: 'A', page: 1 },
  ], (id) => (id === 'A' ? null : id === 'B' ? null : 'bestand ontbreekt'), pc);
  assert.deepEqual(problems.map((p) => p.stepIndex), [0, 1]);
});
test('drawing: points append to a stroke, new page resets, undo/clear work', () => {
  let st: DrawState = { key: '', strokes: [] };
  st = applyDrawMsg(st, { t: 'pts', key: 'a:1', id: 's1', color: '#f00', w: 0.006, pts: [[0.1, 0.1]] });
  st = applyDrawMsg(st, { t: 'pts', key: 'a:1', id: 's1', color: '#f00', w: 0.006, pts: [[0.2, 0.2], [0.3, 0.3]] });
  assert.equal(st.strokes.length, 1); assert.equal(st.strokes[0].pts.length, 3);
  st = applyDrawMsg(st, { t: 'pts', key: 'a:1', id: 's2', color: '#00f', w: 0.006, pts: [[0.5, 0.5]] });
  assert.equal(st.strokes.length, 2);
  st = applyDrawMsg(st, { t: 'undo', key: 'a:1' }); assert.equal(st.strokes.length, 1);
  st = applyDrawMsg(st, { t: 'pts', key: 'a:2', id: 's3', color: '#000', w: 0.006, pts: [[0, 0]] });
  assert.equal(st.key, 'a:2'); assert.equal(st.strokes.length, 1);
  st = applyDrawMsg(st, { t: 'clear', key: 'a:2' }); assert.equal(st.strokes.length, 0);
  st = applyDrawMsg(st, { t: 'sync', key: 'a:2', strokes: [{ id: 'x', color: '#000', w: 0.01, pts: [[0, 0], [1, 1]] }] }); assert.equal(st.strokes[0].pts.length, 2);
  const beforeSponsorMessage = st;
  st = applyDrawMsg(st, { t: 'sponsor-page', page: 4 });
  assert.equal(st, beforeSponsorMessage); // sponsor updates must never clear or alter drawing state
  assert.equal(applyPresenterDrawMsg(beforeSponsorMessage, { t: 'sponsor-page', page: 4 }), beforeSponsorMessage);
  assert.equal(presenterFrameKey('abc', 3), frameKey('abc', 3));
});
test('frameKey normalises the page like host and beamer both expect', () => {
  assert.equal(frameKey('abc', 3), 'abc:3'); assert.equal(frameKey('abc', '3'), 'abc:3'); assert.equal(frameKey('abc', undefined), 'abc:1'); assert.equal(frameKey(null, 3), '');
});
test('tiebreak: points decide first, equal points → closest guess wins, round never counts as points', () => {
  const teams = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }];
  const rounds = [{ id: 'r1', description: '' }, { id: 'tb', description: tiebreakDescription('1500') }];
  const scores = [
    { team_id: 'a', round_id: 'r1', points: 10 }, { team_id: 'b', round_id: 'r1', points: 10 }, { team_id: 'c', round_id: 'r1', points: 12 }, { team_id: 'd', round_id: 'r1', points: 10 },
    { team_id: 'a', round_id: 'tb', points: 1000 }, { team_id: 'b', round_id: 'tb', points: 1600 }, { team_id: 'c', round_id: 'tb', points: 5 },
  ];
  const r = rankTeams(teams, scores, rounds);
  assert.deepEqual(r.map((x) => x.team.id), ['c', 'b', 'a', 'd']); // c has 12; b (100 off) beats a (500 off); d has no guess → last of the tied
  assert.equal(r[0].total, 12); assert.equal(r[1].tied, true); assert.equal(r[0].tied, false);
  assert.equal(isTiebreakRound(rounds[1]), true); assert.equal(isTiebreakRound(rounds[0]), false);
  assert.equal(tiebreakAnswer({ description: 'schifting:1.234,5' }), null); assert.equal(tiebreakAnswer({ description: 'schifting: 12,5' }), 12.5); assert.equal(tiebreakAnswer({ description: 'schifting:' }), null);
  assert.equal(rankTeams(teams, [], [{ id: 'r1' }]).length, 4); // no tiebreak round at all
});
test('sponsor message and standings mode encoding', () => {
  assert.deepEqual(parseSponsors(encodeSponsors({ seconds: 8, start: 2, end: 5 })), { seconds: 8, start: 2, end: 5 });
  assert.equal(parseSponsors('PAUZE'), null); assert.equal(parseSponsors(encodeSponsors({ seconds: 0, start: 3, end: 1 }))?.seconds, 2);
  const c = { seconds: 8, start: 2, end: 4 };
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => sponsorPage(c, i)), [2, 3, 4, 2, 3]);
  assert.equal(parseStandings(encodeStandings('top3')), 'top3'); assert.equal(parseStandings(''), 'full'); assert.equal(parseStandings('standings:bogus'), 'full');
});
test('direct gekozen pauze/indienmoment: tijdelijke weergave bewaart de draaiboekpagina', () => {
  const msg = encodeDirectOverlay({ prevPage: 7, kind: 'pause', stepId: 'step:pauze 1', text: 'Even pauze: 10 min' });
  assert.deepEqual(parseDirectOverlay(msg), { prevPage: 7, kind: 'pause', stepId: 'step:pauze 1', text: 'Even pauze: 10 min' });
  assert.equal(presentationMessageText(msg, 'PAUZE'), 'Even pauze: 10 min');
  assert.equal(presentationMessageText('PAUZE', 'PAUZE'), 'PAUZE');
  assert.equal(parseDirectOverlay('PAUZE'), null);
  assert.equal(parseSponsors(msg), null);
  assert.equal(parseStandings(msg), 'full');
  const generic = encodeDirectOverlay({ prevPage: 1, kind: 'submission', text: 'NU INDIENEN AUB' });
  assert.equal(parseDirectOverlay(generic)?.stepId, undefined);
  assert.equal(presentationMessageText(generic, 'NU INDIENEN AUB'), 'NU INDIENEN AUB');
});
test('checkTimeline: end page beyond the PDF is reported (pdf, sponsors)', () => {
  const ok = () => null;
  const count = (id: string) => (id === 'A' ? 5 : undefined);
  const problems = checkTimeline([
    { id: '1', kind: 'pdf', title: 'P', assetId: 'A', page: 2, endPage: 9 },
    { id: '2', kind: 'sponsors', title: 'S', assetId: 'A', page: 1, endPage: 6 },
    { id: '4', kind: 'pdf', title: 'ok', assetId: 'A', page: 1, endPage: 5 },
  ], ok, count);
  assert.deepEqual(problems.map((p) => p.stepIndex), [0, 1]);
});
test('points input: 0..999999,99 with at most two decimals', () => {
  for (const v of ['0', '10', '7,5', '7.25', '999999.99']) assert.equal(isValidPointsInput(v), true, v);
  for (const v of ['', '-1', '1.234', '1000000', 'abc', '1e3']) assert.equal(isValidPointsInput(v), false, v);
  assert.equal(isValidPointsValue(1000000), false);
  assert.equal(isValidPointsValue(7.5), true);
  assert.equal(tiebreakAnswer({ description: 'schifting:-5' }), null);
});

test('de drie prijsuitreiking-stappen staan los in het draaiboek en bewegen vrij', () => {
  // 1. rondes: title + places 3, winner, 2 + a full-ranking frame.
  const ceremony: TimelineStep = { id: 'c', kind: 'ceremony', title: 'Prijsuitreiking rondes', ceremonyPrizes: [{ place: 1, prize: 'Beker', animation: 'pop' }] };
  const ceremonyFrames = buildFrames([ceremony], pc, 3);
  assert.deepEqual(ceremonyFrames.map((f) => f.reveal), [0, 1, 2, 3, 4]);
  assert.equal(ceremonyFrames.at(-1)?.finalRanking, true);
  // 2. schiftingsvraag: announcement screen followed by the winner card (place -1 prize)
  const tb: TimelineStep = { id: 't', kind: 'tiebreakCeremony', title: 'Prijsuitreiking schiftingsvraag', ceremonyPrizes: [{ place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'confetti' }] };
  const tf = buildFrames([tb], pc, 8);
  assert.equal(tf.length, 2);
  assert.deepEqual(tf.map((frame) => frame.reveal), [0, 1]);
  assert.equal(findFrameIndex(tf, 0, 1), 0);
  assert.equal(findFrameIndex(tf, 0, 2), 1);
  // 3. zuipbeker: title + third + second + winner (4 frames for >= 3 teams)
  const z: TimelineStep = { id: 'z', kind: 'standings', title: 'Prijsuitreiking zuipbeker', zuipbeker: true };
  assert.deepEqual(buildFrames([z], pc, 8).map((f) => f.reveal), [0, 1, 2, 3]);
  // Free order, no placement settings: just the timeline order.
  const order = [z, ceremony, tb];
  const frames = buildFrames(order, pc, 3);
  assert.deepEqual(frames.map((f) => `${f.stepIndex}:${f.reveal ?? '-'}${f.finalRanking ? ':ranking' : ''}`), ['0:0', '0:1', '0:2', '0:3', '1:0', '1:1', '1:2', '1:3', '1:4:ranking', '2:0', '2:1']);
});
test('privé Top 2 start bij plaats 3 maar verdwijnt zodra de volgende preview de volledige ranking toont', () => {
  const events = ceremonyEvents(5, { start: 0, order: 'winnerFirst' });
  assert.equal(hasRevealedPlace(events, 2, 3), false); // plaats 5 en 4 zijn getoond
  assert.equal(hasRevealedPlace(events, 3, 3), true);  // plaats 3 is net getoond
  assert.equal(hasRevealedPlace(events, events.length, 3), true); // plaats 3 blijft onthuld in de uitslag
  const frames = buildFrames([{ id: 'c', kind: 'ceremony', title: 'Prijs' }], pc, 5);
  const beforeRanking = frames.find((frame) => frame.reveal === events.length)!;
  const fullRanking = frames.find((frame) => frame.finalRanking)!;
  assert.equal(shouldShowPrivateTopTwoPreview(true, 0, beforeRanking), true);
  assert.equal(shouldShowPrivateTopTwoPreview(true, 0, fullRanking), false);
  assert.equal(shouldShowPrivateTopTwoPreview(true, 0, { stepIndex: 1 }), false);

  // Een tijdelijke overlay overschrijft het podiumbericht; de actieve frame-teller blijft leidend.
  assert.equal(ceremonyRevealCountForPreview(null, true, 2), 2);
  assert.equal(ceremonyRevealCountForPreview(null, true, 3), 3);
  assert.equal(ceremonyRevealCountForPreview(2, false, 3), 2);
  assert.equal(hasRevealedPlace(events, ceremonyRevealCountForPreview(null, true, 2)!, 3), false);
  assert.equal(hasRevealedPlace(events, ceremonyRevealCountForPreview(null, true, 3)!, 3), true);
});
test('schiftingsvraag: eerst aankondiging, daarna winnaar-kaart', () => {
  assert.equal(encodeTiebreakAnnouncement(), 'schifting:aankondiging');
  assert.equal(parseTiebreakAnnouncement(encodeTiebreakAnnouncement()), true);
  assert.equal(parseTiebreakAnnouncement(encodeTiebreakCard()), false);
  assert.equal(encodeTiebreakCard(), 'schifting:kaart');
  assert.equal(parseTiebreakCard(encodeTiebreakCard()), true);
  assert.equal(parseTiebreakCard('schifting:1'), true); // older message
  assert.equal(parseTiebreakCard('schifting:0'), false);
  assert.equal(parseTiebreakCard('podium:2:0:1:w'), false);
  assert.equal(parseTiebreakCard(undefined), false);
  const frames = buildFrames([{ id: 'tb', kind: 'tiebreakCeremony', title: 'Schiftingsvraag' }], pc);
  assert.deepEqual(frames.map((frame) => frame.reveal), [0, 1]);
  assert.equal(findFrameIndex(frames, 0, 1), 0);
  assert.equal(findFrameIndex(frames, 0, 2), 1);
});
test('tiebreak prize is its own prize (-1), not a place in the ceremony', () => {
  const prizes = [{ place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'pop' as const }];
  assert.equal(prizeFor(prizes, TIEBREAK_PLACE).prize, 'Extra consumptie');
  assert.equal(prizeFor(prizes, 1, 3).prize, ''); // the ceremony never reveals the tiebreak prize as a place
  assert.equal(hasTiebreakPrize([{ place: 1, prize: 'Beker', animation: 'pop' }]), false);
  assert.equal(hasTiebreakPrize(prizes), true);
  assert.equal(hasTiebreakPrize([{ place: TIEBREAK_PLACE, prize: '', animation: 'pop' }]), true);
});
test('inheritCeremonyState: prijzen en instellingen blijven bij heropbouwen', () => {
  const old: TimelineStep[] = [
    { id: 'old-c', kind: 'ceremony', title: 'Prijs', ceremonyStart: 4, ceremonyOrder: 'classic', ceremonyPrizes: [{ place: 1, prize: 'Beker', animation: 'fireworks' }] },
    { id: 'old-t', kind: 'tiebreakCeremony', title: 'Schifting', ceremonyPrizes: [{ place: TIEBREAK_PLACE, prize: 'Extra', animation: 'shine' }] },
  ];
  const fresh: TimelineStep[] = [
    { id: 'c', kind: 'ceremony', title: 'Nieuw', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] },
    { id: 't', kind: 'tiebreakCeremony', title: 'Nieuw', ceremonyPrizes: [] },
  ];
  const merged = inheritCeremonyState(fresh, old);
  assert.equal(merged[0].ceremonyStart, 4);
  assert.equal(merged[0].ceremonyOrder, 'classic');
  assert.deepEqual(merged[0].ceremonyPrizes, old[0].ceremonyPrizes);
  assert.deepEqual(merged[1].ceremonyPrizes, old[1].ceremonyPrizes);
  // Explicit new prizes/config win.
  const custom: TimelineStep[] = [
    { id: 'c', kind: 'ceremony', title: 'Nieuw', ceremonyStart: 2, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [{ place: 2, prize: 'Zilver', animation: 'pop' }] },
    { id: 't', kind: 'tiebreakCeremony', title: 'Nieuw', ceremonyPrizes: [{ place: TIEBREAK_PLACE, prize: 'Anders', animation: 'pop' }] },
  ];
  assert.deepEqual(inheritCeremonyState(custom, old), custom);
  // No old ceremony: nothing changes.
  assert.deepEqual(inheritCeremonyState(fresh, []), fresh);
});

test('normalizeTimeline: oude schiftingsprijs verhuist naar een eigen tiebreakCeremony-stap', () => {
  const steps = normalizeTimeline([{
    id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyStart: 5, ceremonyOrder: 'classic', ceremonyPrizes: [
      { place: 1, prize: 'Beker', animation: 'pop' },
      { place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'confetti' },
    ],
  }]);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[0].ceremonyPrizes, [{ place: 1, prize: 'Beker', animation: 'pop' }]);
  assert.equal(steps[0].ceremonyStart, 5);
  assert.equal(steps[0].ceremonyOrder, 'classic');
  assert.equal(steps[1].id, 'c-schifting');
  assert.equal(steps[1].kind, 'tiebreakCeremony');
  assert.equal(steps[1].segment, 'tiebreakCeremony');
  assert.equal(steps[1].title, 'Prijsuitreiking schiftingsvraag');
  assert.deepEqual(steps[1].ceremonyPrizes, [{ place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'confetti' }]);
  // Bogus places are dropped.
  const bogus = normalizeTimeline([{ id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyPrizes: [{ place: -2, prize: 'x', animation: 'pop' }] }]);
  assert.equal(bogus.length, 1);
  assert.equal(bogus[0].ceremonyPrizes?.length, 0);
  // No tiebreak prize: nothing moves.
  const plain = normalizeTimeline([{ id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyPrizes: [{ place: 1, prize: 'Beker', animation: 'pop' }] }]);
  assert.equal(plain.length, 1);
});
test('normalizeTimeline: bestaande tiebreakCeremony-stap wordt samengevoegd, niet gedupliceerd', () => {
  // Existing tiebreak step before the ceremony.
  const before = normalizeTimeline([
    { id: 't', kind: 'tiebreakCeremony', title: 'Schifting', ceremonyPrizes: [{ place: TIEBREAK_PLACE, prize: 'Oud', animation: 'pop' }] },
    { id: 'c', kind: 'ceremony', title: 'Prijs', ceremonyPrizes: [{ place: 1, prize: 'Beker', animation: 'pop' }, { place: TIEBREAK_PLACE, prize: 'Nieuw', animation: 'shine' }] },
  ]);
  assert.deepEqual(before.map((s) => s.kind), ['tiebreakCeremony', 'ceremony']);
  assert.deepEqual(before[0].ceremonyPrizes, [{ place: TIEBREAK_PLACE, prize: 'Oud', animation: 'pop' }]);
  assert.deepEqual(before[1].ceremonyPrizes, [{ place: 1, prize: 'Beker', animation: 'pop' }]);
  // Existing tiebreak step after the ceremony (the usual order).
  const after = normalizeTimeline([
    { id: 'c', kind: 'ceremony', title: 'Prijs', ceremonyPrizes: [{ place: 1, prize: 'Beker', animation: 'pop' }, { place: TIEBREAK_PLACE, prize: 'Nieuw', animation: 'shine' }] },
    { id: 't', kind: 'tiebreakCeremony', title: 'Schifting', ceremonyPrizes: [{ place: TIEBREAK_PLACE, prize: 'Oud', animation: 'pop' }] },
  ]);
  assert.deepEqual(after.map((s) => s.kind), ['ceremony', 'tiebreakCeremony']);
  assert.deepEqual(after[0].ceremonyPrizes, [{ place: 1, prize: 'Beker', animation: 'pop' }]);
  assert.deepEqual(after[1].ceremonyPrizes, [{ place: TIEBREAK_PLACE, prize: 'Oud', animation: 'pop' }]);
  // Existing step without a prize receives the old prize.
  const empty = normalizeTimeline([
    { id: 'c', kind: 'ceremony', title: 'Prijs', ceremonyPrizes: [{ place: TIEBREAK_PLACE, prize: 'Nieuw', animation: 'shine' }] },
    { id: 't', kind: 'tiebreakCeremony', title: 'Schifting' },
  ]);
  assert.deepEqual(empty.map((s) => s.kind), ['ceremony', 'tiebreakCeremony']);
  assert.deepEqual(empty[1].ceremonyPrizes, [{ place: TIEBREAK_PLACE, prize: 'Nieuw', animation: 'shine' }]);
});
test('normalizeTimeline: oude tiebreakReveal-pagina’s worden gewone Vraag/Antwoord-rijen', () => {
  const steps = normalizeTimeline([
    { id: 'q', kind: 'pdf', title: 'Schifting', assetId: 'A', page: 1, tiebreakReveal: 'question' },
    { id: 'a', kind: 'pdf', title: 'Antwoord', assetId: 'A', page: 2, tiebreakReveal: 'answer' },
    { id: 's', kind: 'pdf', title: 'Dia', assetId: 'A', page: 3, segment: 'slides' },
    { id: 'r', kind: 'pdf', title: 'Vraag', assetId: 'A', page: 4, segment: 'round' },
    { id: 'x', kind: 'pdf', title: 'Antwoorden', assetId: 'A', page: 5, segment: 'answers' },
    { id: 'n', kind: 'pdf', title: 'Nieuw', assetId: 'A', page: 6, pdfKind: 'question', segment: 'question' },
  ]);
  assert.deepEqual(steps.map((s) => s.pdfKind), ['question', 'answer', 'slide', 'question', 'answer', 'question']);
  assert.deepEqual(steps.map((s) => s.segment), ['question', 'answer', 'slide', 'question', 'answer', 'question']);
  assert.ok(steps.every((s) => !('tiebreakReveal' in s)));
});
test('normalizeTimeline: oude plaatsingsvelden vallen weg, de zuipbekerstap blijft', () => {
  const steps = normalizeTimeline([
    { id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyTiebreak: 'after', ceremonyZuipbeker: 'before' },
    { id: 'z', kind: 'standings', title: 'Zuipbeker', zuipbeker: true },
  ]);
  assert.equal(steps.length, 2);
  assert.equal(steps[0].kind, 'ceremony');
  assert.equal('ceremonyTiebreak' in steps[0], false);
  assert.equal('ceremonyZuipbeker' in steps[0], false);
  assert.equal(steps[1].zuipbeker, true);
  assert.equal(steps[1].kind, 'standings');
});
test('layout: zuipbeker als gewone stap overleeft bouwen -> segmenten -> bouwen', () => {
  const built = buildTimelineFromSegments([
    { id: 'a', type: 'slide', title: 'Welkom', assetId: 'A', startPage: 1, endPage: 1 },
    { id: 'z', type: 'zuipbeker', title: 'Zuipbeker', assetId: '', startPage: 0, endPage: 0 },
  ], { submissionText: 'KLAAR', ending: 'ceremony' });
  assert.deepEqual(built.map((s) => s.kind), ['pdf', 'standings', 'ceremony']);
  assert.equal(isZuipbekerStep(built[1]), true);
  assert.equal(built[1].title, 'Zuipbeker');
  const back = segmentsFromTimeline(built, new Map());
  assert.deepEqual(back.segments.map((s) => s.type), ['slide', 'zuipbeker', 'ceremony']);
  assert.equal(back.ending, 'ceremony');
  assert.ok(!('ceremonyZuipbeker' in back));
  const again = buildTimelineFromSegments(back.segments, { submissionText: back.submissionText, ending: back.ending });
  assert.deepEqual(again.map((s) => s.kind), ['pdf', 'standings', 'ceremony']);
  assert.equal(isZuipbekerStep(again[1]), true);
  assert.equal(again.filter((s) => s.kind === 'standings' && s.zuipbeker).length, 1);
});

test('tiebreak winner is the closest guess, independent of points', () => {
  const teams = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
  const rounds = [{ id: 'r', description: tiebreakDescription('100') }];
  const scores = [
    { team_id: 'a', round_id: 'r', points: 10 },
    { team_id: 'b', round_id: 'r', points: 98 },
    { team_id: 'c', round_id: 'r', points: 140 },
  ];
  const ranked = rankTeams(teams, scores, rounds);
  assert.equal(tiebreakWinner(ranked)?.team.id, 'b');
  assert.equal(tiebreakWinner(rankTeams(teams, [], [])), null);
});

test('zuipbeker: geannuleerde bestellingen tellen nooit mee', () => {
  const orders = [
    { id: '1', table_name: 'Tafel 3', status: 'completed', group_id: 'g1', items: [{ product_id: 'p', price: 2, qty: 2, station: 'drink' }] },
    { id: '2', table_name: 'Tafel 3', status: 'cancelled', group_id: 'g2', items: [{ product_id: 'p', price: 9, qty: 1, station: 'drink' }] },
    { id: '3', table_name: 'Tafel 3', status: 'geannuleerd', group_id: 'g3', items: [{ product_id: 'p', price: 9, qty: 1, station: 'drink' }] },
    { id: '4', table_name: 'Tafel 4', status: 'void', group_id: 'g4', items: [{ product_id: 'p', price: 9, qty: 1, station: 'drink' }] },
  ];
  const tables = computeZuipbekerTables(orders, ['p']);
  assert.equal(tables['3'].total, 4);
  assert.equal(tables['3'].drinks, 2);
  assert.equal(tables['3'].orders, 1);
  assert.equal(tables['4'], undefined);
});

test('zuipbeker: niets aangevinkt betekent niets meetellen', () => {
  const orders = [
    { id: '1', table_name: 'Tafel 3', status: 'completed', group_id: 'g1', items: [{ product_id: 'cola', price: 2, qty: 3, station: 'drink' }] },
  ];
  assert.equal(computeZuipbekerTables(orders, [])['3'], undefined);
  assert.equal(computeZuipbekerTables(orders)['3'].total, 6);
  assert.equal(computeZuipbekerTables(orders)['3'].drinks, 3);
});

test('zuipbeker: consumpties tellen de aantallen van de aangevinkte dranken', () => {
  const orders = [
    { id: '1', table_name: 'Tafel 1', status: 'completed', group_id: 'g1', items: [
      { product_id: 'cola', price: 2.5, qty: 3, station: 'drink' },
      { product_id: 'bier', price: 2, qty: 2, station: 'drink' },
      { product_id: 'water', price: 0, qty: 1, station: 'drink' },
      { product_id: 'burger', price: 8, qty: 4, station: 'food' },
    ] },
    { id: '2', table_name: 'Tafel 2', status: 'completed', group_id: 'g2', items: [{ product_id: 'bier', price: 2, qty: 5, station: 'drink' }] },
  ];
  const all = computeZuipbekerTables(orders);
  assert.equal(all['1'].drinks, 6);
  assert.equal(all['1'].total, 11.5);
  assert.equal(all['2'].drinks, 5);
  const onlyBeer = computeZuipbekerTables(orders, ['bier']);
  assert.equal(onlyBeer['1'].drinks, 2);
  assert.equal(onlyBeer['1'].total, 4);
  assert.equal(onlyBeer['1'].orders, 1);
});

test('zuipbeker: rangschikking kiest tussen meeste geld en aantal consumpties', () => {
  const teams: Team[] = [
    { id: 'a', event_id: 'e', name: 'Team A', contact_name: '', team_number: 1, table_number: 1 },
    { id: 'b', event_id: 'e', name: 'Team B', contact_name: '', team_number: 2, table_number: 2 },
    { id: 'c', event_id: 'e', name: 'Team C', contact_name: '', team_number: 3, table_number: 3 },
    { id: 'd', event_id: 'e', name: 'Team D', contact_name: '', team_number: 4, table_number: 4 },
  ];
  const tables = {
    '1': { total: 100, largestOrder: 40, orders: 3, drinks: 3 },
    '2': { total: 40, largestOrder: 20, orders: 2, drinks: 10 },
    '3': { total: 40, largestOrder: 25, orders: 2, drinks: 10 },
    '4': { total: 20, largestOrder: 10, orders: 2, drinks: 8 },
  };
  // No choice (and older snapshots): most money spent, tie broken by the largest order.
  assert.deepEqual(zuipbekerRanking(teams, { tables }).map((r) => r.name), ['Team A', 'Team C', 'Team B', 'Team D']);
  // Most consumptions wins; equal counts are alphabetic, never decided by money.
  assert.deepEqual(zuipbekerRanking(teams, { tables, rankBy: 'drinks' }).map((r) => r.name), ['Team B', 'Team C', 'Team D', 'Team A']);
  assert.equal(zuipbekerRanking(teams, { tables, rankBy: 'drinks' })[0].drinks, 10);
  // Older tables without stored drink counts rank on 0 instead of crashing.
  const legacy = zuipbekerRanking(teams, { rankBy: 'drinks', tables: { '1': { total: 90, largestOrder: 30, orders: 2 } } });
  assert.equal(legacy[0].name, 'Team A');
  assert.equal(legacy[0].drinks, undefined); // missing legacy counts are unknown, not zero
});

test('zuipbeker: enkel de top 3 krijgt onthullingsframes', () => {
  const steps: TimelineStep[] = [
    { id: 'zb', kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true },
    { id: 'st', kind: 'standings', title: 'Tussenstand', standingsMode: 'full' },
  ];
  const frames = buildFrames(steps, () => undefined, 10);
  const zb = frames.filter((f) => f.stepIndex === 0);
  assert.deepEqual(zb.map((f) => f.reveal), [0, 1, 2, 3]);
  assert.equal(zb.length, 4);
  // The normal standings step stays one frame, it must not grow reveal frames.
  assert.equal(frames.filter((f) => f.stepIndex === 1).length, 1);
  // current_slide_index = reveal + 1 maps back to the right frame.
  assert.equal(findFrameIndex(frames, 0, 1), 0);
  assert.equal(findFrameIndex(frames, 0, 4), 3);
  const winnerOnly = buildFrames(steps, () => undefined, 10, undefined, 'winnerOnly').filter((f) => f.stepIndex === 0);
  assert.deepEqual(winnerOnly.map((f) => f.reveal), [0, 1]);
});

test('zuipbeker: minder dan 3 teams geeft geen lege onthullingen', () => {
  const steps: TimelineStep[] = [{ id: 'zb', kind: 'standings', title: 'Zuipbeker', zuipbeker: true }];
  const frames = buildFrames(steps, () => undefined, 2);
  assert.deepEqual(frames.map((f) => f.reveal), [0, 1, 2]);
  assert.deepEqual(buildFrames(steps, () => undefined, 1).map((f) => f.reveal), [0, 1]);
});

test('zuipbeker: JSON-bericht bewaart onthulling, prijs en berekeningswijze; oud bericht blijft werken', () => {
  const msg = encodeZuipbeker({ title: 'Zuipbeker', rows: [{ table: 1, name: 'A', total: 10, largestOrder: 4, orders: 2, drinks: 5 }], reveal: 2, winnerPrize: 'Een beker', rankBy: 'drinks' });
  const parsed = parseZuipbeker(msg);
  assert.equal(parsed?.reveal, 2);
  assert.equal(parsed?.winnerPrize, 'Een beker');
  assert.equal(parsed?.rankBy, 'drinks');
  assert.equal(parsed?.revealMode, 'top3');
  const winnerOnlyMessage = parseZuipbeker(encodeZuipbeker({ title: 'Zuipbeker', rows: [], revealMode: 'winnerOnly' }));
  assert.equal(winnerOnlyMessage?.revealMode, 'winnerOnly');
  assert.equal(parsed?.rows[0].drinks, 5);
  const legacy = parseZuipbeker('zuipbeker:' + JSON.stringify({ title: 'Zuipbeker', rows: [{ table: 1, name: 'A', total: 10, largestOrder: 4, orders: 2 }] }));
  assert.equal(legacy?.reveal, undefined);
  assert.equal(legacy?.winnerPrize, undefined);
  assert.equal(legacy?.rankBy, undefined);
  assert.equal(legacy?.rows[0].drinks, undefined); // don't invent a zero for old messages
});

test('zuipbeker: segment komt als stap in het draaiboek en blijft bij heropbouwen bewaard', () => {
  const steps = buildTimelineFromSegments([
    { id: 'z', type: 'zuipbeker', title: 'Zuipbeker', assetId: '', startPage: 0, endPage: 0 },
    { id: 'c', type: 'slide', title: 'Einde', assetId: 'A', startPage: 1, endPage: 1 },
  ], { submissionText: 'NU INDIENEN AUB', ending: 'none' });
  assert.ok(steps.some((s) => s.kind === 'standings' && s.zuipbeker === true));
  assert.equal(steps.filter((s) => s.kind === 'standings' && s.zuipbeker).length, 1);
  // With an explicit ceremony row, the ending does not add a second one and the zuipbeker stays once.
  const withCeremony = buildTimelineFromSegments([
    { id: 'z', type: 'zuipbeker', title: 'Zuipbeker', assetId: '', startPage: 0, endPage: 0 },
    { id: 'c', type: 'ceremony', title: 'Prijsuitreiking rondes', assetId: '', startPage: 0, endPage: 0 },
    { id: 'e', type: 'slide', title: 'Einde', assetId: 'A', startPage: 1, endPage: 1 },
  ], { submissionText: 'NU INDIENEN AUB', ending: 'ceremony' });
  assert.equal(withCeremony.filter((s) => s.kind === 'standings' && s.zuipbeker).length, 1);
  assert.equal(withCeremony.filter((s) => s.kind === 'ceremony').length, 1);
  const back = segmentsFromTimeline(withCeremony, new Map());
  assert.deepEqual(back.segments.map((s) => s.type), ['zuipbeker', 'ceremony', 'slide']);
  assert.equal(back.ending, 'ceremony');
});

test('zuipbeker zonder prijsuitreiking overleeft de indeling opnieuw opslaan', () => {
  const steps: TimelineStep[] = [
    { id: 'z', kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true },
  ];
  const back = segmentsFromTimeline(steps, new Map());
  assert.ok(back.segments.some((s) => s.type === 'zuipbeker'));
  assert.equal(back.ending, 'none');
  const again = buildTimelineFromSegments(back.segments, { submissionText: 'NU INDIENEN AUB', ending: back.ending });
  assert.deepEqual(again.filter((s) => s.zuipbeker).map((s) => s.title), ['Zuipbeker']);
});

console.log(`\n${passed} tests geslaagd`);
