// Run: npm run test:logic   (uses tsx)
import assert from 'node:assert/strict';
import { buildFrames, findFrameIndex, nextFrame, previousFrame, cursorAfterRemoval, buildTimelineFromSegments, segmentsFromTimeline, remapTimeline, checkTimeline, stepPageRange, placeTiebreakSteps, placeZuipbekerStep } from '../src/lib/timeline';
import type { TimelineStep } from '../src/types';
import { applyDrawMsg, frameKey } from '../src/lib/drawing';
import type { DrawState } from '../src/lib/drawing';
import { isValidPointsInput, isValidPointsValue } from '../src/lib/pointsInput';
import { rankTeams, tiebreakAnswer, tiebreakWinner, isTiebreakRound, tiebreakDescription } from '../src/lib/tiebreak';
import { encodeSponsors, parseSponsors, sponsorPage, parseStandings, encodeStandings } from '../src/lib/sponsors';
import { normalizeTimeline } from '../src/lib/normalizeTimeline';
import { computeZuipbekerTables, encodeZuipbeker, parseZuipbeker } from '../src/lib/zuipbeker';
import { animationFor, ceremonyConfigOf, ceremonyEvents, encodeCeremony, hasTiebreakPrize, isLastPlace, parseCeremony, placeWord, prizeFor, revealedPlaces, startPlaceOf, TIEBREAK_PLACE } from '../src/lib/ceremony';

const counts: Record<string, number> = { A: 10, B: 4 };
const pc = (id?: string) => (id ? counts[id] : undefined);
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log('ok  ', name); };

const plan: TimelineStep[] = [
  { id: '1', kind: 'pdf', title: 'Welkom', assetId: 'A', page: 1, endPage: 2 },
  { id: '2', kind: 'pdf', title: 'Ronde 1', assetId: 'A', page: 3, endPage: 5 },
  { id: '3', kind: 'submission', title: 'Indienen' },
  { id: '4', kind: 'standings', title: 'Stand' },
  { id: '5', kind: 'pdf', title: 'Hele B', assetId: 'B', page: 1 }, // no endPage -> whole PDF (4 pages)
];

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
test('music step with a PDF shows pages; without PDF it is one frame', () => {
  const t: TimelineStep[] = [{ id: 'm', kind: 'music', title: 'm', assetId: 'A', page: 2, endPage: 3, audioAssetId: 'au' }, { id: 'n', kind: 'music', title: 'n', audioAssetId: 'au' }];
  assert.equal(buildFrames(t, pc).length, 3);
});
test('cursor after removal', () => {
  assert.equal(cursorAfterRemoval(2, 2, 4), 2);
  assert.equal(cursorAfterRemoval(3, 1, 4), 2);
  assert.equal(cursorAfterRemoval(0, 2, 4), 0);
  assert.equal(cursorAfterRemoval(3, 3, 3), 2);
  assert.equal(cursorAfterRemoval(0, 0, 0), -1);
  assert.equal(cursorAfterRemoval(-1, 0, 3), -1);
});
test('layout: rounds, sponsor pages, timer and ceremony become a full plan', () => {
  const opts = { submissionText: 'NU INDIENEN AUB', ending: 'ceremony' as const, ceremonyStart: 0, ceremonyOrder: 'winnerFirst' as const, ceremonyPrizes: [] };
  const t = buildTimelineFromSegments([
    { id: 'a', type: 'slides', title: 'Welkom', assetId: 'A', startPage: 1, endPage: 2 },
    { id: 'b', type: 'round', title: 'Ronde 1', roundId: 'r1', assetId: 'A', startPage: 3, endPage: 5, submission: true, standings: false},
    { id: 'c', type: 'sponsor', title: 'Sponsor', assetId: 'A', startPage: 6, endPage: 6 },
    { id: 'd', type: 'round', title: 'Muziek', roundId: 'r2', assetId: 'A', startPage: 7, endPage: 9, submission: true, standings: true, audioAssetId: 'au' },
  ], opts);
  assert.deepEqual(t.map((s) => s.kind), ['pdf', 'pdf', 'submission', 'pdf', 'music', 'pdf', 'submission', 'standings', 'ceremony']);
  assert.equal(t[3].segment, 'sponsor');
  assert.equal(t[4].page, 7); assert.equal(t[5].page, 8); assert.equal(t[5].endPage, 9);
  assert.equal(new Set(t.map((s) => s.id)).size, t.length);
});
test('layout: rows without a PDF are skipped, bad end page is fixed, other endings work', () => {
  const t = buildTimelineFromSegments([
    { id: 'a', type: 'round', title: 'Leeg', assetId: '', startPage: 1, endPage: 1, submission: true },
    { id: 'b', type: 'round', title: 'Fout', roundId: 'r', assetId: 'A', startPage: 5, endPage: 2 },
  ], { submissionText: '', ending: 'standings', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] });
  assert.equal(t.length, 2); assert.equal(t[0].endPage, 5); assert.equal(t[1].kind, 'standings');
});
test('layout round-trips: plan -> segments -> plan', () => {
  const opts = { submissionText: 'KLAAR!', ending: 'ceremony' as const, ceremonyStart: 4, ceremonyOrder: 'classic' as const, ceremonyPrizes: [{ place: 1, prize: 'Geschenkmand', animation: 'fireworks' as const }] };
  const segs = [
    { id: 'a', type: 'sponsor' as const, title: 'Bar Jef', assetId: 'A', startPage: 1, endPage: 1 },
    { id: 'b', type: 'round' as const, title: 'Muziek', roundId: 'r2', assetId: 'A', startPage: 2, endPage: 4, submission: true, standings: true, audioAssetId: 'au' },
  ];
  const back = segmentsFromTimeline(buildTimelineFromSegments(segs, opts), new Map());
  assert.equal(back.segments.length, 2); assert.equal(back.segments[1].startPage, 2); assert.equal(back.segments[1].endPage, 4);
  assert.equal(back.segments[1].submission, true); assert.equal(back.segments[1].standings, true);
  assert.equal(back.segments[0].type, 'sponsor'); assert.equal(back.ending, 'ceremony'); assert.equal(back.ceremonyStart, 4); assert.equal(back.ceremonyOrder, 'classic'); assert.equal(back.ceremonyPrizes[0].prize, 'Geschenkmand'); assert.equal(back.submissionText, 'KLAAR!');
});
test('ceremony frames: title + one frame per reveal; navigation finds them', () => {
  const all: TimelineStep[] = [{ id: 'c', kind: 'ceremony', title: 'Prijs' }];
  assert.equal(buildFrames(all, pc, 8).length, 9); // title + 8 places (8,7,6,5,4,3,1,2)
  const top5: TimelineStep[] = [{ id: 'c', kind: 'ceremony', title: 'Prijs', ceremonyStart: 5 }];
  const f = buildFrames(top5, pc, 8);
  assert.deepEqual(f.map((x) => x.reveal), [0, 1, 2, 3, 4, 5]);
  assert.equal(f[findFrameIndex(f, 0, 3)].reveal, 2);
  assert.equal(buildFrames([{ id: 'c', kind: 'ceremony', title: 'P', ceremonyPlaces: 5 }], pc, 8).length, 6); // older plans (top 5)
  assert.equal(buildFrames(top5, pc, 3).length, 4); // only 3 teams: title, 3, winner, 2
});
test('ceremony order: from the last place up, after 3 straight to the winner, then 2', () => {
  const w = { start: 0, order: 'winnerFirst' as const };
  assert.deepEqual(ceremonyEvents(8, w), [[8], [7], [6], [5], [4], [3], [1], [2]]);
  assert.deepEqual(ceremonyEvents(8, { start: 5, order: 'winnerFirst' }), [[5], [4], [3], [1], [2]]);
  assert.deepEqual(ceremonyEvents(8, { start: 5, order: 'classic' }), [[5], [4], [3], [2], [1]]);
  assert.deepEqual(ceremonyEvents(3, { start: 10, order: 'winnerFirst' }), [[3], [1], [2]]); // start beyond the team count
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
});
test('ceremony config (older plans) and message encoding', () => {
  assert.deepEqual(ceremonyConfigOf({ ceremonySecondApart: true }), { start: 0, order: 'classic' });
  assert.deepEqual(ceremonyConfigOf({ ceremonyPlaces: 5 }), { start: 5, order: 'winnerFirst' });
  assert.deepEqual(ceremonyConfigOf({ ceremonyStart: 12 }), { start: 12, order: 'winnerFirst' });
  const cfg = { start: 10, order: 'classic' as const };
  assert.deepEqual(parseCeremony(encodeCeremony(2, cfg)), { k: 2, cfg });
  assert.equal(parseCeremony('PAUZE'), null); assert.equal(parseCeremony('podium:1:5:1:0'), null);
});
test('copying a quiz remaps files/rounds and drops live state', () => {
  const src: TimelineStep[] = [{ id: 's1', kind: 'pdf', title: 'R1', assetId: 'oldA', roundId: 'oldR', page: 1, endPage: 3 }, { id: 's2', kind: 'submission', title: 'In', roundId: 'oldR', receivedTeamIds: ['t1'] }, { id: 's3', kind: 'music', title: 'M', audioAssetId: 'gone' }];
  const out = remapTimeline(src, new Map([['oldA', 'newA']]), new Map([['oldR', 'newR']]));
  assert.equal(out[0].assetId, 'newA'); assert.equal(out[0].roundId, 'newR');
  assert.equal(out[1].receivedTeamIds, undefined); assert.equal(out[2].audioAssetId, undefined); assert.ok(!('audioAssetId' in out[2]));
});
test('checkTimeline finds missing files and pages that do not exist', () => {
  const problems = checkTimeline([
    { id: '1', kind: 'pdf', title: 'A', page: 1 },
    { id: '2', kind: 'pdf', title: 'B', assetId: 'B', page: 9 },
    { id: '3', kind: 'music', title: 'C' },
    { id: '4', kind: 'pdf', title: 'D', assetId: 'A', page: 1 },
  ], (id) => (id === 'A' ? null : id === 'B' ? null : 'bestand ontbreekt'), pc);
  assert.equal(problems.length, 3);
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
test('checkTimeline: end page beyond the PDF is reported (pdf, sponsors, music)', () => {
  const ok = () => null;
  const count = (id: string) => (id === 'A' ? 5 : undefined);
  const problems = checkTimeline([
    { id: '1', kind: 'pdf', title: 'P', assetId: 'A', page: 2, endPage: 9 },
    { id: '2', kind: 'sponsors', title: 'S', assetId: 'A', page: 1, endPage: 6 },
    { id: '3', kind: 'music', title: 'M', audioAssetId: 'Z', assetId: 'A', page: 4, endPage: 8 },
    { id: '4', kind: 'pdf', title: 'ok', assetId: 'A', page: 1, endPage: 5 },
  ], ok, count);
  assert.deepEqual(problems.map((p) => p.stepIndex), [0, 1, 2]);
});

test('points input: 0..999999,99 with at most two decimals', () => {
  for (const v of ['0', '10', '7,5', '7.25', '999999.99']) assert.equal(isValidPointsInput(v), true, v);
  for (const v of ['', '-1', '1.234', '1000000', 'abc', '1e3']) assert.equal(isValidPointsInput(v), false, v);
  assert.equal(isValidPointsValue(1000000), false);
  assert.equal(isValidPointsValue(7.5), true);
  assert.equal(tiebreakAnswer({ description: 'schifting:-5' }), null);
});

test('tiebreak prize is its own reveal, after the places', () => {
  const ev = ceremonyEvents(3, { start: 0, order: 'winnerFirst' }, true);
  assert.deepEqual(ev, [[3], [1], [2], [TIEBREAK_PLACE]]);
  assert.equal(placeWord(TIEBREAK_PLACE, 3), 'de schiftingsvraag');
  assert.equal(prizeFor([{ place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'pop' }], TIEBREAK_PLACE).prize, 'Extra consumptie');
  assert.equal(hasTiebreakPrize([{ place: 1, prize: 'Beker', animation: 'pop' }]), false);
  assert.equal(hasTiebreakPrize([{ place: TIEBREAK_PLACE, prize: '', animation: 'pop' }]), true);
});

test('normalizeTimeline keeps the tiebreak prize (place -1) after a reload', () => {
  const steps = normalizeTimeline([{ id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyPrizes: [
    { place: 1, prize: 'Beker', animation: 'pop' },
    { place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'confetti' },
  ] }]);
  assert.deepEqual(steps[0].ceremonyPrizes, [
    { place: 1, prize: 'Beker', animation: 'pop' },
    { place: TIEBREAK_PLACE, prize: 'Extra consumptie', animation: 'confetti' },
  ]);
  assert.equal(normalizeTimeline([{ id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyPrizes: [{ place: -2, prize: 'x', animation: 'pop' }] }])[0].ceremonyPrizes?.length, 0);
});

test('normalizeTimeline keeps ceremonyTiebreak, ceremonyZuipbeker and the zuipbeker step', () => {
  const steps = normalizeTimeline([{ id: 'c', kind: 'ceremony', title: 'Prijsuitreiking', ceremonyTiebreak: 'after', ceremonyZuipbeker: 'before' }]);
  assert.equal(steps[0].ceremonyTiebreak, 'after');
  assert.equal(steps[0].ceremonyZuipbeker, 'before');
  assert.equal(normalizeTimeline([{ id: 'c', kind: 'ceremony', title: 'P', ceremonyTiebreak: 'bogus' }])[0].ceremonyTiebreak, undefined);
  const z = normalizeTimeline([{ id: 'z', kind: 'standings', title: 'Zuipbeker', zuipbeker: true }]);
  assert.equal(z[0].zuipbeker, true);
});

test('tiebreak reveal pages and the zuipbeker step move around the ceremony', () => {
  const makeZuipbekerStep = (): TimelineStep => ({ id: 'z', kind: 'standings', title: 'Zuipbeker', zuipbeker: true });
  const base: TimelineStep[] = [
    { id: 'q', kind: 'pdf', title: 'Vraag', tiebreakReveal: 'question', assetId: 'A', page: 1 },
    { id: 'a', kind: 'pdf', title: 'Antwoord', tiebreakReveal: 'answer', assetId: 'A', page: 2 },
    { id: 'c', kind: 'ceremony', title: 'Prijs' },
    { id: 'e', kind: 'standings', title: 'Eindstand' },
  ];
  assert.deepEqual(placeTiebreakSteps(base, 'before').map((s) => s.id), ['q', 'a', 'c', 'e']);
  assert.deepEqual(placeTiebreakSteps(base, 'after').map((s) => s.id), ['c', 'q', 'a', 'e']);
  assert.deepEqual(placeTiebreakSteps(base, 'none').map((s) => s.id), ['c', 'e']);

  assert.deepEqual(placeZuipbekerStep(base, 'before', makeZuipbekerStep).map((s) => s.id), ['q', 'a', 'z', 'c', 'e']);
  assert.deepEqual(placeZuipbekerStep(base, 'after', makeZuipbekerStep).map((s) => s.id), ['q', 'a', 'c', 'z', 'e']);
  const moved = placeZuipbekerStep(placeZuipbekerStep(base, 'after', makeZuipbekerStep), 'before', makeZuipbekerStep);
  assert.deepEqual(moved.map((s) => s.id), ['q', 'a', 'z', 'c', 'e']); // same step, not a duplicate
  assert.deepEqual(placeZuipbekerStep(base, 'none', makeZuipbekerStep).map((s) => s.id), ['q', 'a', 'c', 'e']);
});

test('layout: zuipbeker placement survives build -> segments -> build', () => {
  const opts = { submissionText: 'KLAAR', ending: 'ceremony' as const, ceremonyStart: 0, ceremonyOrder: 'winnerFirst' as const, ceremonyPrizes: [], ceremonyZuipbeker: 'before' as const };
  const built = buildTimelineFromSegments([{ id: 'a', type: 'slides', title: 'Welkom', assetId: 'A', startPage: 1, endPage: 1 }], opts);
  const z = built.findIndex((s) => s.zuipbeker);
  const c = built.findIndex((s) => s.kind === 'ceremony');
  assert.equal(z, c - 1);
  const back = segmentsFromTimeline(built, new Map());
  assert.equal(back.ceremonyZuipbeker, 'before');
  assert.equal(back.ending, 'ceremony');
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
  assert.equal(tables['3'].orders, 1);
  assert.equal(tables['4'], undefined);
});

test('zuipbeker: niets aangevinkt betekent niets meetellen', () => {
  const orders = [
    { id: '1', table_name: 'Tafel 3', status: 'completed', group_id: 'g1', items: [{ product_id: 'cola', price: 2, qty: 3, station: 'drink' }] },
  ];
  assert.equal(computeZuipbekerTables(orders, [])['3'], undefined);
  assert.equal(computeZuipbekerTables(orders)['3'].total, 6);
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
});

test('zuipbeker: minder dan 3 teams geeft geen lege onthullingen', () => {
  const steps: TimelineStep[] = [{ id: 'zb', kind: 'standings', title: 'Zuipbeker', zuipbeker: true }];
  const frames = buildFrames(steps, () => undefined, 2);
  assert.deepEqual(frames.map((f) => f.reveal), [0, 1, 2]);
});

test('zuipbeker: JSON-bericht bewaart onthulling en prijs, oud bericht blijft werken', () => {
  const msg = encodeZuipbeker({ title: 'Zuipbeker', rows: [{ table: 1, name: 'A', total: 10, largestOrder: 4, orders: 2 }], reveal: 2, winnerPrize: 'Een beker' });
  const parsed = parseZuipbeker(msg);
  assert.equal(parsed?.reveal, 2);
  assert.equal(parsed?.winnerPrize, 'Een beker');
  const legacy = parseZuipbeker('zuipbeker:' + JSON.stringify({ title: 'Zuipbeker', rows: [] }));
  assert.equal(legacy?.reveal, undefined);
  assert.equal(legacy?.winnerPrize, undefined);
});

test('zuipbeker: segment komt als stap in het draaiboek en blijft bij heropbouwen bewaard', () => {
  const steps = buildTimelineFromSegments([
    { id: 'z', type: 'zuipbeker', title: 'Zuipbeker', assetId: '', startPage: 0, endPage: 0 },
    { id: 'c', type: 'slides', title: 'Einde', assetId: 'A', startPage: 1, endPage: 1 },
  ], { submissionText: 'NU INDIENEN AUB', ending: 'none', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] });
  assert.ok(steps.some((s) => s.kind === 'standings' && s.zuipbeker === true));
  // A zuipbeker before the ceremony is remembered as "before" for the planner.
  const withCeremony = buildTimelineFromSegments([
    { id: 'z', type: 'zuipbeker', title: 'Zuipbeker', assetId: '', startPage: 0, endPage: 0 },
    { id: 'c', type: 'slides', title: 'Einde', assetId: 'A', startPage: 1, endPage: 1 },
  ], { submissionText: 'NU INDIENEN AUB', ending: 'ceremony', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [] });
  assert.equal(segmentsFromTimeline(withCeremony, new Map()).ceremonyZuipbeker, 'before');
  // A manually added zuipbeker row plus the ceremony placement must not create two steps.
  const twice = buildTimelineFromSegments([
    { id: 'z', type: 'zuipbeker', title: 'Zuipbeker', assetId: '', startPage: 0, endPage: 0 },
    { id: 'c', type: 'slides', title: 'Einde', assetId: 'A', startPage: 1, endPage: 1 },
  ], { submissionText: 'NU INDIENEN AUB', ending: 'ceremony', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [], ceremonyZuipbeker: 'before' });
  assert.equal(twice.filter((s) => s.kind === 'standings' && s.zuipbeker === true).length, 1);
});

test('zuipbeker zonder prijsuitreiking overleeft de indeling opnieuw opslaan', () => {
  const steps: TimelineStep[] = [
    { id: 'z', kind: 'standings', title: 'Zuipbeker', standingsMode: 'full', zuipbeker: true },
  ];
  const back = segmentsFromTimeline(steps, new Map());
  assert.ok(back.segments.some((s) => s.type === 'zuipbeker'));
  assert.equal(back.ceremonyZuipbeker, 'none');
  const again = buildTimelineFromSegments(back.segments, { submissionText: 'NU INDIENEN AUB', ending: 'none', ceremonyStart: 0, ceremonyOrder: 'winnerFirst', ceremonyPrizes: [], ceremonyZuipbeker: back.ceremonyZuipbeker });
  assert.deepEqual(again.filter((s) => s.zuipbeker).map((s) => s.title), ['Zuipbeker']);
});

console.log(`\n${passed} tests geslaagd`);
