import { Plus, Trash2, Trophy } from 'lucide-react';
import type { TimelineStep } from '../types';
import PrizeEditor from '../components/PrizeEditor';
import { ceremonyConfigOf } from '../lib/ceremony';

export function PrizesView(props: { step: TimelineStep | undefined; teamCount: number; onAdd: () => void; onChange: (patch: Partial<TimelineStep>) => void; onRemove: () => void }) {
  const step = props.step;
  return <div className="prizes-page">
    <section className="panel">
      <div className="panel-heading"><div><div className="eyebrow">AAN HET EINDE VAN DE QUIZ</div><h2><Trophy size={19} /> Zo werkt de prijsuitreiking</h2></div></div>
      <ol className="prize-how">
        <li>Elke klik op <b>Volgende</b> toont <b>één team</b>, te beginnen bij de <b>laatste plaats</b>, dan één plaats hoger, enzovoort.</li>
        <li>Links op de beamer vult zich een <b>tabel met namen en punten</b>; rechts staat het team dat net onthuld is <b>groot in beeld</b>.</li>
        <li>Na plaats 3 gaat het <b>meteen naar de winnaar</b>, daarna volgt plaats 2.</li>
        <li>Hieronder kies je <b>bij welke plekken een prijs hoort</b> (bv. plek 1, plek 3 en plek 7) en welke <b>animatie</b> daarbij past. Plekken zonder prijs worden ook getoond, maar met een lichte animatie.</li>
      </ol>
      <div style={{ height: 14 }} />
    </section>
    {!step && <section className="panel"><div className="empty-state"><div className="empty-icon"><Trophy size={22} /></div><strong>Nog geen prijsuitreiking in je draaiboek</strong><p>Voeg ze toe om de prijzen in te stellen. Ze komt achteraan, na je laatste ronde.</p><button className="btn btn-primary" onClick={props.onAdd}><Plus size={15} /> Prijsuitreiking toevoegen</button></div></section>}
    {step && <section className="panel">
      <div className="panel-heading"><div><div className="eyebrow">JOUW PRIJZEN</div><h2>Wie wint wat?</h2></div><span className="max-points-pill">{props.teamCount} teams</span></div>
      <div className="prize-editor-wrap"><PrizeEditor start={ceremonyConfigOf(step).start} order={ceremonyConfigOf(step).order} prizes={step.ceremonyPrizes ?? []} onStart={(n) => props.onChange({ ceremonyStart: n, ceremonyPlaces: undefined })} onOrder={(o) => props.onChange({ ceremonyOrder: o, ceremonySecondApart: undefined })} onPrizes={(pz) => props.onChange({ ceremonyPrizes: pz })} /></div>
      <div className="sponsor-actions"><button className="btn btn-secondary" onClick={props.onRemove}><Trash2 size={15} /> Prijsuitreiking verwijderen</button></div>
    </section>}
  </div>;
}
