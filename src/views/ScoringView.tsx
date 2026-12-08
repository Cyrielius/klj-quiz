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
        <div><div className="eyebrow">TIJDENS DE QUIZ · PUNTENTELLING</div><h2><Trophy size={19} /> Punten per team ingeven</h2></div>
      </div>
      <p className="panel-copy">Kies een ronde en vul per team de punten in. De aanwezigheidscheck is informatief en blokkeert de quiz niet; vóór de lijst bevestigd is, blijven alle teams beschikbaar.</p>
      <ScoresSiteHint code={props.bundle.event?.session_code} />
      {props.bundle.event?.attendance_confirmed === true && <div className="form-info scoring-attendance-info"><Users size={16} /> De startcontrole is bevestigd. Teams die als afwezig gemarkeerd zijn, worden standaard niet in de scorelijst getoond.</div>}
      <div className="scoring-toolbar">
        <label className="select-label">Ronde<select className="input select-input" value={selectedRound?.id ?? ''} onChange={(e) => props.setSelectedRoundId(e.target.value)}>
          {orderedRounds.map((round) => <option key={round.id} value={round.id}>{round.round_order}. {round.name}</option>)}
        </select></label>
        <div className="round-progress-mini"><span>Scores ingevoerd</span><strong>{scoredCount} / {presentTeams.length}</strong><div className="progress-track"><span style={{ width: `${presentTeams.length ? scoredCount / presentTeams.length * 100 : 0}%` }} /></div></div>
      </div>
      {selectedRound && <div className="active-round-info"><div><span className="active-round-kicker">RONDE {String(selectedRound.round_order).padStart(2, '0')} VAN {orderedRounds.length}</span><strong>{selectedRound.name}</strong><span>{selectedRound.description || 'Geen beschrijving toegevoegd.'}</span></div><div className="max-points-pill">Maximum <b>{fmtPoints(Number(selectedRound.max_points))}</b> pt</div></div>}
      <div className="score-table-toolbar"><div className="score-filter-tabs"><button className={listFilter === 'all' ? 'selected' : ''} onClick={() => setListFilter('all')}>Alle aanwezigen <span>{presentTeams.length}</span></button><button className={listFilter === 'scored' ? 'selected' : ''} onClick={() => setListFilter('scored')}>Ingevuld</button><button className={listFilter === 'missing' ? 'selected' : ''} onClick={() => setListFilter('missing')}>Nog leeg</button></div><span className="subtle-label">Typ, dan Enter of Tab: het team wordt vanzelf opgeslagen en je springt naar het volgende.</span></div>
      {isTb && <div className="form-info tiebreak-note"><b>Schiftingsvraag.</b> Vul in wat elk team schreef (een getal). {tbAnswer !== null ? <>Het juiste antwoord is <b>{fmtPoints(tbAnswer)}</b>.</> : <b>Vul eerst het juiste antwoord in bij Rondes.</b>} Dit telt niet mee als punten: bij gelijke punten wint het team dat het dichtst zit.</div>}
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
      {allScored && <div className="form-info scoring-done"><Check size={16} /> Alle punten voor deze ronde staan erin.{nextRound && <button className="btn btn-primary btn-small" onClick={() => props.setSelectedRoundId(nextRound.id)}>Volgende ronde: {nextRound.name} →</button>}</div>}
      <div className="score-table-footer"><span><CircleHelp size={15} /> Scores worden per team én ronde bijgehouden.</span><button className="btn btn-primary" disabled={!hasDrafts || props.savingScores} onClick={() => void props.saveAllScores()}>{props.savingScores ? <RefreshCw size={15} className="spin" /> : <Save size={15} />} Alles opslaan voor deze ronde</button></div>
    </section>
  </div>;
}




/** Others can type in points on the separate scores site (handy on phones, in parallel with you). */
function ScoresSiteHint({ code }: { code?: string }) {
  const url = (import.meta.env.VITE_SCORES_URL as string | undefined)?.trim();
  const [copied, setCopied] = useState(false);
  if (!url) return null;
  const copy = () => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }); };
  return <div className="form-info scores-site-hint"><Users size={16} /> <span>Wil je dat iemand anders de punten ingeeft? Die gaat naar <b>{url.replace(/^https?:\/\//, '')}</b> en vult de code <b>{code || '(zie Instellingen)'}</b> in. Alles komt hier meteen binnen.</span> <button className="btn btn-secondary btn-small" onClick={copy}>{copied ? 'Gekopieerd' : 'Link kopiëren'}</button> <a className="btn btn-secondary btn-small" href={url} target="_blank" rel="noreferrer">Openen</a></div>;
}
