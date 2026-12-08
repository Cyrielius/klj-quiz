import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { RotateCcw, Check, CheckCircle2, CircleHelp, ListChecks, Pencil, Plus, Users, X, Trash2 } from 'lucide-react';
import type { Bundle, Round, Team, QuizEvent } from '../types';
import { fmtPoints, keyScore, scoreFor, standings } from '../lib/helpers';
import { isSupabaseConfigured } from '../lib/supabase';
import { EmptyState } from '../components/common';

/** Vast tafelnummer per team (voor de zuipbeker); pas opslaan bij blur/Enter. */
function TableNumberInput({ team, onCommit }: { team: Team; onCommit: (table: number | null) => void }) {
  const display = team.table_number ? String(team.table_number) : '';
  const [draft, setDraft] = useState(display);
  useEffect(() => setDraft(display), [display]);
  const commit = () => {
    const text = draft.trim();
    if (text !== '' && !/^\d{1,4}$/.test(text)) { setDraft(display); return; }
    const value = text === '' ? null : Number(text);
    if (value !== (team.table_number ?? null)) onCommit(value);
    else setDraft(display);
  };
  return <label className="team-table-input" title="Vast tafelnummer voor de zuipbeker">
    <small>TAFEL</small>
    <input className="input" inputMode="numeric" placeholder="—" value={draft} disabled={team.is_present !== true} onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 4))} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  </label>;
}

export function TeamsView(props: {
  bundle: Bundle;
  mode: 'roster' | 'attendance';
  setMode: (v: 'roster' | 'attendance') => void;
  teamName: string;
  setTeamName: (v: string) => void;
  teamContact: string;
  setTeamContact: (v: string) => void;
  addTeam: (e: FormEvent) => void;
  bulkTeamsOpen: boolean;
  setBulkTeamsOpen: (v: boolean) => void;
  bulkTeamsText: string;
  setBulkTeamsText: (v: string) => void;
  addBulkTeams: (e: FormEvent) => void;
  teamEditId: string | null;
  setTeamEditId: (v: string | null) => void;
  teamEditName: string;
  setTeamEditName: (v: string) => void;
  renameTeam: (team: Team) => void;
  deleteTeam: (team: Team) => void;
  toggleAttendance: (team: Team) => void;
  setTable: (team: Team, table: number | null) => void;
  markAllPresent: () => void;
  confirmAttendance: () => void;
  reopenAttendance: () => void;
  standing: ReturnType<typeof standings>;
  rounds: Round[];
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'present' | 'absent'>('all');
  const teamStandings = new Map(props.standing.map((row, index) => [row.team.id, { ...row, rank: index + 1 }]));
  const presentCount = props.bundle.teams.filter((team) => team.is_present === true).length;
  const isZuipbeker = props.bundle.event?.mode === 'zuipbeker';
  const visible = props.bundle.teams.filter((team) => {
    const matchesText = `${team.name} ${team.contact_name}`.toLowerCase().includes(query.toLowerCase());
    const matchesAttendance = filter === 'all' || (filter === 'present' ? team.is_present === true : team.is_present !== true);
    return matchesText && (props.mode === 'roster' || matchesAttendance);
  });
  const confirmed = props.bundle.event?.attendance_confirmed === true;

  return <div className="teams-page">
    <section className="panel teams-mode-panel">
      <div className="panel-heading"><div><div className="eyebrow">TEAMS · TWEE DUIDELIJKE MOMENTEN</div><h2>Beheer eerst de lijst. Vink aanwezigheid pas op de quizavond af.</h2></div><span className="inline-count">{props.bundle.teams.length} teams</span></div>
      <div className="team-mode-switch" role="tablist" aria-label="Teamworkflow">
        <button role="tab" aria-selected={props.mode === 'roster'} className={props.mode === 'roster' ? 'team-mode-tab is-active' : 'team-mode-tab'} onClick={() => props.setMode('roster')}><span className="team-mode-number">01</span><span><strong>Teams vooraf beheren</strong><small>Toevoegen, importeren of namen aanpassen</small></span><span className="team-mode-state">{props.bundle.teams.length ? `${props.bundle.teams.length} ingevoerd` : 'Nog leeg'}</span></button>
        <button role="tab" aria-selected={props.mode === 'attendance'} className={props.mode === 'attendance' ? 'team-mode-tab is-active' : 'team-mode-tab'} onClick={() => props.setMode('attendance')}><span className="team-mode-number">02</span><span><strong>Aanwezigheid op de avond</strong><small>Afvinken en de lijst bevestigen</small></span><span className={`team-mode-state ${confirmed ? 'mode-state-ready' : ''}`}>{confirmed ? 'Bevestigd' : `${presentCount}/${props.bundle.teams.length} aanwezig`}</span></button>
      </div>
    </section>

    <div className={`two-col-layout teams-layout ${props.mode === 'attendance' ? 'teams-layout-attendance' : 'teams-layout-roster'}`}>
      {props.mode === 'roster' && <section className="panel form-panel">
        <div className="panel-heading"><div><div className="eyebrow">VOORBEREIDING · VOORAF</div><h2><Plus size={19} /> Teams toevoegen</h2></div><span className="step-marker">01</span></div>
        <p className="panel-copy">Voeg alle ingeschreven ploegen toe vóór de quizavond. Je hoeft nu nog geen aanwezigheden te bevestigen.</p>
        <form className="stack-form" onSubmit={props.addTeam}>
          <label>Naam van het team<input className="input" placeholder="bv. De Kwissers" required value={props.teamName} onChange={(e) => props.setTeamName(e.target.value)} /></label>
          <label>Contactpersoon <span className="subtle-label">(optioneel)</span><input className="input" placeholder="Naam van de kapitein" value={props.teamContact} onChange={(e) => props.setTeamContact(e.target.value)} /></label>
          <button className="btn btn-primary btn-wide" type="submit"><Plus size={16} /> Team toevoegen</button>
        </form>
        <div className="form-divider"><span>OF</span></div>
        <button className="btn btn-secondary btn-wide" onClick={() => props.setBulkTeamsOpen(!props.bulkTeamsOpen)}><ListChecks size={16} /> {props.bulkTeamsOpen ? 'Bulk toevoegen sluiten' : 'Plak een volledige teamlijst'}</button>
        {props.bulkTeamsOpen && <form className="stack-form bulk-form" onSubmit={props.addBulkTeams}><label>Teamnamen <span className="subtle-label">(één per regel of gescheiden door komma’s)</span><textarea className="input textarea" rows={5} placeholder={'De Kwissers\nTeam T\nDe Breinbrekers'} value={props.bulkTeamsText} onChange={(e) => props.setBulkTeamsText(e.target.value)} /></label><button className="btn btn-primary btn-wide" type="submit"><Users size={16} /> Teams importeren</button></form>}
        <div className="tip-box"><CircleHelp size={17} /><div><strong>Tip</strong><p>Je hoeft geen e-mailadressen in te vullen. Een herkenbare teamnaam volstaat.</p></div></div>
        <button className="text-action roster-next-action" onClick={() => props.setMode('attendance')}><CheckCircle2 size={15} /> Klaar voor de quizavond? Naar aanwezigheid <span>→</span></button>
      </section>}

      <section className="panel teams-list-panel">
        <div className="panel-heading"><div><div className="eyebrow">{props.mode === 'roster' ? 'DEELNEMERSLIJST' : 'AANWEZIGHEIDSCHECK'}</div><h2>{props.mode === 'roster' ? 'Ingeschreven teams' : 'Wie is er?'} <span className="inline-count">{props.mode === 'roster' ? props.bundle.teams.length : `${presentCount}/${props.bundle.teams.length}`}</span></h2></div><div className="search-box"><input aria-label="Zoek team" placeholder="Zoek team…" value={query} onChange={(e) => setQuery(e.target.value)} /><Users size={16} /></div></div>
        {props.mode === 'attendance' && <>
          <p className="panel-copy">Vink af wie effectief aanwezig is en bevestig. Niet-aangevinkte teams tellen na bevestiging als afwezig. Komt er later nog een team binnen, vink het dan gewoon aan. Vergist? Met <b>Ongedaan maken</b> tellen weer alle teams mee.{isZuipbeker ? ' Geef elk aanwezig team ook zijn vaste tafelnummer; dat telt mee voor de zuipbeker.' : ''}</p>
          <div className="attendance-toolbar"><div className="score-filter-tabs"><button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}>Alle <span>{props.bundle.teams.length}</span></button><button className={filter === 'present' ? 'selected' : ''} onClick={() => setFilter('present')}>Aanwezig <span>{presentCount}</span></button><button className={filter === 'absent' ? 'selected' : ''} onClick={() => setFilter('absent')}>{confirmed ? 'Afwezig' : 'Nog niet afgevinkt'} <span>{props.bundle.teams.length - presentCount}</span></button></div><div className="attendance-toolbar-actions"><button className="btn btn-secondary btn-small" onClick={props.markAllPresent} disabled={!props.bundle.teams.length}><CheckCircle2 size={14} /> Iedereen aanwezig</button><button className="btn btn-primary btn-small" onClick={props.confirmAttendance} disabled={!presentCount || confirmed}><Check size={14} /> {confirmed ? 'Aanwezigheid bevestigd' : 'Bevestig aanwezigheid'}</button>{confirmed && <button className="btn btn-secondary btn-small" onClick={props.reopenAttendance} title="Haal de bevestiging weg: tot je opnieuw bevestigt, tellen alle teams mee"><RotateCcw size={14} /> Ongedaan maken</button>}</div></div>
        </>}
        {visible.length ? <div className="team-list">{visible.map((team) => {
          const standing = teamStandings.get(team.id);
          const isPresent = team.is_present === true;
          const absenceText = confirmed ? 'Afwezig' : 'Nog niet afgevinkt';
          return <div className={`team-row ${isPresent ? 'team-row-present' : 'team-row-absent'} ${props.mode === 'attendance' ? 'team-row-attendance' : 'team-row-roster'}`} key={team.id}>
            <span className={`team-avatar team-avatar-${(team.team_number - 1) % 4}`}>{team.team_number.toString().padStart(2, '0')}</span>
            <div className="team-row-main">
              {props.mode === 'roster' && props.teamEditId === team.id ? <form className="rename-inline" onSubmit={(e) => { e.preventDefault(); props.renameTeam(team); }}><input className="input" autoFocus value={props.teamEditName} onChange={(e) => props.setTeamEditName(e.target.value)} /><button className="icon-button good-icon" type="submit" title="Opslaan"><Check size={17} /></button><button className="icon-button" type="button" onClick={() => props.setTeamEditId(null)} title="Annuleren"><X size={17} /></button></form> : <><strong>{team.name}</strong><small>{team.contact_name || `Team ${team.team_number}`} · {props.mode === 'attendance' ? (isPresent ? 'Aanwezig gemarkeerd' : absenceText) : (isPresent ? 'Aanwezig gemarkeerd' : 'Aanwezigheid later afvinken')}</small></>}
            </div>
            {props.mode === 'attendance' && <label className={`attendance-toggle ${isPresent ? 'attendance-toggle-on' : ''}`} title={isPresent ? `${team.name} als afwezig markeren` : `${team.name} als aanwezig markeren`}><input type="checkbox" checked={isPresent} onChange={() => props.toggleAttendance(team)} /><span className="attendance-toggle-mark">{isPresent ? <Check size={13} /> : <Plus size={13} />}</span><span>{isPresent ? 'Aanwezig' : 'Markeer aanwezig'}</span></label>}
            {props.mode === 'attendance' && isZuipbeker && <TableNumberInput team={team} onCommit={(table) => props.setTable(team, table)} />}
            {props.mode === 'roster' && <span className={`presence-status-chip ${isPresent ? 'is-present' : ''}`}>{isPresent ? 'Aanwezig' : absenceText}</span>}
            {props.mode === 'roster' && <div className="team-row-actions">{props.teamEditId !== team.id && <button className="icon-button" title="Teamnaam wijzigen" onClick={() => { props.setTeamEditId(team.id); props.setTeamEditName(team.name); }}><Pencil size={15} /></button>}<button className="icon-button danger-icon" title="Team verwijderen" onClick={() => props.deleteTeam(team)}><Trash2 size={15} /></button></div>}
            {props.mode === 'attendance' && <div className="team-row-score"><small>STAND</small><strong>{fmtPoints(standing?.total ?? 0)} <span>pt</span></strong></div>}
          </div>;
        })}</div> : <EmptyState icon={Users} title={query ? 'Geen teams gevonden' : props.mode === 'roster' ? 'Nog geen teams toegevoegd' : 'Nog geen teams op de lijst'} text={query ? 'Pas je zoekterm aan.' : props.mode === 'roster' ? 'Voeg teams toe via het formulier of plak een volledige lijst.' : 'Ga eerst naar Teams vooraf beheren om de deelnemerslijst aan te vullen.'} action={props.mode === 'attendance' && !props.bundle.teams.length ? 'Teams vooraf toevoegen' : undefined} onClick={() => props.setMode('roster')} />}
        <div className="list-footer"><span><span className={`status-dot ${presentCount ? 'is-live' : ''}`} /> {presentCount} van {props.bundle.teams.length} teams gemarkeerd als aanwezig</span><span>{props.mode === 'roster' ? 'Je kan de lijst vooraf nog aanpassen.' : 'Aanwezigheid helpt bij de startcontrole; de quiz blijft werken als teams ontbreken.'}</span></div>
      </section>
    </div>
  </div>;
}

