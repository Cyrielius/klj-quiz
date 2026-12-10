import { useState } from 'react';
import { AlertTriangle, Check, ClipboardList, ExternalLink, ListChecks, MonitorPlay, Printer, RadioTower, Users, WifiOff } from 'lucide-react';
import type { Bundle, Tab } from '../types';
import type { PlanProblem } from '../lib/timeline';
import { isSupabaseConfigured } from '../lib/supabase';
import { isAudioAsset, isPdfAsset } from '../lib/helpers';
import { GUIDE } from '../lib/guide';
import { isTiebreakRound } from '../lib/tiebreak';
import { QRCode } from '../components/QRCode';
import codesFixSql from '../../supabase/migration-v17-codes-fix.sql?raw';

const ROLE_ROWS: [string, string][] = [
  ['host', 'Host'],
  ['operator', 'Bediening'],
  ['scores', 'Punten'],
  ['attendance', 'Aanwezigheid'],
];

function baseUrl() {
  return `${window.location.origin}${import.meta.env.BASE_URL ?? '/'}`;
}

function sqlEditorUrl() {
  const url = String(import.meta.env.VITE_SUPABASE_URL ?? '');
  const ref = url.match(/https:\/\/([^.]+)\.supabase\.co/)?.[1];
  return ref ? `https://supabase.com/dashboard/project/${ref}/sql/new` : 'https://supabase.com/dashboard';
}

export function SetupView(props: {
  bundle: Bundle;
  problems: PlanProblem[];
  onGo: (tab: Tab) => void;
  onCopyCode: () => void;
  onCopyPresenterLink: () => void;
  onOpenPresenter: () => void;
  codes: Record<string, string> | null;
  codesStatus: 'loading' | 'ready' | 'error';
  onCopyText: (text: string, label: string) => void;
}) {
  const { bundle } = props;
  const [sqlCopied, setSqlCopied] = useState(false);
  const quizRounds = bundle.rounds.filter((r) => !isTiebreakRound(r));
  const pdfCount = bundle.assets.filter(isPdfAsset).length;
  const audioCount = bundle.assets.filter(isAudioAsset).length;
  const timeline = bundle.event?.quiz_timeline ?? [];
  const hasSponsors = timeline.some((x) => x.kind === 'sponsors' && x.assetId);
  const hasCeremony = timeline.some((x) => x.kind === 'ceremony');
  const planSteps = timeline.filter((x) => x.kind !== 'sponsors').length;
  const status: { done: boolean; text: string }[] = [
    { done: bundle.teams.length > 0, text: bundle.teams.length ? `${bundle.teams.length} teams` : 'Geen teams' },
    { done: quizRounds.length > 0, text: quizRounds.length ? `${quizRounds.length} rondes` : 'Geen rondes' },
    { done: pdfCount > 0, text: pdfCount || audioCount ? `${pdfCount} PDF · ${audioCount} audio` : 'Geen bestanden' },
    { done: planSteps > 0 && props.problems.length === 0, text: planSteps ? `${planSteps} stappen` : 'Geen draaiboek' },
    { done: hasSponsors, text: hasSponsors ? 'Ingesteld' : 'Optioneel' },
    { done: hasCeremony, text: hasCeremony ? 'Ingesteld' : 'Optioneel' },
  ];
  const steps = GUIDE.map((g, i) => ({ number: String(g.n).padStart(2, '0'), title: g.title, text: status[i].text, done: status[i].done, action: g.label, tab: g.tab, optional: g.optional }));
  const doneCount = steps.filter((s) => s.done).length;
  const ready = steps.filter((s) => !s.optional).every((s) => s.done);
  const presentCount = bundle.teams.filter((t) => t.is_present === true).length;
  const origin = typeof window === 'undefined' ? '' : baseUrl();
  const roleCodes = props.codes;
  const printRows = ROLE_ROWS.map(([key, label]) => ({ key, label, code: roleCodes?.[key] ?? '', url: roleCodes?.[key] ? `${origin}?rol=${key}&code=${encodeURIComponent(roleCodes[key])}` : '' }));
  const presenterCode = bundle.event?.presenter_code ?? '';
  const presenterUrl = presenterCode ? `${origin}presenter.html?code=${encodeURIComponent(presenterCode)}` : '';
  const missing = ROLE_ROWS.filter(([key]) => !roleCodes?.[key]);
  const codesUnavailable = props.codesStatus === 'error' || (props.codesStatus === 'ready' && missing.length > 0);

  const copySql = () => {
    void navigator.clipboard.writeText(codesFixSql).then(() => setSqlCopied(true)).catch(() => setSqlCopied(false));
  };

  return <div className="setup-overview">
    {!ready && <section className="panel setup-steps-panel">
      <div className="panel-heading">
        <div><h2><ListChecks size={19} /> Voorbereiding</h2></div>
        <span className="inline-count">{doneCount}/{steps.length}</span>
      </div>
      <div className="setup-welcome-meta setup-meta-row">
        <span><Users size={15} /> {bundle.teams.length} teams · {presentCount} aanwezig</span>
        <span><ClipboardList size={15} /> {quizRounds.length} rondes</span>
      </div>
      <div className="setup-steps-list">{steps.map((step) => <div className={`setup-step-row ${step.done ? 'setup-step-done' : ''}`} key={step.number}>
        <div className="setup-step-number">{step.done ? <Check size={17} /> : step.number}</div>
        <div className="setup-step-copy"><strong>{step.title}</strong><span>{step.text}</span></div>
        <button className="btn btn-secondary btn-small" onClick={() => props.onGo(step.tab)}>{step.action}</button>
      </div>)}</div>
    </section>}

    {props.problems.length > 0 && <section className="panel plan-problems">
      <div className="panel-heading"><div><h2><AlertTriangle size={19} /> Draaiboek</h2></div><span className="inline-count">{props.problems.length}</span></div>
      <ul>{props.problems.slice(0, 8).map((p, i) => <li key={i}>{p.text}</li>)}</ul>
      <button className="btn btn-secondary btn-small" onClick={() => props.onGo('plan')}>Naar draaiboek</button>
    </section>}

    {isSupabaseConfigured && bundle.event?.presenter_code && <section className="panel codes-panel">
      <div className="panel-heading"><div><h2><Users size={19} /> Codes</h2></div>
        <button className="btn btn-secondary btn-small" onClick={() => window.print()}><Printer size={14} /> Afdrukken</button>
      </div>

      {codesUnavailable && <div className="codes-warning">
        <AlertTriangle size={18} />
        <div>
          <strong>Rolcodes ontbreken</strong>
          <span>Voer de database-update één keer uit. Daarna verschijnen alle codes en QR's, ook voor nieuwe quizzen.</span>
        </div>
        <div className="codes-warning-actions">
          <button className="btn btn-secondary btn-small" onClick={copySql}>{sqlCopied ? 'Gekopieerd' : 'Kopieer SQL'}</button>
          <a className="btn btn-primary btn-small" href={sqlEditorUrl()} target="_blank" rel="noreferrer"><ExternalLink size={13} /> SQL-editor</a>
        </div>
      </div>}

      <div className="role-codes-grid">
        {ROLE_ROWS.map(([key, label]) => {
          const code = props.codes?.[key] ?? '';
          const url = code ? `${origin}?rol=${key}&code=${encodeURIComponent(code)}` : '';
          return <div className="role-code-card" key={key}>
            <div className="role-code-top"><span>{label}</span><code>{code || (props.codesStatus === 'loading' ? '…' : 'Geen code')}</code></div>
            {url ? <QRCode value={url} size={104} /> : <div className="qr-empty">{props.codesStatus === 'loading' ? 'Laden…' : 'Geen QR'}</div>}
            <button className="btn btn-secondary btn-small" onClick={() => props.onCopyText(code, label)} disabled={!code}>Kopieer</button>
          </div>;
        })}
        <div className="role-code-card">
          <div className="role-code-top"><span>Beamer</span><code>{bundle.event.presenter_code}</code></div>
          <QRCode value={`${origin}presenter.html?code=${encodeURIComponent(bundle.event.presenter_code)}`} size={104} />
          <div className="role-code-actions">
            <button className="btn btn-secondary btn-small" onClick={props.onCopyPresenterLink}>Link</button>
            <button className="btn btn-primary btn-small" onClick={props.onOpenPresenter}><MonitorPlay size={14} /> Open</button>
          </div>
        </div>
      </div>
      {bundle.event.session_code && <div className="session-inline">
        <span>Sessiecode</span><code>{bundle.event.session_code}</code>
        <button className="btn btn-secondary btn-small" onClick={props.onCopyCode}>Kopieer</button>
      </div>}
    </section>}

    {!isSupabaseConfigured && <div className="form-info setup-demo-note"><WifiOff size={16} /> Demo: alles blijft in deze browser.</div>}

    <div className="setup-start-actions">
      <button className="btn btn-primary" onClick={() => props.onGo('live')}><RadioTower size={16} /> Naar de quizbediening</button>
    </div>

    {/* Enkel zichtbaar bij afdrukken */}
    <section className="qr-print">
      <header className="qr-print-head">
        <div className="brand-mark"><img src="/klj-favicon.png" alt="" /></div>
        <div><strong>KLJ QUIZ</strong><span>{bundle.event?.name ?? ''}</span></div>
      </header>
      <div className="qr-print-grid">
        {printRows.map((row) => row.code && <div className="qr-print-card" key={row.key}>
          <strong>{row.label}</strong>
          <QRCode value={row.url} size={150} />
          <code>{row.code}</code>
          <small>{row.url}</small>
        </div>)}
        {presenterCode && <div className="qr-print-card">
          <strong>Beamer</strong>
          <QRCode value={presenterUrl} size={150} />
          <code>{presenterCode}</code>
          <small>{presenterUrl}</small>
        </div>}
      </div>
    </section>
  </div>;
}
