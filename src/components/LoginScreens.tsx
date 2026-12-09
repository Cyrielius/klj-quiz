import type { FormEvent, ReactNode } from 'react';
import { ChevronLeft, ClipboardCheck, MonitorPlay, RadioTower, Settings2, Trophy } from 'lucide-react';

export type LoginRole = 'host' | 'operator' | 'scores' | 'attendance' | 'presenter';

export const LOGIN_ROLE_LABEL: Record<LoginRole, string> = {
  host: 'Host',
  operator: 'Bediening',
  scores: 'Punten',
  attendance: 'Aanwezigheid',
  presenter: 'Beamer',
};

const LOGIN_ROLE_HINT: Record<LoginRole, string> = {
  host: 'Beheer de quiz en de codes',
  operator: 'Start rondes en presentatie',
  scores: 'Voer de punten in',
  attendance: 'Vink teams af',
  presenter: 'Open het beamerscherm',
};

const LOGIN_ROLE_ICON: Record<LoginRole, typeof Settings2> = {
  host: Settings2,
  operator: RadioTower,
  scores: Trophy,
  attendance: ClipboardCheck,
  presenter: MonitorPlay,
};

/** Eerste scherm: rolkeuze met één korte regel context per rol. */
export function RolePickerScreen({ onPick }: { onPick: (role: LoginRole) => void }) {
  const roles: LoginRole[] = ['host', 'operator', 'scores', 'attendance', 'presenter'];
  return <div className="auth-screen role-picker-screen">
    <div className="role-picker">
      <header className="role-picker-brand">
        <div className="brand-mark"><img src="/klj-favicon.png" alt="" /></div>
        <strong>KLJ QUIZ</strong>
        <small>Rolkeuze</small>
      </header>
      <div className="role-picker-intro">
        <h1>Kies je rol</h1>
        <p>Elke rol heeft een eigen code. Scan de QR of vul de code in die je van de host kreeg.</p>
      </div>
      <div className="role-pick-grid">
        {roles.map((key) => {
          const Icon = LOGIN_ROLE_ICON[key];
          return <button key={key} className={`role-pick-card role-pick-${key}`} onClick={() => onPick(key)} type="button">
            <span className="role-pick-icon"><Icon size={24} /></span>
            <span className="role-pick-label">{LOGIN_ROLE_LABEL[key]}</span>
            <small>{LOGIN_ROLE_HINT[key]}</small>
          </button>;
        })}
      </div>
      <footer className="role-picker-foot"><span>KLJ Quiz</span><span>Eén code per rol</span></footer>
    </div>
  </div>;
}

/** Inlogscherm voor één rol: één codeveld. */
export function RoleLoginScreen(props: {
  role: LoginRole;
  code: string;
  setCode: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onBack: () => void;
  joining: boolean;
  notice: { text: string; kind: string } | null;
  hostCreate?: ReactNode;
}) {
  const Icon = LOGIN_ROLE_ICON[props.role];
  return <div className="auth-screen role-login-screen">
    <div className="role-login-card">
      <button className="role-login-back" type="button" onClick={props.onBack}><ChevronLeft size={16} /> Andere rol</button>
      <div className="role-login-head">
        <span className={`role-pick-icon role-pick-${props.role}`}><Icon size={24} /></span>
        <div><small>Inloggen</small><h1>{LOGIN_ROLE_LABEL[props.role]}</h1></div>
      </div>
      <p className="role-login-hint">Vul de code voor {LOGIN_ROLE_LABEL[props.role].toLowerCase()} in.</p>
      {props.notice && <div className={`form-${props.notice.kind === 'error' ? 'error' : 'info'}`}>{props.notice.text}</div>}
      <form className="stack-form" onSubmit={props.onSubmit}>
        <label>Code
          <input className="input session-code-input" required autoFocus autoCapitalize="characters" autoCorrect="off" spellCheck={false}
            value={props.code} onChange={(e) => props.setCode(e.target.value.toUpperCase().replace(/\s+/g, ''))} maxLength={12} />
        </label>
        <button className="btn btn-primary btn-wide" type="submit" disabled={props.joining}>{props.joining ? 'Bezig…' : 'Inloggen'}</button>
      </form>
      {props.hostCreate}
      <p className="role-login-foot">Geen code? Vraag ze aan de host of scan de QR-code op het dashboard.</p>
    </div>
  </div>;
}

/** Host: nieuwe quiz aanmaken, ingeklapt onder de login. */
export function HostCreatePanel(props: {
  open: boolean;
  onToggle: () => void;
  name: string;
  setName: (v: string) => void;
  onCreate: (e: FormEvent) => void;
}) {
  if (!props.open) return <button className="role-login-alt" type="button" onClick={props.onToggle}>Nieuwe quiz aanmaken</button>;
  return <form className="stack-form role-login-create" onSubmit={props.onCreate}>
    <label>Naam<input className="input" required value={props.name} onChange={(e) => props.setName(e.target.value)} /></label>
    <div className="role-login-create-actions">
      <button className="btn btn-secondary" type="button" onClick={props.onToggle}>Annuleren</button>
      <button className="btn btn-primary" type="submit">Aanmaken</button>
    </div>
  </form>;
}
