import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { CircleHelp, ClipboardList, Cloud, Download, Palette, RadioTower, RefreshCw, RotateCcw, Save, Settings, Trash2 } from 'lucide-react';
import type { Bundle, QuizEvent } from '../types';
import { DEFAULT_SCREEN_BG, DEFAULT_SCREEN_TEXT, MIN_SCREEN_CONTRAST, normalizeScreenColor, resolveScreenTheme } from '../lib/screenColors';

export function SettingsView(props: { bundle: Bundle; onUpdate: (patch: Partial<QuizEvent>) => void; onExport: () => void; onResetDemo: () => void; onSwitchQuiz: () => void; onDuplicate: () => void; onDeleteQuiz: () => void; canDeleteQuiz: boolean; copying: boolean; isDemo: boolean }) {
  const [name, setName] = useState(props.bundle.event?.name ?? 'KLJ Quiz');
  const savedBg = normalizeScreenColor(props.bundle.event?.screen_bg_color, DEFAULT_SCREEN_BG);
  const savedText = normalizeScreenColor(props.bundle.event?.screen_text_color, DEFAULT_SCREEN_TEXT);
  const savedAutoContrast = props.bundle.event?.screen_auto_contrast !== false;
  const [screenBg, setScreenBg] = useState(savedBg);
  const [screenText, setScreenText] = useState(savedText);
  const [autoContrast, setAutoContrast] = useState(savedAutoContrast);
  useEffect(() => {
    setName(props.bundle.event?.name ?? 'KLJ Quiz');
  }, [props.bundle.event?.name]);
  useEffect(() => {
    setScreenBg(savedBg);
    setScreenText(savedText);
    setAutoContrast(savedAutoContrast);
  }, [savedBg, savedText, savedAutoContrast]);
  const theme = resolveScreenTheme(screenBg, screenText, autoContrast);
  const lowContrast = theme.contrast < MIN_SCREEN_CONTRAST;
  const resetColors = () => {
    setScreenBg(DEFAULT_SCREEN_BG);
    setScreenText(DEFAULT_SCREEN_TEXT);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.onUpdate({
      name: name.trim() || 'KLJ Quiz',
      screen_bg_color: screenBg === DEFAULT_SCREEN_BG ? null : screenBg,
      screen_text_color: screenText === DEFAULT_SCREEN_TEXT ? null : screenText,
      screen_auto_contrast: autoContrast,
    });
  };
  return <div className="settings-layout settings-layout-simple">
    <section className="panel settings-form-panel">
      <div className="panel-heading"><div><h2><Settings size={19} /> Algemene instellingen</h2></div></div>
      <form className="stack-form" onSubmit={submit}>
        <label>Naam van het evenement<input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <div className="settings-screen-colors">
          <div className="settings-screen-colors-head">
            <Palette size={17} />
            <div><strong>Beamerscherm</strong><small>Kleuren voor alle schermen van de beamer (wachten, pauze, tussenstand, prijsuitreiking, Zuipbeker en schiftingsvraag). Dia’s uit een PDF blijven ongewijzigd.</small></div>
          </div>
          <div className="screen-color-grid">
            <label className="screen-color-field">
              <span>Achtergrondkleur</span>
              <span className="screen-color-input">
                <input type="color" value={screenBg} onChange={(e) => setScreenBg(e.target.value.toLowerCase())} aria-label="Achtergrondkleur van de beamer" />
                <code>{screenBg.toUpperCase()}</code>
              </span>
            </label>
            <label className="screen-color-field">
              <span>Tekstkleur</span>
              <span className="screen-color-input">
                <input type="color" value={screenText} onChange={(e) => setScreenText(e.target.value.toLowerCase())} aria-label="Tekstkleur van de beamer" />
                <code>{screenText.toUpperCase()}</code>
              </span>
            </label>
          </div>
          <div className="screen-color-preview" style={{ background: theme.bg, color: theme.text }} aria-label="Voorbeeld van de beamerkleuren">
            <small>Voorbeeld beamer</small>
            <strong>Klaar</strong>
            <div className="screen-color-preview-card">
              <span className="screen-color-preview-badge" style={{ background: theme.accent, color: theme.accentText }}>1</span>
              <b>Teamnaam</b>
              <em style={{ color: theme.accent }}>24 pt</em>
            </div>
          </div>
          <label className="screen-contrast-toggle">
            <input type="checkbox" checked={autoContrast} onChange={(e) => setAutoContrast(e.target.checked)} />
            <span>
              <strong>Automatisch contrast aanpassen</strong>
              <small>Bij te weinig contrast maakt de beamer de tekst automatisch zwart of wit. Zet dit uit om altijd exact de gekozen tekstkleur te gebruiken.</small>
            </span>
          </label>
          <p className="field-hint">
            Contrast: {theme.effectiveContrast.toFixed(1)}:1 — {theme.textAdjusted
              ? 'te weinig contrast; op de beamer wordt de tekst automatisch zwart of wit gemaakt.'
              : lowContrast && !autoContrast
                ? 'te weinig contrast; automatische aanpassing staat uit, dus de beamer toont exact deze kleuren.'
                : theme.effectiveContrast >= 4.5 ? 'goed leesbaar.' : 'voldoende voor de grote tekst op de beamer.'}
          </p>
          {theme.textAdjusted && <div className="warning-box screen-color-warning"><CircleHelp size={18} /><div><strong>Tekstkleur aangepast voor leesbaarheid</strong><p>De gekozen tekstkleur is te weinig contrastrijk op deze achtergrond. De beamer gebruikt daarom automatisch {theme.text === '#ffffff' ? 'witte' : 'zwarte'} tekst.</p></div></div>}
          {lowContrast && !autoContrast && <div className="warning-box screen-color-warning"><CircleHelp size={18} /><div><strong>Weinig contrast</strong><p>De gekozen tekstkleur is moeilijk leesbaar op deze achtergrond. Automatische aanpassing staat uit, dus de beamer gebruikt exact jouw kleuren.</p></div></div>}
          <div className="screen-color-actions">
            <button className="btn btn-secondary btn-small" type="button" onClick={resetColors}><RotateCcw size={14} /> Standaardkleuren</button>
            <small className="field-hint">Klik op “Instellingen opslaan” om de kleuren toe te passen.</small>
          </div>
        </div>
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
