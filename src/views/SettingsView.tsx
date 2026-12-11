import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CircleHelp, ClipboardList, Cloud, Download, RadioTower, RefreshCw, Save, Settings, Trash2 } from 'lucide-react';
import type { Bundle, Round, Team, QuizEvent } from '../types';
import { fmtPoints, keyScore, scoreFor, standings } from '../lib/helpers';
import { isSupabaseConfigured } from '../lib/supabase';
import { EmptyState } from '../components/common';

export function SettingsView(props: { bundle: Bundle; onUpdate: (patch: Partial<QuizEvent>) => void; onExport: () => void; onResetDemo: () => void; onSwitchQuiz: () => void; onDuplicate: () => void; onDeleteQuiz: () => void; canDeleteQuiz: boolean; copying: boolean; isDemo: boolean }) {
  const [name, setName] = useState(props.bundle.event?.name ?? 'KLJ Quiz');
  useEffect(() => {
    setName(props.bundle.event?.name ?? 'KLJ Quiz');
  }, [props.bundle.event?.name]);
  return <div className="settings-layout settings-layout-simple">
    <section className="panel settings-form-panel">
      <div className="panel-heading"><div><h2><Settings size={19} /> Algemene instellingen</h2></div></div>
      <form className="stack-form" onSubmit={(e) => { e.preventDefault(); props.onUpdate({ name: name.trim() || 'KLJ Quiz' }); }}>
        <label>Naam van het evenement<input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></label>
                <button className="btn btn-primary" type="submit"><Save size={16} /> Instellingen opslaan</button>
      </form>
    </section>
    <section className="panel settings-data-panel">
      <div className="panel-heading"><div><h2><Cloud size={19} /> Data beheren</h2></div></div>
      <button className="settings-tool-row" onClick={props.onExport}><span className="settings-tool-icon blue"><Download size={18} /></span><span><strong>Stand exporteren (CSV)</strong><small>Download teams, rondes en punten als spreadsheet.</small></span><span>→</span></button>
      {!props.isDemo && <button className="settings-tool-row" disabled={props.copying} onClick={props.onDuplicate}><span className="settings-tool-icon blue">{props.copying ? <RefreshCw size={18} className="spin" /> : <ClipboardList size={18} />}</span><span><strong>{props.copying ? 'Bezig met kopiëren…' : 'Quiz kopiëren voor een volgende editie'}</strong><small>Neemt rondes, bestanden en draaiboek mee. Teams en punten beginnen leeg.</small></span><span>→</span></button>}
      {!props.isDemo && <button className="settings-tool-row" onClick={props.onSwitchQuiz}><span className="settings-tool-icon orange"><RadioTower size={18} /></span><span><strong>Andere quiz openen</strong><small>Gebruik een sessiecode of maak een nieuwe quiz aan.</small></span><span>→</span></button>}
      {props.isDemo && <><div className="settings-divider" /><div className="warning-box"><CircleHelp size={18} /><div><strong>Dit is lokale demo-data</strong><p>Demo zonder Supabase.</p></div></div><button className="btn btn-secondary btn-wide" onClick={props.onResetDemo}><RefreshCw size={15} /> Demo resetten</button></>}
      {!props.isDemo && props.canDeleteQuiz && <><div className="settings-divider" /><button className="settings-tool-row settings-danger-row" onClick={props.onDeleteQuiz}><span className="settings-tool-icon red"><Trash2 size={18} /></span><span><strong>Deze quiz verwijderen</strong><small>Verwijdert de quiz met alle teams, rondes, scores en bestanden. Dit kan niet ongedaan worden gemaakt.</small></span><span>→</span></button></>}
    </section>
  </div>;
}
