import { Plus, Sparkles, Trash2, Trophy } from 'lucide-react';
import type { Bundle, TimelineStep } from '../types';
import PrizeEditor from '../components/PrizeEditor';
import { ceremonyConfigOf, hasTiebreakPrize } from '../lib/ceremony';
import { standings } from '../lib/helpers';
import { isTiebreakRound, tiebreakAnswer, tiebreakWinner } from '../lib/tiebreak';

export function PrizesView(props: { bundle: Bundle; step: TimelineStep | undefined; teamCount: number; onAdd: () => void; onChange: (patch: Partial<TimelineStep>) => void; onRemove: () => void }) {
  const step = props.step;
  const tbRound = props.bundle.rounds.find(isTiebreakRound);
  const tbAnswer = tiebreakAnswer(tbRound);
  const tbGuesses = tbRound ? props.bundle.scores.filter((s) => s.round_id === tbRound.id).length : 0;
  const tbWinner = tiebreakWinner(standings(props.bundle));
  const tbPrizeOn = Boolean(step && hasTiebreakPrize(step.ceremonyPrizes));
  return <div className="prizes-page">
    {!step && <section className="panel"><div className="empty-state"><div className="empty-icon"><Trophy size={22} /></div><strong>Nog geen prijsuitreiking</strong><button className="btn btn-primary" onClick={props.onAdd}><Plus size={15} /> Prijsuitreiking toevoegen</button></div></section>}
    {step && <section className="panel">
      <div className="panel-heading"><div><h2>Wie wint wat?</h2></div><span className="max-points-pill">{props.teamCount} teams</span></div>
      <div className="prize-editor-wrap"><PrizeEditor start={ceremonyConfigOf(step).start} order={ceremonyConfigOf(step).order} prizes={step.ceremonyPrizes ?? []} onStart={(n) => props.onChange({ ceremonyStart: n, ceremonyPlaces: undefined })} onOrder={(o) => props.onChange({ ceremonyOrder: o, ceremonySecondApart: undefined })} onPrizes={(pz) => props.onChange({ ceremonyPrizes: pz })} /></div>
      {tbPrizeOn && <div className="prize-tiebreak-status">
        <Sparkles size={15} />
        {!tbRound ? <span>Nog geen schiftingsvraag. Voeg er een toe bij <b>Rondes</b>.</span>
          : tbAnswer === null ? <span>Vul het juiste antwoord in bij <b>Rondes → Schiftingsvraag</b>.</span>
          : tbGuesses === 0 ? <span>Nog geen antwoorden van teams ingevuld.</span>
          : <span>Dichtst bij het antwoord: <b>{tbWinner?.team.name ?? '—'}</b>{tbWinner?.guess != null ? ` (${tbWinner.guess})` : ''}. Juist antwoord: <b>{tbAnswer}</b>.</span>}
      </div>}
      <div className="sponsor-actions"><button className="btn btn-secondary" onClick={props.onRemove}><Trash2 size={15} /> Prijsuitreiking verwijderen</button></div>
    </section>}
  </div>;
}
