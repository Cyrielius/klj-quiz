import { Plus, Trash2, Trophy } from 'lucide-react';
import type { Bundle, TimelineStep } from '../types';
import PrizeEditor from '../components/PrizeEditor';
import { ceremonyConfigOf, TIEBREAK_PLACE } from '../lib/ceremony';
import type { StepChange } from './TiebreakView';

export function PrizesView(props: { bundle: Bundle; step: TimelineStep | undefined; teamCount: number; onAdd: () => void; onChange: (change: StepChange) => void; onRemove: () => void }) {
  const step = props.step;
  return <div className="prizes-page">
    {!step && <section className="panel"><div className="empty-state"><div className="empty-icon"><Trophy size={22} /></div><strong>Nog geen prijsuitreiking</strong><button className="btn btn-primary" onClick={props.onAdd}><Plus size={15} /> Prijsuitreiking toevoegen</button></div></section>}
    {step && <section className="panel">
      <div className="panel-heading"><div><h2>Wie wint wat?</h2></div><span className="max-points-pill">{props.teamCount} teams</span></div>
      <div className="prize-editor-wrap"><PrizeEditor start={ceremonyConfigOf(step).start} order={ceremonyConfigOf(step).order} prizes={(step.ceremonyPrizes ?? []).filter((p) => p.place !== TIEBREAK_PLACE)} onStart={(n) => props.onChange({ ceremonyStart: n, ceremonyPlaces: undefined })} onOrder={(o) => props.onChange({ ceremonyOrder: o, ceremonySecondApart: undefined })} onPrizes={(update) => props.onChange((current) => { const previous = (current.ceremonyPrizes ?? []).filter((p) => p.place !== TIEBREAK_PLACE); return { ceremonyPrizes: typeof update === 'function' ? update(previous) : update }; })} /></div>
      <p className="tiebreak-note">De schiftingsvraag is een eigen stap in het draaiboek: <b>Prijsuitreiking schiftingsvraag</b>. De aparte prijs en animatie stel je in bij het tabblad <b>Schiftingsvraag</b>.</p>
      <div className="sponsor-actions"><button className="btn btn-secondary" onClick={props.onRemove}><Trash2 size={15} /> Prijsuitreiking verwijderen</button></div>
    </section>}
  </div>;
}
