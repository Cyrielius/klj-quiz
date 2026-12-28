import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowDown, ArrowUp, Check, CircleHelp, RefreshCw, Save, Trophy, Users } from 'lucide-react';
import type { Bundle, Round, Team, QuizEvent } from '../types';
import { fmtPoints, keyScore, scoreFor, standings } from '../lib/helpers';
import { isValidPointsInput } from '../lib/pointsInput';
import { isTiebreakRound, tiebreakAnswer } from '../lib/tiebreak';
import { isSupabaseConfigured } from '../lib/supabase';
import { EmptyState } from '../components/common';

export function ScoringView(props: {
  bundle: Bundle;
  selectedRoundId: string;
  setSelectedRoundId: (v: string) => void;
  scoreDrafts: Record<string, string>;
  setScoreDrafts: (v: Record<string, string> | ((old: Record<string, string>) => Record<string, string>)) => void;
  saveScore: (t: Team, r: Round) => void;
  saveAllScores: () => void;
  savingScores: boolean;
}) {
  const orderedRounds = [...props.bundle.rounds].sort((a, b) => a.round_order - b.round_order);
  const selectedRound = orderedRounds.find((round) => round.id === props.selectedRoundId) ?? orderedRounds[0] ?? null;
  const [listFilter, setListFilter] = useState<'all' | 'scored' | 'missing'>('all');
  const presentTeams = props.bundle.event?.attendance_confirmed === true ? props.bundle.teams.filter((team) => team.is_present === true) : props.bundle.teams;
  const teamCount = presentTeams.length;
  // Hoeveel % is per ronde (en over de hele quiz) ingevuld? De schiftingsvraag telt mee:
  // pas wanneer elk team een gok heeft, staat de hele quiz op 100%.
  const roundProgress = orderedRounds.map((round) => {
    const scored = teamCount ? presentTeams.filter((team) => Boolean(scoreFor(props.bundle.scores, team.id, round.id))).length : 0;
    return { round, scored, pct: teamCount ? Math.round(scored / teamCount * 100) : 0 };
  });
  const totalCells = teamCount * orderedRounds.length;
  const filledCells = roundProgress.reduce((sum, item) => sum + item.scored, 0);
  const overallPct = totalCells ? Math.round(filledCells / totalCells * 100) : 0;
  const scoredCount = selectedRound ? presentTeams.filter((team) => !!scoreFor(props.bundle.scores, team.id, selectedRound.id)).length : 0;
  const filteredTeams = presentTeams.filter((team) => listFilter === 'all' || (listFilter === 'missing' ? !scoreFor(props.bundle.scores, team.id, selectedRound?.id ?? '') : !!scoreFor(props.bundle.scores, team.id, selectedRound?.id ?? '')));
  const isTb = isTiebreakRound(selectedRound);
  const tbAnswer = tiebreakAnswer(selectedRound);
  const tableRef = useRef<HTMLTableElement>(null);
  useEffect(() => {
    // New round: jump straight into the first empty field so you can just start typing.
    const inputs = Array.from(tableRef.current?.querySelectorAll<HTMLInputElement>('.score-input') ?? []);
    (inputs.find((i) => !i.value) ?? inputs[0])?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRound?.id]);
  const roundIndex = selectedRound ? orderedRounds.findIndex((r) => r.id === selectedRound.id) : -1;
  const nextRound = roundIndex >= 0 ? orderedRounds[roundIndex + 1] : undefined;
  const allScored = Boolean(selectedRound) && presentTeams.length > 0 && scoredCount === presentTeams.length && !Object.keys(props.scoreDrafts).some((key) => key.endsWith(`:${selectedRound!.id}`));
  const hasDrafts = selectedRound && Object.keys(props.scoreDrafts).some((key) => key.endsWith(`:${selectedRound.id}`));
  return <div className="rounds-page-stack">
    <section className="panel scoring-panel">
      <div className="panel-heading scoring-heading">
        <div><h2><Trophy size={19} /> Punten per team ingeven</h2></div>
      </div>
      <div className="scoring-toolbar">
        <label className="select-label">Ronde<select className="input select-input" value={selectedRound?.id ?? ''} onChange={(e) => props.setSelectedRoundId(e.target.value)}>
          {orderedRounds.map((round) => { const progress = roundProgress.find((item) => item.round.id === round.id); return <option key={round.id} value={round.id}>{round.round_order}. {round.name} — {progress?.pct ?? 0}% ingevuld</option>; })}
        </select></label>
        <div className="scoring-progress-group">
          <div className="round-progress-mini"><span>Scores ingevoerd</span><strong>{scoredCount} / {teamCount}</strong><div className="progress-track"><span style={{ width: `${teamCount ? scoredCount / teamCount * 100 : 0}%` }} /></div></div>
          <div className="round-progress-mini quiz-progress-mini"><span>Hele quiz</span><strong>{overallPct}% <small>({filledCells}/{totalCells})</small></strong><div className="progress-track"><span style={{ width: `${overallPct}%` }} /></div></div>
        </div>
      </div>
      {selectedRound && <div className="active-round-info"><div><span className="active-round-kicker">RONDE {String(selectedRound.round_order).padStart(2, '0')} VAN {orderedRounds.length}</span><strong>{selectedRound.name}</strong><span>{selectedRound.description || 'Geen beschrijving toegevoegd.'}</span></div><div className="max-points-pill">Maximum <b>{fmtPoints(Number(selectedRound.max_points))}</b> pt</div></div>}
      <div className="score-table-toolbar"><div className="score-filter-tabs"><button className={listFilter === 'all' ? 'selected' : ''} onClick={() => setListFilter('all')}>Alle aanwezigen <span>{presentTeams.length}</span></button><button className={listFilter === 'scored' ? 'selected' : ''} onClick={() => setListFilter('scored')}>Ingevuld</button><button className={listFilter === 'missing' ? 'selected' : ''} onClick={() => setListFilter('missing')}>Nog leeg</button></div><span className="subtle-label">Enter of Tab = volgende</span></div>
      {isTb && <div className="form-info tiebreak-note"><b>Schiftingsvraag.</b> {tbAnswer !== null ? <>Antwoord: <b>{fmtPoints(tbAnswer)}</b>.</> : <b>Vul het antwoord in bij Rondes.</b>}</div>}
      {selectedRound && filteredTeams.length ? <div className="table-wrap"><table ref={tableRef} className="data-table score-entry-table"><thead><tr><th>TEAM</th><th>HUIDIGE SCORE</th><th>MAX</th><th>PUNTEN INGEVEN</th><th>OPSLAAN</th></tr></thead><tbody>{filteredTeams.map((team) => {
        const score = scoreFor(props.bundle.scores, team.id, selectedRound.id);
        const key = keyScore(team.id, selectedRound.id);
        const draft = props.scoreDrafts[key];
        const dirty = draft !== undefined;
        return <tr key={team.id}><td><div className="team-cell"><span className={`team-avatar team-avatar-${(team.team_number - 1) % 4}`}>{String(team.team_number).padStart(2, '0')}</span><div><strong>{team.name}</strong><small>Team {team.team_number}</small></div></div></td><td>{score ? <strong className="score-current">{fmtPoints(Number(score.points))} <small>pt</small></strong> : <span className="empty-score">Nog niet ingevuld</span>}</td><td><span className="max-cell">{isTb ? '—' : fmtPoints(Number(selectedRound.max_points))}</span></td><td><div className="score-input-wrap"><input className={`score-input ${dirty ? 'score-input-dirty' : ''}`} aria-label={`Punten voor ${team.name}`} type="text" inputMode="decimal" maxLength={16} placeholder="—" value={draft ?? (score ? String(score.points).replace('.', ',') : '')} onChange={(e) => props.setScoreDrafts((old) => ({ ...old, [key]: e.target.value }))} onFocus={(e) => e.currentTarget.select()} onBlur={() => { if (dirty && (draft.trim() === '' || isValidPointsInput(draft))) void props.saveScore(team, selectedRound); }} onKeyDown={(e) => {
          const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('.score-entry-table .score-input'));
          const index = inputs.indexOf(e.currentTarget);
          if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); if (index < inputs.length - 1) inputs[index + 1].focus(); else e.currentTarget.blur(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); inputs[Math.max(0, index - 1)]?.focus(); }
        }} /><span>{isTb ? (() => { const raw = String(draft ?? scoreFor(props.bundle.scores, team.id, selectedRound.id)?.points ?? '').replace(',', '.'); const g = raw.trim() === '' ? NaN : Number(raw); return tbAnswer !== null && Number.isFinite(g) ? `verschil ${fmtPoints(Math.abs(g - tbAnswer))}` : ''; })() : 'pt'}</span></div></td><td><button className={`save-score-button ${dirty ? 'save-score-dirty' : ''}`} disabled={!dirty} onClick={() => void props.saveScore(team, selectedRound)}>{dirty ? <><Save size={14} /> Opslaan</> : <><Check size={14} /> OK</>}</button></td></tr>;
      })}</tbody></table></div> : <EmptyState icon={Users} title={!selectedRound ? 'Maak eerst rondes aan' : presentTeams.length ? 'Geen teams in dit filter' : 'Nog geen aanwezige teams'} text={!selectedRound ? 'Ga naar Rondes om je draaiboek in te stellen.' : 'Controleer de aanwezigheid of kies een ander filter.'} />}
      {allScored && <div className="form-info scoring-done"><Check size={16} /> Alles ingevuld.{nextRound && <button className="btn btn-primary btn-small" onClick={() => props.setSelectedRoundId(nextRound.id)}>Volgende ronde</button>}</div>}
      <div className="score-table-footer"><span><CircleHelp size={15} /> Scores worden per team én ronde bijgehouden.</span><button className="btn btn-primary" disabled={!hasDrafts || props.savingScores} onClick={() => void props.saveAllScores()}>{props.savingScores ? <RefreshCw size={15} className="spin" /> : <Save size={15} />} Alles opslaan voor deze ronde</button></div>
    </section>
  </div>;
}




