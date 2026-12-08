import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowDown, ArrowUp, CircleHelp, ClipboardList, Plus, RadioTower, Trophy, Trash2 } from 'lucide-react';
import type { Bundle, Round, Team, QuizEvent } from '../types';
import { fmtPoints, keyScore, scoreFor, standings } from '../lib/helpers';
import { isSupabaseConfigured } from '../lib/supabase';
import { EmptyState } from '../components/common';
import { isTiebreakRound, tiebreakAnswerText } from '../lib/tiebreak';
import { isValidPointsInput } from '../lib/pointsInput';

export function RoundsView(props: {
  bundle: Bundle;
  selectedRoundId: string;
  setSelectedRoundId: (v: string) => void;
  addRound: (e: FormEvent) => void;
  roundNameInput: string;
  setRoundNameInput: (v: string) => void;
  roundDescriptionInput: string;
  setRoundDescriptionInput: (v: string) => void;
  roundMaxInput: string;
  setRoundMaxInput: (v: string) => void;
  roundEditDrafts: Record<string, Partial<Round>>;
  setRoundEditDrafts: (v: Record<string, Partial<Round>> | ((old: Record<string, Partial<Round>>) => Record<string, Partial<Round>>)) => void;
  saveRoundPatch: (round: Round, patch: Partial<Round>) => void;
  moveRound: (r: Round, d: -1 | 1) => void;
  deleteRound: (r: Round) => void;
  onGoScores: () => void;
  addTiebreak: (answer: string) => void;
  saveTiebreakAnswer: (round: Round, answer: string) => void;
}) {
  const [tbAnswer, setTbAnswer] = useState('');
  const orderedRounds = [...props.bundle.rounds].sort((a, b) => a.round_order - b.round_order);
  return <div className="rounds-page-stack">
    <section className="panel round-manager-panel">
      <div className="panel-heading">
        <div><div className="eyebrow">VOORBEREIDING · STAP 2</div><h2><ClipboardList size={19} /> Bouw je rondes op</h2></div>
        <span className="panel-heading-note">{orderedRounds.length} rondes · pas volgorde aan met ↑ ↓</span>
      </div>
      <p className="panel-copy">Zet hier vooraf de volgorde en het maximum per ronde vast. Punten ingeven doe je straks apart, tijdens de quiz.</p>
      <form className="round-add-form" onSubmit={props.addRound}>
        <div className="round-add-main">
          <label>Naam ronde<input className="input" required placeholder="bv. Streekproducten" value={props.roundNameInput} onChange={(e) => props.setRoundNameInput(e.target.value)} /></label>
          <label>Beschrijving <span className="subtle-label">(optioneel)</span><input className="input" placeholder="Korte notitie voor de quizmaster" value={props.roundDescriptionInput} onChange={(e) => props.setRoundDescriptionInput(e.target.value)} /></label>
          <label className="max-point-field">Max. punten<input className="input" type="text" inputMode="decimal" required value={props.roundMaxInput} onChange={(e) => props.setRoundMaxInput(e.target.value)} /><small className="field-hint">Gebruik een komma of punt, maximaal 2 decimalen.</small></label>
        </div>
        <button className="btn btn-primary" type="submit"><Plus size={16} /> Ronde toevoegen</button>
      </form>
      {orderedRounds.length ? <div className="round-list">{orderedRounds.map((round, index) => {
        const draft = props.roundEditDrafts[round.id] ?? {};
        const isCurrent = props.bundle.event?.current_round_id === round.id;
        const nScores = props.bundle.scores.filter((score) => score.round_id === round.id).length;
        return <div className={`round-manager-row ${isCurrent ? 'round-manager-current' : ''}`} key={round.id}>
          <div className="round-order-badge">{String(index + 1).padStart(2, '0')}</div>
          <div className="round-manager-fields">
            <input className="inline-edit-input round-name-edit" aria-label={`Naam ${round.name}`} value={draft.name ?? round.name}
              onChange={(e) => props.setRoundEditDrafts((old) => ({ ...old, [round.id]: { ...old[round.id], name: e.target.value } }))}
              onBlur={() => { if (draft.name !== undefined && draft.name !== round.name && draft.name.trim()) props.saveRoundPatch(round, { name: draft.name.trim() }); }} />
            {isTiebreakRound(round) ? <label className="tiebreak-answer"><span>SCHIFTINGSVRAAG · JUIST ANTWOORD</span><input className="inline-edit-input" inputMode="decimal" aria-label="Juist antwoord schiftingsvraag" placeholder="bv. 1500" defaultValue={tiebreakAnswerText(round)} onBlur={(e) => { const value = e.target.value.trim(); if (value !== tiebreakAnswerText(round)) { if (!isValidPointsInput(value)) { e.currentTarget.value = tiebreakAnswerText(round); return; } props.saveTiebreakAnswer(round, value); } }} /></label> : (
            <input className="inline-edit-input round-description-edit" aria-label={`Beschrijving ${round.name}`} placeholder="Beschrijving van de ronde" value={draft.description ?? round.description}
              onChange={(e) => props.setRoundEditDrafts((old) => ({ ...old, [round.id]: { ...old[round.id], description: e.target.value } }))}
              onBlur={() => { if (draft.description !== undefined && draft.description !== round.description) props.saveRoundPatch(round, { description: draft.description }); }} />
            )}
          </div>
          {isTiebreakRound(round) ? <div className="round-max-edit"><span>TELT NIET MEE</span><small>alleen bij gelijke stand</small></div> : <label className="round-max-edit"><span>MAX PUNTEN</span><input type="number" min="0" step="0.5" value={draft.max_points ?? round.max_points}
            onChange={(e) => props.setRoundEditDrafts((old) => ({ ...old, [round.id]: { ...old[round.id], max_points: Number(e.target.value) } }))}
            onBlur={() => { if (draft.max_points !== undefined && draft.max_points !== round.max_points) props.saveRoundPatch(round, { max_points: Number(draft.max_points) }); }} /></label>}
          <div className="round-score-count"><strong>{nScores}</strong><small>scores</small></div>
          <div className="round-row-actions">
            <button className="icon-button" title="Omhoog" disabled={index === 0} onClick={() => props.moveRound(round, -1)}><ArrowUp size={15} /></button>
            <button className="icon-button" title="Omlaag" disabled={index === orderedRounds.length - 1} onClick={() => props.moveRound(round, 1)}><ArrowDown size={15} /></button>
            <button className="icon-button danger-icon" title="Ronde verwijderen" onClick={() => props.deleteRound(round)}><Trash2 size={15} /></button>
            {isCurrent && <span className="round-select-button current-button"><RadioTower size={14} /> Live</span>}
          </div>
        </div>;
      })}</div> : <EmptyState icon={ClipboardList} title="Nog geen rondes" text="Voeg hieronder de eerste ronde toe." />}
      {!orderedRounds.some(isTiebreakRound) && <div className="tiebreak-add">
        <div><strong>Schiftingsvraag (optioneel)</strong><p>Een vraag waarop het antwoord een getal is, bv. “Hoeveel inwoners telt onze gemeente?”. Bij <b>gelijke punten</b> wint het team waarvan het antwoord het dichtst bij het juiste antwoord ligt. Ze telt zelf niet mee voor de punten.</p></div>
        <label>Juist antwoord (getal)<input className="input" inputMode="decimal" placeholder="bv. 1500" value={tbAnswer} onChange={(e) => setTbAnswer(e.target.value)} /></label>
        <button className="btn btn-secondary" disabled={!isValidPointsInput(tbAnswer)} onClick={() => { props.addTiebreak(tbAnswer); setTbAnswer(''); }}><Plus size={15} /> Schiftingsvraag toevoegen</button>
      </div>}
      <div className="score-table-footer">
        <span><CircleHelp size={15} /> De volgorde hier bepaalt ook de voortgang in de presentatiemodus.</span>
        <button className="btn btn-primary" disabled={!orderedRounds.length} onClick={props.onGoScores}><Trophy size={15} /> Verder: bestanden uploaden <span>→</span></button>
      </div>
    </section>
  </div>;
}

