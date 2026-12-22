import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Gift } from 'lucide-react';
import { animationFor, ceremonyEvents, isLastPlace, prizeFor, revealedPlaces, startPlaceOf, TIEBREAK_PLACE } from '../lib/ceremony';
import type { CeremonyConfig, Prize, PrizeAnimation } from '../lib/ceremony';

interface Row { id: string; name: string; points: number }

/** Monochrome gift marker for a prize-winning place. Only shows THAT the place wins, never which prize. */
export function PrizeGift() {
  return <span className="cer2-gift" role="img" aria-label="Prijswinnaar" title="Prijswinnaar"><Gift aria-hidden="true" /></span>;
}

export function CountUp({ value, format, delay = 0 }: { value: number; format: (n: number) => string; delay?: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0; let start = 0;
    const timer = window.setTimeout(() => {
      const step = (t: number) => {
        if (!start) start = t;
        const p = Math.min(1, (t - start) / 1400);
        setShown(value * (1 - Math.pow(1 - p, 3)));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, delay);
    return () => { window.clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [value, delay]);
  return <>{format(Math.round(shown * 2) / 2)}</>;
}

const COLORS = ['#ffffff', '#1b1b1b', '#ffffff', '#7ac143', '#ffd0cd'];

export function Confetti() {
  const pieces = useMemo(() => Array.from({ length: 90 }, (_, i) => ({
    left: Math.random() * 100, delay: Math.random() * 1.8, dur: 3.2 + Math.random() * 2.8, size: 8 + Math.random() * 10,
    color: COLORS[i % 5], rot: Math.random() * 360, drift: (Math.random() - 0.5) * 240,
  })), []);
  return <div className="confetti" aria-hidden="true">{pieces.map((p, i) => <span key={i} style={{ left: `${p.left}%`, width: p.size, height: p.size * 0.45, background: p.color, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, transform: `rotate(${p.rot}deg)`, ['--drift' as string]: `${p.drift}px` }} />)}</div>;
}

export function Fireworks() {
  const bursts = useMemo(() => Array.from({ length: 7 }, (_, b) => ({
    x: 12 + Math.random() * 76, y: 15 + Math.random() * 45, delay: b * 0.45 + Math.random() * 0.3, color: COLORS[b % 5],
    sparks: Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * Math.PI * 2; const d = 90 + Math.random() * 110; return { dx: Math.cos(a) * d, dy: Math.sin(a) * d }; }),
  })), []);
  return <div className="fireworks" aria-hidden="true">{bursts.map((b, i) => <div key={i} className="burst" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${b.delay}s` }}>{b.sparks.map((s, j) => <span key={j} style={{ background: b.color, animationDelay: `${b.delay}s`, ['--dx' as string]: `${s.dx}px`, ['--dy' as string]: `${s.dy}px` }} />)}</div>)}</div>;
}

/** A few sparkles: the light animation for places without a prize. */
function Sparkles() {
  const dots = useMemo(() => Array.from({ length: 14 }, () => ({ x: 10 + Math.random() * 80, y: 15 + Math.random() * 65, d: Math.random() * 0.6, s: 8 + Math.random() * 10 })), []);
  return <div className="sparkles" aria-hidden="true">{dots.map((p, i) => <span key={i} style={{ left: `${p.x}%`, top: `${p.y}%`, width: p.s, height: p.s, animationDelay: `${p.d}s` }} />)}</div>;
}

function Effect({ type, light }: { type: PrizeAnimation; light: boolean }) {
  if (light) return <Sparkles />;
  if (type === 'confetti') return <Confetti />;
  if (type === 'fireworks') return <Fireworks />;
  if (type === 'spotlight') return <div className="ceremony-spot" aria-hidden="true" />;
  return null;
}

/**
 * Prize ceremony. Left: a table that fills up as places are revealed (worst place first).
 * Right: the place that was just revealed, big, with its prize and animation.
 */
export default function CeremonyScreen({ standings, cfg, k, eventName, format, prizes, podiumIntro = false, final = false }: { standings: Row[]; cfg: CeremonyConfig; k: number; eventName: string; format: (n: number) => string; prizes?: Prize[]; podiumIntro?: boolean; final?: boolean }) {
  const teamCount = standings.length;
  const events = useMemo(() => ceremonyEvents(teamCount, cfg), [teamCount, cfg.start, cfg.order]);
  const shown = new Set(revealedPlaces(events, k));
  const fresh = k > 0 ? events[k - 1] ?? [] : [];
  const focus = fresh[0];
  const n = startPlaceOf(teamCount, cfg);
  const winnerShown = shown.has(1);
  const podiumActive = teamCount >= 3 && (podiumIntro || shown.has(3));
  // End screen: either the last step of the ceremony or the end of the quiz. It lists every team.
  const finalOverview = final || (events.length > 0 && k > events.length && events.every((event) => event.every((place) => shown.has(place))));
  const slots = Array.from({ length: finalOverview ? teamCount : n }, (_, i) => i + 1);
  const focusTeam = focus !== undefined ? standings[focus - 1] : undefined;
  const prize = focus !== undefined ? prizeFor(prizes, focus, teamCount) : null;
  const anim = focus !== undefined ? animationFor(prizes, focus, teamCount) : 'pop';
  const caption = focus === 1 ? 'De winnaar!' : focus && isLastPlace(focus, teamCount) ? 'De laatste plaats' : focus ? `Plaats ${focus}` : '';
  const dense = slots.length > 12 ? 'dense' : slots.length > 8 ? 'medium' : '';
  const cardRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLDivElement | null>(null);
  const prizeSig = (prizes ?? []).map((p) => p.prize).join('|');
  const namesSig = standings.map((s) => s.name).join('|');
  // The table must never push past the screen. We do not cut names: we shrink the text
  // until every row fits, so long team names simply wrap and stay readable.
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const fit = () => {
      const base = Math.max(9, Math.min(30, ((el.closest('.ceremony')?.clientHeight ?? window.innerHeight) * 0.66 / Math.max(1, slots.length)) * 0.45));
      let size = base;
      el.style.fontSize = `${size}px`;
      for (let i = 0; i < 80 && el.scrollHeight > el.clientHeight + 1 && size > 7; i++) {
        size = Math.max(7, size - 0.5);
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    const timer = window.setTimeout(fit, 120); // after fonts/layout settle
    window.addEventListener('resize', fit);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', fit); };
  }, [k, slots.length, namesSig, prizeSig]);
  // Long names or prizes must never run off the screen. Instead of cutting text,
  // shrink the whole card until every word fits (Chromium/Firefox support `zoom`).
  useLayoutEffect(() => {
    const fit = () => {
      const el = cardRef.current;
      if (!el) return;
      el.style.zoom = '1';
      const available = el.clientHeight;
      const needed = el.scrollHeight;
      const next = available > 0 && needed > available + 1 ? Math.max(0.4, available / needed) : 1;
      el.style.zoom = String(next);
    };
    fit();
    const timer = window.setTimeout(fit, 120); // after fonts/layout settle
    window.addEventListener('resize', fit);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', fit); };
  }, [k, focus, finalOverview, namesSig, prizeSig]);
  return <section className={`ceremony cer2 ${winnerShown && !finalOverview ? 'ceremony-final' : ''}`}>
    <div className="ceremony-glow" />
    {!podiumActive && focus !== undefined && focus !== 2 && prize?.hasPrize && <Effect key={`fx-${k}`} type={anim} light={false} />}
    {podiumActive && winnerShown && !finalOverview && <><Confetti key="podium-winner-confetti" /><Fireworks key="podium-winner-fireworks" /></>}
    <div className="ceremony-head"><small>{eventName.toUpperCase()}</small><h1>{finalOverview ? 'De uitslag' : k === 0 ? 'Eindstanden' : 'De uitslag'}</h1></div>
    {podiumActive && !finalOverview ? <div className="cer2-podium" aria-label="Podium">
      {[2, 1, 3].map((place) => {
        const row = standings[place - 1];
        if (!row) return null;
        const visible = shown.has(place);
        const isNew = fresh.includes(place) && place !== 2; // second place appears without animation
        const p = prizeFor(prizes, place, teamCount);
        return <div key={`podium-slot-${place}`} className={`cer2-podium-slot place-${place}`}>
          <div key={`podium-card-${place}`} className={`cer2-card cer2-podium-card ${visible ? 'is-visible' : 'is-hidden'} ${p.hasPrize ? 'has-prize' : ''} ${isNew ? 'is-new' : ''} ${place === 1 && visible ? 'is-winner' : ''} anim-${visible ? animationFor(prizes, place, teamCount) : 'pop'}`}>
            {p.hasPrize && <PrizeGift />}
            {visible ? <>
              {isNew && place !== 1 && <Effect key={`podium-effect-${place}-${k}`} type={p.hasPrize ? animationFor(prizes, place, teamCount) : 'pop'} light={!p.hasPrize} />}
              <small>{place === 1 ? 'De winnaar!' : `Plaats ${place}`}</small>
              <div className="cer2-bigplace">{place}</div>
              <h2>{row.name}</h2>
              <div className="cer2-bigpoints">{isNew ? <CountUp key={`points-${place}-${k}`} value={row.points} format={format} delay={300} /> : format(row.points)} <small>pt</small></div>
              {p.hasPrize && <div className="cer2-prize">{p.prize}</div>}
            </> : <div className="cer2-podium-hidden" aria-hidden="true" />}
          </div>
          <div className="cer2-podium-base" aria-hidden="true" />
        </div>;
      })}
    </div> : <div className="cer2-body">
      <div ref={tableRef} className={`cer2-table ${dense}`} style={{ gap: slots.length > 18 ? '0.2vh' : slots.length > 12 ? '0.4vh' : '0.7vh' }}>{slots.map((place) => {
        const row = standings[place - 1];
        const visible = Boolean(row) && (finalOverview || shown.has(place));
        const isNew = fresh.includes(place);
        const p = prizeFor(prizes, place, teamCount);
        return <div key={`${place}-${isNew ? k : 'x'}`} className={`cer2-row place-${Math.min(place, 4)} ${visible ? 'is-visible' : 'is-hidden'} ${p.hasPrize ? 'has-prize' : ''} ${isNew ? 'is-new' : ''}`}>
          <span className="cer2-place">{place}</span>
          <strong className="cer2-name" title={visible ? row!.name : ''}>{visible ? row!.name : ''}</strong>
          <b className="cer2-points">{visible ? format(row!.points) : ''}</b>
          {p.hasPrize && <PrizeGift />}
        </div>;
      })}</div>
      <div className="cer2-stage">
        {finalOverview && standings[0] ? <div key="stage-final-winner" ref={cardRef} className="cer2-card">
          {prizeFor(prizes, 1, teamCount).hasPrize && <PrizeGift />}
          <small>Plaats 1</small>
          <div className="cer2-bigplace">1</div>
          <h2>{standings[0].name}</h2>
          <div className="cer2-bigpoints">{format(standings[0].points)} <small>pt</small></div>
          {prizeFor(prizes, 1, teamCount).hasPrize && <div className="cer2-prize">{prizeFor(prizes, 1, teamCount).prize}</div>}
        </div> : focus === 2 && winnerShown && standings[0] && focusTeam ? <div className="cer2-stage-stack cer2-stage-stack-three">
          <div key="stage-winner-retained" className={`cer2-card cer2-card-compact anim-${animationFor(prizes, 1, teamCount)} is-winner`}>
            {prizeFor(prizes, 1, teamCount).hasPrize && <PrizeGift />}
            <small>De winnaar!</small>
            <div className="cer2-bigplace">1</div>
            <h2>{standings[0].name}</h2>
            <div className="cer2-bigpoints">{format(standings[0].points)} <small>pt</small></div>
            {prizeFor(prizes, 1, teamCount).hasPrize && <div className="cer2-prize">{prizeFor(prizes, 1, teamCount).prize}</div>}
          </div>
          <div key="stage-runner-up-retained" className={`cer2-card cer2-card-compact anim-${anim}`}>
            {prize?.hasPrize && <PrizeGift />}
            <small>Plaats 2</small>
            <div className="cer2-bigplace">2</div>
            <h2>{focusTeam.name}</h2>
            <div className="cer2-bigpoints">{format(focusTeam.points)} <small>pt</small></div>
            {prize?.hasPrize && <div className="cer2-prize">{prize.prize}</div>}
          </div>
          {standings[2] && <div key="stage-third-retained" className="cer2-card cer2-card-compact anim-pop">
            {prizeFor(prizes, 3, teamCount).hasPrize && <PrizeGift />}
            <small>Plaats 3</small>
            <div className="cer2-bigplace">3</div>
            <h2>{standings[2].name}</h2>
            <div className="cer2-bigpoints">{format(standings[2].points)} <small>pt</small></div>
            {prizeFor(prizes, 3, teamCount).hasPrize && <div className="cer2-prize">{prizeFor(prizes, 3, teamCount).prize}</div>}
          </div>}
        </div> : focusTeam && <div key={`stage-${k}`} ref={cardRef} className={`cer2-card anim-${anim} ${focus === 1 ? 'is-winner' : ''}`}>
          {prize?.hasPrize && <PrizeGift />}
          <small>{caption}</small>
          <div className="cer2-bigplace">{focus}</div>
          <h2>{focusTeam.name}</h2>
          <div className="cer2-bigpoints"><CountUp value={focusTeam.points} format={format} delay={300} /> <small>pt</small></div>
          {prize?.hasPrize && <div className="cer2-prize">{prize.prize}</div>}
        </div>}
      </div>
    </div>}
  </section>;
}

/** First screen: announce the upcoming result without revealing the team's name yet. */
export function TiebreakAnnouncementScreen({ eventName }: { eventName: string }) {
  return <section className="ceremony cer2 ceremony-tiebreak-card ceremony-tiebreak-announcement">
    <div className="ceremony-glow" />
    <div className="ceremony-head"><small>{eventName.toUpperCase()}</small><h1>De schiftingsvraag</h1></div>
    <div className="cer2-body cer2-solo">
      <div className="cer2-stage">
        <div className="cer2-card cer2-tiebreak-announcement">
          <h2>En de winnaar van de schiftingsvraag is…</h2>
        </div>
      </div>
    </div>
  </section>;
}

/**
 * The schiftingsvraag card on its own: who guessed closest (name + guess) with
 * the correct answer underneath, same look as the card in the ceremony.
 */
export function TiebreakCardScreen({ eventName, format, tiebreak, answer, prizes }: { eventName: string; format: (n: number) => string; tiebreak?: { name: string; guess?: number | null; diff?: number | null } | null; answer?: number | null; prizes?: Prize[] }) {
  const prize = prizeFor(prizes, TIEBREAK_PLACE, 0);
  const anim: PrizeAnimation = prize.hasPrize ? (prize.animation ?? 'pop') : 'pop';
  const cardRef = useRef<HTMLDivElement | null>(null);
  const prizeSig = (prizes ?? []).map((p) => p.prize).join('|');
  // Long names or prizes must never run off the screen; shrink the card until it fits.
  useLayoutEffect(() => {
    const fit = () => {
      const el = cardRef.current;
      if (!el) return;
      el.style.zoom = '1';
      const available = el.clientHeight;
      const needed = el.scrollHeight;
      const next = available > 0 && needed > available + 1 ? Math.max(0.4, available / needed) : 1;
      el.style.zoom = String(next);
    };
    fit();
    const timer = window.setTimeout(fit, 120);
    window.addEventListener('resize', fit);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', fit); };
  }, [tiebreak?.name, tiebreak?.guess, answer, prizeSig]);
  return <section className="ceremony cer2 ceremony-tiebreak-card">
    <div className="ceremony-glow" />
    {prize.hasPrize && <Effect key="schifting" type={anim} light={false} />}
    <div className="ceremony-head"><small>{eventName.toUpperCase()}</small><h1>De schiftingsvraag</h1></div>
    <div className="cer2-body cer2-solo">
      <div className="cer2-stage">
        <div ref={cardRef} className={`cer2-card cer2-tiebreak anim-${anim}`}>
          <small>De schiftingsvraag</small>
          <h2>{tiebreak?.name ?? 'Nog geen winnaar'}</h2>
          <div className="cer2-tiebreak-sub">{tiebreak?.guess != null ? <>Gokte <b>{format(tiebreak.guess)}</b></> : 'Vul de antwoorden in bij de schiftingsvraag'}</div>
          <div className="cer2-tiebreak-answer"><small>Het juiste antwoord</small><b>{answer != null ? format(answer) : 'Nog niet ingevuld'}</b></div>
          {prize.hasPrize && <div className="cer2-prize">{prize.prize}</div>}
        </div>
      </div>
    </div>
  </section>;
}
