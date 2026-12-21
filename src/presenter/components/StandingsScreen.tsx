import type { CSSProperties } from 'react';
import type { StandingsMode } from '../lib/sponsors';

interface Row { id: string; name: string; points: number }

/**
 * Standings in the look of the quiz slides: KLJ red, white panels, big bold type, red number badges.
 * Shows EVERY place. Many teams → more columns, never a cut-off list. ("Top 3" is only used when the quizmaster picks it.)
 */
export default function StandingsScreen({ rows, mode, title, subtitle, final, format }: { rows: Row[]; mode: StandingsMode; title: string; subtitle: string; final?: boolean; format: (n: number) => string }) {
  if (mode === 'hidden') {
    return <section className="klj-screen klj-standings klj-hidden">
      <div className="klj-circle" aria-hidden="true" />
      <div className="klj-head"><small>{title.toUpperCase()}</small><h1>De stand blijft geheim</h1><i className="klj-bar" /><p>Tot de prijsuitreiking. Spanning!</p></div>
    </section>;
  }
  const shown = mode === 'top3' ? rows.slice(0, 3) : rows;
  const n = shown.length;
  const cols = final && n > 1 ? 3 : mode === 'top3' ? 1 : Math.max(1, Math.ceil(n / 10));
  const perCol = final && n > 1 ? Math.max(1, Math.ceil((n - 1) / 2)) : Math.max(1, Math.ceil(n / cols));
  const style = { '--rows': Math.max(perCol, 3), '--cols': cols } as CSSProperties;
  const withPoints = mode === 'full' || final === true;
  return <section className={`klj-screen klj-standings ${final ? 'klj-final' : ''}`}>
    <div className="klj-circle" aria-hidden="true" />
    <div className="klj-head"><small>{final ? 'EINDE VAN DE QUIZ' : subtitle.toUpperCase()}</small><h1>{title}</h1><i className="klj-bar" /></div>
    {n === 0 ? <p className="klj-empty">Nog geen teams</p> : <ol className="klj-list" style={style}>
      {shown.map((r, i) => <li key={r.id} className={`klj-row ${i === 0 ? 'is-first' : ''}`}>
        <span className="klj-badge">{i + 1}</span>
        <strong className="klj-name">{r.name}</strong>
        {withPoints && <b className="klj-pts">{format(r.points)}<small> pt</small></b>}
      </li>)}
    </ol>}
    {final && <p className="klj-thanks">Bedankt om mee te spelen!</p>}
  </section>;
}
