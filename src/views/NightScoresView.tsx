import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, LoaderCircle, Trophy, Users } from 'lucide-react';
import type { Bundle, Round, Team } from '../types';
import { keyScore, scoreFor } from '../lib/helpers';
import { isValidPointsInput, parsePointsInput } from '../lib/pointsInput';
import { isTiebreakRound } from '../lib/tiebreak';

type SaveState = 'saving' | 'saved' | 'error';

interface Props {
  bundle: Bundle;
  selectedRoundId: string;
  setSelectedRoundId: (id: string) => void;
  /** Slaat één score op. Geeft null bij succes, anders een leesbare fout. */
  savePoints: (team: Team, round: Round, points: number | null) => Promise<string | null>;
  onExit?: () => void;
}

/** Punten invoeren zoals de losse scores-site: alleen velden, automatisch opslaan. */
export function NightScoresView({ bundle, selectedRoundId, setSelectedRoundId, savePoints, onExit }: Props) {
  const rounds = useMemo(() => [...bundle.rounds].sort((a, b) => a.round_order - b.round_order), [bundle.rounds]);
  const teams = useMemo(
    () => (bundle.event?.attendance_confirmed === true ? bundle.teams.filter((t) => t.is_present === true) : bundle.teams),
    [bundle.teams, bundle.event?.attendance_confirmed],
  );

  const activeRound = rounds.find((r) => r.id === selectedRoundId) ?? rounds[0] ?? null;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Record<string, SaveState>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const inputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  // Waarschuw wanneer iemand het venster sluit terwijl er nog niet-opgeslagen punten in de velden staan.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (Object.keys(draftsRef.current).length === 0) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  useEffect(() => {
    if (!rounds.length) return;
    if (!rounds.some((r) => r.id === selectedRoundId)) setSelectedRoundId(rounds[0].id);
  }, [rounds, selectedRoundId, setSelectedRoundId]);

  const setStatusFor = (key: string, value: SaveState | null) => {
    setStatus((old) => {
      const copy = { ...old };
      if (value) copy[key] = value;
      else delete copy[key];
      return copy;
    });
  };

  async function commit(team: Team, round: Round) {
    const key = keyScore(team.id, round.id);
    const raw = draftsRef.current[key];
    if (raw === undefined) return;
    const text = raw.trim();
    if (text !== '' && !isValidPointsInput(text)) {
      setStatusFor(key, 'error');
      setErrors((old) => ({ ...old, [key]: 'Gebruik een getal, bv. 7 of 7,5.' }));
      return;
    }
    const points = text === '' ? null : parsePointsInput(text);
    if (points !== null && points > Number(round.max_points)) {
      setStatusFor(key, 'error');
      setErrors((old) => ({ ...old, [key]: `Max. ${Number(round.max_points)} punten.` }));
      return;
    }

    setStatusFor(key, 'saving');
    setErrors((old) => { const copy = { ...old }; delete copy[key]; return copy; });
    const error = await savePoints(team, round, points);
    if (error) {
      setStatusFor(key, 'error');
      setErrors((old) => ({ ...old, [key]: error }));
      return;
    }
    setDrafts((old) => {
      if (old[key] !== raw) return old;
      const copy = { ...old };
      delete copy[key];
      return copy;
    });
    setStatusFor(key, 'saved');
    window.setTimeout(() => setStatus((old) => (old[key] === 'saved' ? (() => { const copy = { ...old }; delete copy[key]; return copy; })() : old)), 1600);
  }

  const focusNext = (teamIndex: number) => {
    const next = teams[teamIndex + 1];
    if (!next || !activeRound) return;
    inputsRef.current[keyScore(next.id, activeRound.id)]?.focus();
  };

  const filled = activeRound ? teams.filter((team) => {
    const key = keyScore(team.id, activeRound.id);
    return drafts[key] !== undefined ? String(drafts[key]).trim() !== '' : Boolean(scoreFor(bundle.scores, team.id, activeRound.id));
  }).length : 0;

  if (!rounds.length) {
    return (
      <main className="night-standalone">
        <div className="empty-state">
          <div className="empty-icon"><Trophy size={22} /></div>
          <strong>Nog geen rondes</strong>
          <p>De host moet eerst rondes aanmaken.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="night-standalone">
      <header className="night-head">
        <div>
          <h1>{bundle.event?.name ?? 'KLJ Quiz'}</h1>
        </div>
        <div className="night-head-right">
          <span className="night-saved"><Check size={14} /> Automatisch opgeslagen</span>
          {onExit && <button className="btn btn-secondary btn-small" onClick={onExit}>Sluiten</button>}
        </div>
      </header>

      <div className="night-round-tabs">
        {rounds.map((round, index) => (
          <button key={round.id} className={round.id === activeRound?.id ? 'is-active' : ''} onClick={() => setSelectedRoundId(round.id)}>
            <small>{index + 1}</small>
            <span>{round.name}</span>
            {isTiebreakRound(round) && <em>schifting</em>}
          </button>
        ))}
      </div>

      {activeRound && (
        <>
          <div className="night-round-meta">
            <span><Users size={14} /> {teams.length} teams</span>
            <span>{filled}/{teams.length} ingevuld</span>
            <span>Max. {Number(activeRound.max_points)} punten</span>
          </div>

          <div className="night-score-list">
            {teams.map((team, index) => {
              const key = keyScore(team.id, activeRound.id);
              const saved = scoreFor(bundle.scores, team.id, activeRound.id);
              const state = status[key];
              const value = drafts[key] ?? (saved ? String(saved.points).replace('.', ',') : '');
              return (
                <label key={team.id} className={`night-score-row ${state === 'error' ? 'has-error' : ''}`}>
                  <span className="night-team">
                    <b>{team.name}</b>
                    {team.table_number ? <small>Tafel {team.table_number}</small> : null}
                  </span>
                  <span className="night-input-wrap">
                    <input
                      ref={(el) => { inputsRef.current[key] = el; }}
                      className="night-score-input"
                      inputMode="decimal"
                      autoComplete="off"
                      value={value}
                      onChange={(e) => {
                        setDrafts((old) => ({ ...old, [key]: e.target.value }));
                        if (state === 'error') { setStatusFor(key, null); setErrors((old) => { const c = { ...old }; delete c[key]; return c; }); }
                      }}
                      onBlur={() => { if (draftsRef.current[key] !== undefined) void commit(team, activeRound); }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); focusNext(index); }
                      }}
                    />
                    <span className="night-save-state">
                      {state === 'saving' && <LoaderCircle size={15} className="spin" />}
                      {state === 'saved' && <Check size={15} />}
                      {state === 'error' && <CircleAlert size={15} />}
                    </span>
                  </span>
                  {errors[key] && <small className="night-error">{errors[key]}</small>}
                </label>
              );
            })}
            {!teams.length && <p className="night-empty">Nog geen deelnemende teams.</p>}
          </div>
        </>
      )}
    </main>
  );
}
