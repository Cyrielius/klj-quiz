import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { LockKeyhole, Plus, RadioTower, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import type { Bundle, Round, Team, QuizEvent } from '../types';
import { fmtPoints, keyScore, scoreFor, standings } from '../lib/helpers';
import { isSupabaseConfigured } from '../lib/supabase';

export function LoadingScreen({ label }: { label: string }) {
  return <div className="auth-screen"><div className="auth-card loading-card"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><RefreshCw className="spin" size={24} /><h2>{label}</h2><p>Even de quiz klaarzetten…</p></div></div>;
}
export function AnonymousAuthScreen(props: { error: string; onRetry: () => void }) {
  return <div className="auth-screen"><div className="auth-card loading-card"><div className="auth-brand"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><div><strong>KLJ QUIZ</strong><small>HOST CONTROL</small></div></div><div className="eyebrow">SESSIE OPSTARTEN</div><h1>Verbinden met de quiz.</h1><p>De website gebruikt een anonieme sessie. Je hebt geen account of e-mailadres nodig.</p>{props.error && <div className="form-error">{props.error}</div>}<button className="btn btn-primary btn-wide" onClick={props.onRetry}><RefreshCw size={16} /> Opnieuw proberen</button><div className="auth-footnote"><ShieldCheck size={15} /> Alleen wie de juiste quiz-sessiecode heeft, kan de sessie openen.</div></div></div>;
}

export function CreateEventScreen(props: {
  eventName: string;
  setEventName: (v: string) => void;
  eventDate: string;
  setEventDate: (v: string) => void;
  onCreate: (e: FormEvent) => void;
  sessionCodeInput: string;
  setSessionCodeInput: (v: string) => void;
  onJoin: (e: FormEvent) => void;
  joiningSession: boolean;
  notice: { text: string; kind: string } | null;
}) {
  return <div className="auth-screen session-landing"><div className="session-landing-inner">
    <div className="auth-brand landing-brand"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><div><strong>KLJ QUIZ</strong><small>QUIZ CONTROL</small></div></div>
    <div className="eyebrow">GEEN ACCOUNT · GEEN E-MAIL</div><h1>Hoe wil je starten?</h1><p className="landing-intro">Maak een nieuwe quiz klaar, of open een quiz die iemand anders al heeft opgezet. De sessiecode is de sleutel om samen te werken.</p>
    {props.notice && <div className={`form-${props.notice.kind === 'error' ? 'error' : 'info'} landing-notice`}>{props.notice.text}</div>}
    <div className="session-choice-grid">
      <section className="auth-card session-choice-card"><div className="step-marker">01</div><div className="eyebrow">QUIZORGANISATOR</div><h2>Nieuwe quiz opzetten</h2><p>Maak eerst de quiz aan. Daarna krijg je een sessiecode die je met andere organisatoren deelt.</p>
        <form className="stack-form" onSubmit={props.onCreate}><label>Naam van de quiz<input className="input" required value={props.eventName} onChange={(e) => props.setEventName(e.target.value)} placeholder="bv. KLJ Quiz 2026" /></label><label>Datum <span className="subtle-label">(optioneel)</span><input className="input" type="date" value={props.eventDate} onChange={(e) => props.setEventDate(e.target.value)} /></label><button className="btn btn-primary btn-wide" type="submit"><Plus size={16} /> Quiz aanmaken <span>→</span></button></form>
      </section>
      <section className="auth-card session-choice-card session-join-card"><div className="step-marker">02</div><div className="eyebrow">AL EEN QUIZ GESTART?</div><h2>Meedoen met een code</h2><p>Vul de code in die de organisator met je deelt. Je komt in dezelfde live quizomgeving terecht.</p>
        <form className="stack-form" onSubmit={props.onJoin}><label>Sessiecode<input className="input session-code-input" required autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={props.sessionCodeInput} onChange={(e) => props.setSessionCodeInput(e.target.value.toUpperCase().replace(/\s+/g, ''))} placeholder="bv. 8KQ4MZ2P" maxLength={12} /></label><button className="btn btn-secondary btn-wide" type="submit" disabled={props.joiningSession}>{props.joiningSession ? <><RefreshCw className="spin" size={15} /> Verbinden…</> : <><RadioTower size={16} /> Quiz openen <span>→</span></>}</button></form>
        <div className="auth-footnote"><ShieldCheck size={15} /> Deel de sessiecode alleen met mensen die de quiz mogen beheren. Iedereen met de code kan de quiz wijzigen.</div>
      </section>
    </div>
    <div className="session-privacy-note"><LockKeyhole size={15} /> De quiz wordt in Supabase opgeslagen. Sessiecodes vervangen de e-mail-login, niet de noodzaak om de database goed af te schermen.</div>
  </div></div>;
}

export function EmptyState({ icon: Icon, title, text, action, onClick }: { icon: typeof Users; title: string; text: string; action?: string; onClick?: () => void }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={22} /></div><strong>{title}</strong><p>{text}</p>{action && onClick && <button className="btn btn-secondary" onClick={onClick}><Plus size={15} />{action}</button>}</div>;
}
