import type { CSSProperties } from 'react';
import { Gift } from 'lucide-react';
import type { StandingsMode } from '../lib/sponsors';
import { prizeFor } from '../lib/ceremony';
import type { Prize } from '../lib/ceremony';

interface Row { id: string; name: string; points: number }

/**
 * Standings in the look of the quiz slides: KLJ red, white panels, big bold type, red number badges.
 * Shows EVERY place. Many teams → more columns, never a cut-off list. ("Top 3" is only used when the quizmaster picks it.)
 */
export default function StandingsScreen({ rows, mode, title, subtitle, format, prizes }: { rows: Row[]; mode: StandingsMode; title: string; subtitle: string; format: (n: number) => string; prizes?: Prize[] }) {
  if (mode === 'hidden') {
    return <section className="klj-screen klj-standings klj-hidden">
      <div className="klj-circle" aria-hidden="true" />
      <div className="klj-head"><small>{title.toUpperCase()}</small><h1>De stand blijft geheim</h1><i className="klj-bar" /><p>Tot de prijsuitreiking. Spanning!</p></div>
    </section>;
  }
  const shown = mode === 'top3' ? rows.slice(0, 3) : rows;
  const n = shown.length;
  const cols = mode === 'top3' ? 1 : Math.max(1, Math.ceil(n / 10));
  const perCol = Math.max(1, Math.ceil(n / cols));
  const style = { '--rows': Math.max(perCol, 3), '--cols': cols } as CSSProperties;
  const withPoints = mode === 'full';
  return <section className={`klj-screen klj-standings`}>
    <div className="klj-circle" aria-hidden="true" />
    <div className="klj-head"><small>{subtitle.toUpperCase()}</small><h1>{title}</h1><i className="klj-bar" /></div>
    {n === 0 ? <p className="klj-empty">Nog geen teams</p> : <ol className="klj-list" style={style}>
      {shown.map((r, i) => {
        const p = prizeFor(prizes, i + 1, rows.length);
        return <li key={r.id} className={`klj-row ${i === 0 ? 'is-first' : ''}`}>
          <span className="klj-badge">{i + 1}</span>
          <strong className="klj-name">{r.name}</strong>
          {p.hasPrize && <span className="klj-gift" role="img" aria-label="Prijswinnaar" title="Prijswinnaar"><Gift aria-hidden="true" /></span>}
          {withPoints && <b className="klj-pts">{format(r.points)}<small> pt</small></b>}
        </li>;
      })}
    </ol>}
  </section>;
}
