import { useLayoutEffect, useMemo, useRef } from 'react';
import { Wine } from 'lucide-react';
import { Confetti, Fireworks } from './CeremonyScreen';
import { zuipbekerRevealSequence } from '../../lib/zuipbeker';

interface Row { table: number; name: string; total: number; largestOrder: number; orders: number; drinks: number }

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
    {winnerShown && <Confetti key={`zb-confetti-${k}`} />}
    {winnerShown && <Fireworks key={`zb-fireworks-${k}`} />}
    <div className="ceremony-head"><small>{(title || 'KLJ QUIZ').toUpperCase()}</small><h1>{k === 0 ? 'Zuipbeker' : 'De uitslag'}</h1></div>
    {total === 0
      ? <div className="ceremony-intro"><div className="ceremony-trophy"><Wine size={42} strokeWidth={1.8} /></div><p>Nog geen bestellingen geteld.</p></div>
      : k === 0
        ? <div className="ceremony-intro"><div className="ceremony-trophy"><Wine size={42} strokeWidth={1.8} /></div><p>{revealMode === 'winnerOnly' ? 'En de winnaar van de Colabeker is…' : 'En de top 3 van de Colabeker is…'}</p></div>
        : <div className="cer2-body">
          <div className="cer2-table" style={{ gap: '0.9vh' }}>{Array.from({ length: total }, (_, i) => i + 1).map((place) => {
            const row = top[place - 1];
            const visible = shown.has(place);
            return <div key={`${place}-${visible ? k : 'x'}`} className={`cer2-row place-${Math.min(place, 4)} ${visible ? 'is-visible' : 'is-hidden'} ${place === fresh ? 'is-new' : ''}`}>
              <span className="cer2-place">{place}</span>
              <strong className="cer2-name">{visible ? `${row.name}${row.table ? ` · tafel ${row.table}` : ''}` : ''}</strong>
              <b className="cer2-points">{visible ? format(metric(row)) : ''}</b>
            </div>;
          })}</div>
          <div className="cer2-stage">
            {fresh === 2 && winnerShown && top[0] && <div className="cer2-stage-stack cer2-stage-stack-three">
              <div key="zb-winner-retained" className="cer2-card cer2-card-compact anim-pop is-winner">
                <small>De winnaar!</small>
                <div className="cer2-bigplace">1</div>
                <h2>{top[0].name}</h2>
                <div className="cer2-bigpoints">{format(metric(top[0]))}</div>
                {winnerPrize?.trim() && <div className="cer2-prize">{winnerPrize}</div>}
              </div>
              <div key="zb-runner-up-retained" className="cer2-card cer2-card-compact anim-pop">
                <small>Plaats 2</small>
                <div className="cer2-bigplace">2</div>
                <h2>{top[1].name}</h2>
                <div className="cer2-bigpoints">{format(metric(top[1]))}</div>
              </div>
              {top[2] && <div key="zb-third-retained" className="cer2-card cer2-card-compact anim-pop">
                <small>Plaats 3</small>
                <div className="cer2-bigplace">3</div>
                <h2>{top[2].name}</h2>
                <div className="cer2-bigpoints">{format(metric(top[2]))}</div>
              </div>}
            </div>}
            {fresh !== null && !(fresh === 2 && winnerShown) && <div key={`zb-stage-${k}`} ref={cardRef} className={`cer2-card anim-pop ${fresh === 1 ? 'is-winner' : ''}`}>
              <small>{caption}</small>
              <div className="cer2-bigplace">{fresh}</div>
              <h2>{top[fresh - 1].name}</h2>
              <div className="cer2-bigpoints">{format(metric(top[fresh - 1]))}</div>
              {fresh === 1 && winnerPrize?.trim() && <div className="cer2-prize">{winnerPrize}</div>}
            </div>}
          </div>
        </div>}
  </section>;
}
