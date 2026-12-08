import { Check, CheckCircle2, CalendarDays, ClipboardList, ListChecks, MonitorPlay, RadioTower, Users, WifiOff, AlertTriangle } from 'lucide-react';
import type { Bundle, Tab } from '../types';
import type { PlanProblem } from '../lib/timeline';
import { isSupabaseConfigured } from '../lib/supabase';
import { isAudioAsset, isPdfAsset } from '../lib/helpers';
import { GUIDE } from '../lib/guide';

export function SetupView(props: {
  bundle: Bundle;
  problems: PlanProblem[];
  onGo: (tab: Tab) => void;
  onCopyCode: () => void;
  onCopyPresenterLink: () => void;
  onOpenPresenter: () => void;
  codes: Record<string, string> | null;
  onCopyText: (text: string, label: string) => void;
}) {
  const { bundle } = props;
  const pdfCount = bundle.assets.filter(isPdfAsset).length;
  const audioCount = bundle.assets.filter(isAudioAsset).length;
  const timeline = bundle.event?.quiz_timeline ?? [];
  const hasSponsors = timeline.some((x) => x.kind === 'sponsors' && x.assetId);
  const hasCeremony = timeline.some((x) => x.kind === 'ceremony');
  const planSteps = timeline.filter((x) => x.kind !== 'sponsors').length;
  const status: { done: boolean; text: string }[] = [
    { done: bundle.teams.length > 0, text: bundle.teams.length ? `${bundle.teams.length} teams op de lijst` : 'Nog geen teams' },
    { done: bundle.rounds.length > 0, text: bundle.rounds.length ? `${bundle.rounds.length} rondes met maximumpunten` : 'Nog geen rondes' },
    { done: pdfCount > 0, text: pdfCount || audioCount ? `${pdfCount} PDF’s · ${audioCount} muziekbestanden` : 'Nog geen PDF’s of muziek' },
    { done: planSteps > 0 && props.problems.length === 0, text: planSteps ? `${planSteps} stappen in je draaiboek` : 'Nog geen indeling' },
    { done: hasSponsors, text: hasSponsors ? 'Sponsorscherm ingesteld' : 'Geen sponsorscherm (optioneel)' },
    { done: hasCeremony, text: hasCeremony ? 'Prijsuitreiking staat in je draaiboek' : 'Geen prijsuitreiking (optioneel)' },
  ];
  const steps = GUIDE.map((g, i) => ({ number: String(g.n).padStart(2, '0'), title: g.title, text: status[i].text, done: status[i].done, action: g.label, tab: g.tab, optional: g.optional }));
  const doneCount = steps.filter((s) => s.done).length;
  const ready = steps.filter((s) => !s.optional).every((s) => s.done);
  const presentCount = bundle.teams.filter((t) => t.is_present === true).length;
  return <div className="setup-overview">
    <section className="setup-welcome panel"><div className="setup-welcome-copy"><div className="eyebrow">VOORBEREIDEN · VAN BOVEN NAAR ONDER</div><h2>{bundle.event?.name ?? 'Jouw quiz'} <span>staat klaar als alles groen is.</span></h2><p>Vul eerst alles in (teams, rondes, bestanden, draaiboek). Daarna druk je op <b>Start</b> en bedien je de hele avond met één knop: <b>Volgende</b>.</p><div className="setup-welcome-meta"><span><CalendarDays size={15} /> {bundle.event?.quiz_date ? new Date(`${bundle.event.quiz_date}T12:00:00`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Datum nog niet ingevuld'}</span><span><Users size={15} /> {bundle.teams.length} teams ({presentCount} aanwezig)</span><span><ClipboardList size={15} /> {bundle.rounds.length} rondes</span></div></div><div className="setup-welcome-mark"><div className="brand-mark"><img src="/klj-favicon.png" alt="KLJ-logo" /></div><small>QUIZ<br />CONTROL</small></div></section>

    <section className="panel setup-steps-panel"><div className="panel-heading"><div><div className="eyebrow">VOORBEREIDINGSCHECKLIST</div><h2><ListChecks size={19} /> Zes stappen om je quiz klaar te zetten</h2></div><span className="inline-count">{doneCount}/{steps.length}</span></div><div className="setup-steps-list">{steps.map((step) => <div className={`setup-step-row ${step.done ? 'setup-step-done' : ''}`} key={step.number}><div className="setup-step-number">{step.done ? <Check size={17} /> : step.number}</div><div className="setup-step-copy"><strong>{step.title}</strong><span>{step.text}</span></div><span className={`setup-step-state ${step.done ? 'is-done' : ''}`}>{step.done ? 'Klaar' : step.optional ? 'Optioneel' : 'Nog te doen'}</span><button className="btn btn-secondary btn-small" onClick={() => props.onGo(step.tab)}>{step.action} <span>→</span></button></div>)}</div></section>

    {props.problems.length > 0 && <section className="panel plan-problems"><div className="panel-heading"><div><div className="eyebrow">LET OP</div><h2><AlertTriangle size={19} /> Dit moet je nog nakijken in je draaiboek</h2></div></div><ul>{props.problems.slice(0, 8).map((p, i) => <li key={i}>{p.text}</li>)}</ul>{props.problems.length > 8 && <small>… en nog {props.problems.length - 8} andere.</small>}<button className="btn btn-secondary btn-small" onClick={() => props.onGo('plan')}>Naar het draaiboek <span>→</span></button></section>}

    {isSupabaseConfigured && bundle.event?.presenter_code && <section className="session-code-panel panel presenter-code-panel"><div><div className="eyebrow">STAP 05 · BEAMER VERBINDEN</div><h3>Open het beamerscherm</h3><p>Open dit op de computer die aan de beamer hangt. Het scherm toont alleen de presentatie, nooit de bediening. Code:</p></div><code>{bundle.event.presenter_code}</code><div className="session-code-actions"><button className="btn btn-secondary" onClick={props.onCopyPresenterLink}><ClipboardList size={15} /> Kopieer beamerlink</button><button className="btn btn-primary" onClick={props.onOpenPresenter}><MonitorPlay size={15} /> Open beamer</button></div></section>}
    {isSupabaseConfigured && props.codes && <section className="panel role-codes-panel"><div className="panel-heading"><div><div className="eyebrow">CODES PER ROL</div><h2><Users size={19} /> Eén login, vijf rollen</h2></div></div><p className="panel-copy">Iedereen logt in met de code van zijn rol. De host beheert alles; de andere rollen zien alleen hun eigen scherm. Deel enkel de code die bij iemand hoort.</p><div className="role-codes-grid">{([['host', 'Host'], ['operator', 'Bediening'], ['scores', 'Punten'], ['attendance', 'Aanwezigheid'], ['presenter', 'Beamer']] as [string, string][]).map(([key, label]) => <div className="role-code-row" key={key}><span>{label}</span><code>{props.codes?.[key] || '—'}</code><button className="btn btn-secondary btn-small" onClick={() => props.onCopyText(props.codes?.[key] ?? '', label)}><ClipboardList size={14} /> Kopieer</button></div>)}</div></section>}
    {isSupabaseConfigured && bundle.event?.session_code && <section className="session-code-panel panel"><div><div className="eyebrow">SAMENWERKEN</div><h3>Sessiecode</h3><p>Deel deze code met een medeorganisator om dezelfde quiz te openen.</p></div><code>{bundle.event.session_code}</code><button className="btn btn-secondary" onClick={props.onCopyCode}><ClipboardList size={15} /> Kopieer code</button></section>}
    {!isSupabaseConfigured && <div className="form-info setup-demo-note"><WifiOff size={16} /> Je zit in demomodus: alles blijft in deze browser en er is geen apart beamerscherm. In “Quiz bedienen” staat een kleine kopie van wat het publiek zou zien.</div>}

    <section className="setup-next-step"><div><div className="eyebrow">OP DE QUIZAVOND</div><h3>{ready ? 'Alles staat klaar.' : 'Werk eerst de checklist af.'}</h3><p>{ready ? 'Open de quizbediening, controleer wie aanwezig is en druk op Start. Daarna gebruik je alleen nog Volgende (of de pijltjestoetsen).' : 'Je kunt de bediening ook al openen om te kijken, maar de quiz starten werkt het best als alles groen is.'}</p></div><div className="setup-start-actions"><button className="btn btn-primary" onClick={() => props.onGo('live')}><RadioTower size={16} /> {ready ? <><CheckCircle2 size={16} /> Naar de quizbediening</> : 'Open quizbediening'} <span>→</span></button></div></section>
  </div>;
}
