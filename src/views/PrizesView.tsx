import { Plus, Trash2, Trophy } from 'lucide-react';
import type { Bundle, TimelineStep } from '../types';
import PrizeEditor from '../components/PrizeEditor';
import { ceremonyConfigOf } from '../lib/ceremony';
import type { StepChange } from './TiebreakView';

export function PrizesView(props: { bundle: Bundle; step: TimelineStep | undefined; teamCount: number; onAdd: () => void; onChange: (change: StepChange) => void; onRemove: () => void }) {
  const step = props.step;
  return <div className="prizes-page">
    {!step && <section className="panel"><div className="empty-state"><div className="empty-icon"><Trophy size={22} /></div><strong>Nog geen prijsuitreiking</strong><button className="btn btn-primary" onClick={props.onAdd}><Plus size={15} /> Prijsuitreiking toevoegen</button></div></section>}
    {step && <section className="panel">
      <div className="panel-heading"><div><h2>Wie wint wat?</h2></div><span className="max-points-pill">{props.teamCount} teams</span></div>
      <div className="prize-editor-wrap"><PrizeEditor start={ceremonyConfigOf(step).start} order={ceremonyConfigOf(step).order} prizes={step.ceremonyPrizes ?? []} onStart={(n) => props.onChange({ ceremonyStart: n, ceremonyPlaces: undefined })} onOrder={(o) => props.onChange({ ceremonyOrder: o, ceremonySecondApart: undefined })} onPrizes={(update) => props.onChange((current) => ({ ceremonyPrizes: typeof update === 'function' ? update(current.ceremonyPrizes ?? []) : update }))} /></div>
      <p className="tiebreak-note">De schiftingsvraag heeft een eigen tab: <b>Schiftingsvraag</b>. Daar stel je de aparte prijs en het moment in.</p>
      <div className="sponsor-actions"><button className="btn btn-secondary" onClick={props.onRemove}><Trash2 size={15} /> Prijsuitreiking verwijderen</button></div>
    </section>}
  </div>;
}
