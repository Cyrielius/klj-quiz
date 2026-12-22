import { useLayoutEffect, useMemo, useRef } from 'react';
import { Wine } from 'lucide-react';
import { Confetti, CountUp, Fireworks, PrizeGift } from './CeremonyScreen';
import { zuipbekerRevealSequence } from '../../lib/zuipbeker';

interface Row { table: number; name: string; total: number; largestOrder: number; orders: number; drinks?: number }

/**
 * The zuipbeker reveal, deliberately shorter than the normal prize ceremony:
 * title screen → third place → second place → winner. Places 4, 5, … are never shown.
 * The winner gets the same confetti and fireworks as the quiz ceremony.
 */
export default function ZuipbekerScreen({ title, rows, format, reveal, winnerPrize, rankBy = 'money', revealOrder = 'winnerFirst', revealMode = 'top3' }: {
  title: string;
  rows: Row[];
  format: (n: number) => string;
  reveal?: number;
  winnerPrize?: string;
  rankBy?: 'money' | 'drinks';
  revealOrder?: 'winnerFirst' | 'classic';
  revealMode?: 'top3' | 'winnerOnly';
}) {
  const top = rows.slice(0, revealMode === 'winnerOnly' ? 1 : 3);
  const metric = (row: Row) => rankBy === 'drinks' ? row.drinks : row.total;
  const total = top.length;
  // Older saves have no reveal index: show the finished top 3 instead of pretending it is a live reveal.
  const sequence = useMemo(() => zuipbekerRevealSequence(total, revealOrder, revealMode), [total, revealOrder, revealMode]);
  const k = typeof reveal === 'number' ? Math.max(0, Math.min(sequence.length, Math.floor(reveal))) : sequence.length;
  const shown = useMemo(() => new Set(sequence.slice(0, k)), [sequence, k]);
  // The place that was just revealed gets the big card.
  const fresh = k > 0 ? sequence[k - 1] : null;
  const winnerShown = total > 0 && shown.has(1);
  const caption = fresh === 1 ? 'De winnaar!' : fresh ? `Plaats ${fresh}` : '';
  const cardRef = useRef<HTMLDivElement | null>(null);
  // A long team name or prize must never be cut off: shrink the whole card until it fits.
  useLayoutEffect(() => {
    const fit = () => {
      const el = cardRef.current;
      if (!el) return;
      el.style.zoom = '1';
      const available = el.clientHeight;
      const needed = el.scrollHeight;
      el.style.zoom = available > 0 && needed > available + 1 ? String(Math.max(0.4, available / needed)) : '1';
    };
    fit();
    const timer = window.setTimeout(fit, 120);
    window.addEventListener('resize', fit);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', fit); };
  }, [k, fresh, winnerPrize, revealOrder]);

  return <section className={`ceremony cer2 zuipbeker-screen ${winnerShown ? 'ceremony-final' : ''}`}>
    <div className="ceremony-glow" />
    {winnerShown && <Confetti key="zb-confetti" />}
    {winnerShown && <Fireworks key="zb-fireworks" />}
    <div className="ceremony-head"><small>{(title || 'KLJ QUIZ').toUpperCase()}</small><h1>Zuipbeker</h1></div>
    {total === 0
      ? <div className="ceremony-intro"><div className="ceremony-trophy"><Wine size={42} strokeWidth={1.8} /></div><p>Nog geen bestellingen geteld.</p></div>
      : revealMode === 'winnerOnly'
          ? k === 0
            ? <div className="ceremony-intro"><div className="ceremony-trophy"><Wine size={42} strokeWidth={1.8} /></div><p>En de winnaar van de Zuipbeker is…</p></div>
            : <div className="cer2-body cer2-solo">
                <div className="cer2-stage">
                  {fresh !== null && <div key={`zb-stage-${k}`} ref={cardRef} className="cer2-card anim-pop is-winner">
                    {winnerPrize?.trim() && <PrizeGift />}
                    <small>De winnaar!</small>
                    <div className="cer2-bigplace">1</div>
                    <h2>{top[0].name}</h2>
                    <div className="cer2-bigpoints">{rankBy === 'drinks' && top[0].drinks == null ? '—' : format(metric(top[0]) ?? 0)}</div>
                    {winnerPrize?.trim() && <div className="cer2-prize">{winnerPrize}</div>}
                  </div>}
                </div>
              </div>
          : <div className="cer2-podium" aria-label="Podium Zuipbeker">
              {[2, 1, 3].map((place) => {
                const row = top[place - 1];
                if (!row) return null;
                const visible = shown.has(place);
                const isNew = fresh === place && place !== 2; // second place appears without animation
                return <div key={`zb-podium-slot-${place}`} className={`cer2-podium-slot place-${place}`}>
                  <div key={`zb-podium-card-${place}`} className={`cer2-card cer2-podium-card ${visible ? 'is-visible' : 'is-hidden'} ${place === 1 && winnerPrize?.trim() ? 'has-prize' : ''} ${isNew ? 'is-new' : ''} ${place === 1 && visible ? 'is-winner' : ''} anim-pop`}>
                    {place === 1 && winnerPrize?.trim() && <PrizeGift />}
                    {visible ? <>
                      <small>{place === 1 ? 'De winnaar!' : `Plaats ${place}`}</small>
                      <div className="cer2-bigplace">{place}</div>
                      <h2>{row.name}{row.table ? <small className="cer2-podium-table">Tafel {row.table}</small> : null}</h2>
                      <div className="cer2-bigpoints">{rankBy === 'drinks' && row.drinks == null ? '—' : isNew ? <CountUp key={`zb-points-${place}-${k}`} value={metric(row) ?? 0} format={format} delay={300} /> : format(metric(row) ?? 0)}</div>
                      {place === 1 && winnerPrize?.trim() && <div className="cer2-prize">{winnerPrize}</div>}
                    </> : <div className="cer2-podium-hidden" aria-hidden="true" />}
                  </div>
                  <div className="cer2-podium-base" aria-hidden="true" />
                </div>;
              })}
            </div>}
  </section>;
}
