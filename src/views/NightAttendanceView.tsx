import { useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, LoaderCircle, UserCheck, Users } from 'lucide-react';
import type { Bundle, Team } from '../types';

interface Props {
  bundle: Bundle;
  saveAttendance: (team: Team, present: boolean, tableNumber: number | null) => Promise<string | null>;
  markAllPresent: () => Promise<void>;
  confirmAttendance: () => Promise<void>;
  reopenAttendance: () => Promise<void>;
  onExit?: () => void;
}

/** Aanwezigheid + vaste tafel per team. */
export function NightAttendanceView({ bundle, saveAttendance, markAllPresent, confirmAttendance, reopenAttendance, onExit }: Props) {
  const teams = useMemo(() => [...bundle.teams].sort((a, b) => a.team_number - b.team_number), [bundle.teams]);
  const [tableDrafts, setTableDrafts] = useState<Record<string, string>>({});
  const tableDraftsRef = useRef(tableDrafts);
  tableDraftsRef.current = tableDrafts;
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [bulkBusy, setBulkBusy] = useState(false);

  const present = teams.filter((t) => t.is_present === true);
  const confirmed = bundle.event?.attendance_confirmed === true;
  const zuipbeker = bundle.event?.mode === 'zuipbeker';
  const missingTables = zuipbeker ? present.filter((t) => !t.table_number).length : 0;

  async function update(team: Team, nextPresent: boolean, tableNumber: number | null): Promise<string | null> {
    setBusy((old) => ({ ...old, [team.id]: true }));
    setErrors((old) => { const copy = { ...old }; delete copy[team.id]; return copy; });
    const error = await saveAttendance(team, nextPresent, tableNumber);
    setBusy((old) => { const copy = { ...old }; delete copy[team.id]; return copy; });
    if (error) setErrors((old) => ({ ...old, [team.id]: error }));
    return error;
  }

  async function commitTable(team: Team) {
    const raw = tableDraftsRef.current[team.id];
    if (raw === undefined) return;
    const text = raw.trim();
    if (text !== '' && !/^\d{1,4}$/.test(text)) {
      setErrors((old) => ({ ...old, [team.id]: 'Gebruik enkel cijfers.' }));
      return;
    }
    const table = text === '' ? null : Number(text);
    if (table === team.table_number) {
      setTableDrafts((old) => { const copy = { ...old }; delete copy[team.id]; return copy; });
      return;
    }
    const error = await update(team, team.is_present === true, table);
    // Keep the typed value when saving failed, so the host can correct and retry.
    if (!error) setTableDrafts((old) => { const copy = { ...old }; delete copy[team.id]; return copy; });
  }

  return (
    <main className="night-standalone">
      <header className="night-head">
        <div>
          <h1>{bundle.event?.name ?? 'KLJ Quiz'}</h1>
        </div>
        <div className="night-head-right">
          <span className={`night-status-pill ${confirmed ? 'is-done' : ''}`}>
            {confirmed ? <><Check size={14} /> Bevestigd</> : `${present.length}/${teams.length} aanwezig`}
          </span>
          {onExit && <button className="btn btn-secondary btn-small" onClick={onExit}>Sluiten</button>}
        </div>
      </header>

      <p className="night-hint">Tafelnummer per team</p>

      <div className="night-attendance-actions">
        <button className="btn btn-secondary btn-small" disabled={bulkBusy || !teams.length} onClick={async () => { setBulkBusy(true); await markAllPresent(); setBulkBusy(false); }}>
          {bulkBusy ? <LoaderCircle size={14} className="spin" /> : <UserCheck size={14} />} Alles aanwezig
        </button>
        {!zuipbeker && !confirmed && (
          <button className="btn btn-primary btn-small" disabled={!present.length} onClick={() => void confirmAttendance()}>
            <Check size={14} /> Aanwezigheid bevestigen
          </button>
        )}
        {zuipbeker && !confirmed && (
          <button className="btn btn-primary btn-small" disabled={!present.length || missingTables > 0} onClick={() => void confirmAttendance()}>
            <Check size={14} /> Bevestigen {missingTables > 0 ? `(${missingTables} tafels ontbreken)` : ''}
          </button>
        )}
        {confirmed && <span className="night-status-pill is-done"><Check size={14} /> Aanwezigheid bevestigd</span>}
        {confirmed && <button className="btn btn-secondary btn-small" onClick={() => void reopenAttendance()}>Heropenen</button>}
      </div>

      <div className="night-attendance-list">
        {teams.map((team) => {
          const state = team.is_present === true;
          const error = errors[team.id];
          const value = tableDrafts[team.id] ?? (team.table_number ? String(team.table_number) : '');
          return (
            <div key={team.id} className={`night-attendance-row ${state ? 'is-present' : ''} ${error ? 'has-error' : ''}`}>
              <button
                className={`night-present-toggle ${state ? 'is-on' : ''}`}
                onClick={() => void update(team, !state, team.table_number ?? null)}
                aria-pressed={state}
              >
                {busy[team.id] ? <LoaderCircle size={17} className="spin" /> : state ? <Check size={17} /> : <span />}
              </button>
              <span className="night-team">
                <b>{team.name}</b>
                <small>{team.contact_name || `Team ${team.team_number}`}</small>
              </span>
              <span className="night-table-field">
                <label>Tafel</label>
                <input
                  className="input"
                  inputMode="numeric"
                  placeholder="—"
                  value={value}
                  onChange={(e) => setTableDrafts((old) => ({ ...old, [team.id]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                  onBlur={() => void commitTable(team)}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                />
              </span>
              {error && <small className="night-error"><CircleAlert size={13} /> {error}</small>}
            </div>
          );
        })}
        {!teams.length && <p className="night-empty"><Users size={16} /> Nog geen teams. De host voegt ze toe bij de voorbereiding.</p>}
      </div>
    </main>
  );
}
