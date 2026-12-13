import { ArrowRight, Plus, Sparkles, Trophy } from 'lucide-react';
import type { Bundle, TimelineStep } from '../types';
import DraftInput from '../components/DraftInput';
import { PRIZE_ANIMATIONS, TIEBREAK_PLACE } from '../lib/ceremony';
import type { Prize, PrizeAnimation } from '../lib/ceremony';
import { isTiebreakRound, tiebreakAnswer, tiebreakWinner } from '../lib/tiebreak';
import { fmtPoints, standings } from '../lib/helpers';

export type StepChange = Partial<TimelineStep> | ((step: TimelineStep) => Partial<TimelineStep>);

/**
 * The tiebreak question ("schiftingsvraag") has its own prize: it is not a place.
 * The question and the correct answer stay editable at Rondes; this tab only
 * shows the state and lets the host attach the extra prize.
 */
export function TiebreakView(props: {
  bundle: Bundle;
  step: TimelineStep | undefined;
  onAdd: () => void;
  onChange: (change: StepChange) => void;
  onGoRounds: () => void;
}) {
  const round = props.bundle.rounds.find(isTiebreakRound);
  const answer = tiebreakAnswer(round);
  const guesses = round ? props.bundle.scores.filter((s) => s.round_id === round.id).length : 0;
  const winner = tiebreakWinner(standings(props.bundle));
  const prizes = props.step?.ceremonyPrizes ?? [];
  const prize = prizes.find((p) => p.place === TIEBREAK_PLACE);
  const revealSteps = props.bundle.event?.quiz_timeline?.filter((s) => s.kind === 'pdf' && s.tiebreakReveal).length ?? 0;
  const placement = props.step?.ceremonyTiebreak ?? 'before';

  // Updater form: always builds on the newest saved prizes, so a quick second change never overwrites the first.
  const setPrize = (patch: Partial<Prize> | null) => props.onChange((current) => {
    const previous = current.ceremonyPrizes ?? [];
    const existing = previous.find((p) => p.place === TIEBREAK_PLACE);
    const rest = previous.filter((p) => p.place !== TIEBREAK_PLACE);
    return { ceremonyPrizes: patch ? [...rest, { place: TIEBREAK_PLACE, prize: '', animation: 'pop' as PrizeAnimation, ...existing, ...patch }] : rest };
  });

  return <div className="prizes-page">
    <section className="panel tiebreak-panel">
      <div className="panel-heading">
        <div><h2><Sparkles size={19} /> De schiftingsvraag</h2></div>
        <button className="btn btn-secondary btn-small" onClick={props.onGoRounds}>Vraag aanpassen <ArrowRight size={14} /></button>
      </div>
      {!round ? <div className="tiebreak-empty">
        <p>Er is nog geen schiftingsvraag. Voeg er een toe bij <b>Rondes</b>; ze telt als een aparte ronde en geeft nooit punten.</p>
        <button className="btn btn-primary btn-small" onClick={props.onGoRounds}><Plus size={14} /> Naar Rondes</button>
      </div> : <div className="tiebreak-facts">
        <div><span>Juist antwoord</span><strong>{answer === null ? 'Nog niet ingevuld' : fmtPoints(answer)}</strong></div>
        <div><span>Gokken ontvangen</span><strong>{guesses}</strong></div>
        <div><span>Dichtst bij</span><strong>{winner?.team.name ?? 'Nog niemand'}{winner?.guess != null ? ` (${fmtPoints(winner.guess)})` : ''}</strong></div>
      </div>}
      <p className="tiebreak-note">De schiftingsvraag geeft geen punten. Bij een gelijke stand wint de gok die het dichtst bij het juiste antwoord ligt.</p>
    </section>

    <section className="panel tiebreak-prize-panel">
      <div className="panel-heading"><div><h2><Trophy size={19} /> Aparte prijs</h2></div></div>
      {!props.step ? <>
        <p className="tiebreak-note">De prijs hoort bij de prijsuitreiking. Voeg die eerst toe.</p>
        <div className="sponsor-actions"><button className="btn btn-primary" onClick={props.onAdd}><Plus size={15} /> Prijsuitreiking toevoegen</button></div>
      </> : <>
        <label className="switch-row tiebreak-prize-toggle">
          <input type="checkbox" checked={Boolean(prize)} onChange={(e) => setPrize(e.target.checked ? { prize: '' } : null)} />
          <span><b>De schiftingsvraag wint een eigen prijs</b><small>Los van de plaatsen 1, 2, 3… Deze kaart komt als laatste in de prijsuitreiking.</small></span>
        </label>
        {prize && <div className="prize-tiebreak-row">
          <DraftInput className="input" placeholder="Prijs, bv. Een extra consumptie" value={prize.prize} onCommit={(text) => setPrize({ prize: text })} aria-label="Prijs voor de schiftingsvraag" />
          <select className="input select-input" value={prize.animation} onChange={(e) => setPrize({ animation: e.target.value as PrizeAnimation })} aria-label="Animatie voor de schiftingsvraag">{PRIZE_ANIMATIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
        </div>}
        {prize && !prize.prize.trim() && <p className="tiebreak-note is-pending">Nog geen prijsnaam: de kaart toont wel wie het dichtst bij het antwoord zat, maar zonder geschenk.</p>}

        <label className="plan-wide tiebreak-placement">Wanneer in de prijsuitreiking
          <select className="input select-input" value={placement} onChange={(e) => props.onChange({ ceremonyTiebreak: e.target.value as 'before' | 'after' | 'none' })}>
            <option value="before">Eerst de vraag en het antwoord, dan de prijzen</option>
            <option value="after">Eerst de prijzen, dan de vraag en het antwoord</option>
            <option value="none">Niet tonen in het draaiboek</option>
          </select>
        </label>
        <p className="tiebreak-note">{revealSteps > 0
          ? 'De vraag- en antwoordpagina’s verplaatsen meteen mee in het draaiboek.'
          : 'Er staan nog geen vraag- en antwoordpagina’s in het draaiboek. Stel die in bij Draaiboek → Schiftingsvraag.'}</p>
      </>}
    </section>
  </div>;
}
