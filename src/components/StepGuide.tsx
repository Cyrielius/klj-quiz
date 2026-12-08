import { ChevronLeft, ChevronRight, LayoutDashboard } from 'lucide-react';
import { GUIDE } from '../lib/guide';
import type { Tab } from '../types';

/** Top of every preparation page: where am I, what do I do here, and a way to the next step. */
export default function StepGuide({ index, done, onGo }: { index: number; done: boolean[]; onGo: (tab: Tab) => void }) {
  const step = GUIDE[index];
  const prev = GUIDE[index - 1];
  const next = GUIDE[index + 1];
  return <section className="step-guide" aria-label="Stappenplan">
    <ol className="step-guide-track">{GUIDE.map((g, i) => <li key={g.n}><button className={`step-dot ${i === index ? 'is-current' : ''} ${done[i] ? 'is-done' : ''}`} onClick={() => onGo(g.tab)} title={g.title}><span>{done[i] && i !== index ? '✓' : g.n}</span><em>{g.label}{g.optional ? ' (optioneel)' : ''}</em></button></li>)}</ol>
    <div className="step-guide-body">
      <div className="step-guide-text"><div className="eyebrow">STAP {step.n} VAN {GUIDE.length}{step.optional ? ' · OPTIONEEL' : ''}</div><h2>{step.title}</h2><p><b>Waarom:</b> {step.what}</p><p><b>Wat nu:</b> {step.todo}</p></div>
      <div className="step-guide-nav">
        <button className="btn btn-secondary btn-small" onClick={() => onGo('dashboard')}><LayoutDashboard size={14} /> Overzicht</button>
        {prev && <button className="btn btn-secondary btn-small" onClick={() => onGo(prev.tab)}><ChevronLeft size={14} /> {prev.label}</button>}
        {next ? <button className="btn btn-primary btn-small" onClick={() => onGo(next.tab)}>Volgende stap: {next.label} <ChevronRight size={14} /></button> : <button className="btn btn-primary btn-small" onClick={() => onGo('dashboard')}>Klaar: naar de controle <ChevronRight size={14} /></button>}
      </div>
    </div>
  </section>;
}
