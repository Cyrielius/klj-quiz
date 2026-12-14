import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Link2, LoaderCircle, MonitorPlay, RefreshCw, Trophy, Users, Wine } from 'lucide-react';
import type { Bundle, Team, TimelineStep, ZuipbekerData } from '../types';
import { isOrderConfigured, findOrderSession, fetchOrderProducts, fetchOrderRows } from '../lib/orderClient';
import type { OrderProductInfo, OrderSessionInfo } from '../lib/orderClient';
import { buildZuipbekerData, computeZuipbekerTables, formatEuro, zuipbekerRanking } from '../lib/zuipbeker';
import type { ZuipbekerRow } from '../lib/zuipbeker';

interface Props {
  bundle: Bundle;
  busy: boolean;
  onSave: (data: ZuipbekerData) => Promise<boolean>;
  onSaveTable: (team: Team, table: number | null) => Promise<string | null>;
  onShow: (rows: ZuipbekerRow[], title: string) => void;
  onSetMode: (zuipbeker: boolean) => void;
  /** The ceremony step, so the host can choose where the zuipbeker screen appears. */
  step: TimelineStep | undefined;
  onPlacementChange: (placement: 'before' | 'after' | 'none') => void;
}

export function ZuipbekerView({ bundle, busy, onSave, onSaveTable, onShow, onSetMode, step, onPlacementChange }: Props) {
  const stored = bundle.event?.zuipbeker ?? {};
  const isZuipbeker = bundle.event?.mode === 'zuipbeker';
  const [code, setCode] = useState(stored.orderSessionCode ?? '');
  const [session, setSession] = useState<OrderSessionInfo | null>(
    stored.orderSessionId && stored.orderSessionCode
      ? { id: stored.orderSessionId, code: stored.orderSessionCode, event_name: stored.orderSessionName ?? '' }
      : null,
  );
  const [products, setProducts] = useState<OrderProductInfo[]>([]);
  const [selected, setSelected] = useState<string[]>(stored.includeProductIds ?? []);
  const [data, setData] = useState<ZuipbekerData>(stored);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [prizeDraft, setPrizeDraft] = useState(stored.winnerPrize ?? '');

  const rows = useMemo(() => zuipbekerRanking(bundle.teams, data), [bundle.teams, data]);
  const linked = Boolean(session?.id);
  const [tableDrafts, setTableDrafts] = useState<Record<string, string>>({});
  const [tableBusy, setTableBusy] = useState<Record<string, boolean>>({});
  const [tableError, setTableError] = useState('');
  const teamsByTable = useMemo(() => [...bundle.teams].sort((a, b) => (a.table_number ?? 9999) - (b.table_number ?? 9999) || a.team_number - b.team_number), [bundle.teams]);
  const duplicateTables = useMemo(() => {
    const seen = new Map<number, string>();
    const dup = new Set<string>();
    for (const team of teamsByTable) {
      if (!team.table_number) continue;
      const other = seen.get(team.table_number);
      if (other) { dup.add(other); dup.add(team.name); } else seen.set(team.table_number, team.name);
    }
    return [...dup];
  }, [teamsByTable]);

  const commitTable = async (team: Team) => {
    const raw = tableDrafts[team.id];
    if (raw === undefined) return;
    const trimmed = raw.trim();
    const value = trimmed === '' ? null : Number(trimmed);
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 999)) {
      setTableError(`Tafel voor ${team.name}: kies een getal tussen 1 en 999.`);
      return;
    }
    setTableError('');
    if (value === (team.table_number ?? null)) {
      setTableDrafts((old) => { const next = { ...old }; delete next[team.id]; return next; });
      return;
    }
    setTableBusy((old) => ({ ...old, [team.id]: true }));
    const error = await onSaveTable(team, value);
    setTableBusy((old) => ({ ...old, [team.id]: false }));
    if (error) setTableError(`Tafel voor ${team.name} opslaan mislukt: ${error}`);
    else setTableDrafts((old) => { const next = { ...old }; delete next[team.id]; return next; });
  };

  const loadProducts = useCallback(async (sessionCode: string) => {
    const list = await fetchOrderProducts(sessionCode);
    setProducts(list);
    return list;
  }, []);

  const refresh = useCallback(async (target: OrderSessionInfo, includeIds: string[]) => {
    setLoading(true);
    setError('');
    try {
      const orders = await fetchOrderRows(target.code);
      const tables = computeZuipbekerTables(orders, includeIds);
      const next = buildZuipbekerData(data, tables, {
        enabled: isZuipbeker,
        orderSessionId: target.id,
        orderSessionCode: target.code,
        orderSessionName: target.event_name,
        includeProductIds: includeIds,
      });
      setData(next);
      const ok = await onSave(next);
      if (!ok) setError('De zuipbeker-gegevens konden niet worden opgeslagen.');
      else setMessage(`Bijgewerkt: ${Object.keys(tables).length} tafels met bestellingen.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Bestellingen ophalen mislukt.');
    } finally {
      setLoading(false);
    }
  }, [bundle.event?.mode, data, onSave]);

  // On open, quietly refresh an already linked session (best effort).
  useEffect(() => {
    const savedId = stored.orderSessionId;
    const savedCode = stored.orderSessionCode;
    if (!savedId || !savedCode) return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await loadProducts(savedCode);
        if (cancelled) return;
        const ids = stored.includeProductIds ?? list.filter((p) => p.station === 'drink').map((p) => p.id);
        setSelected(ids);
        const orders = await fetchOrderRows(savedCode);
        if (cancelled) return;
        const tables = computeZuipbekerTables(orders, ids);
        const next = buildZuipbekerData(stored, tables, {
          enabled: isZuipbeker,
          orderSessionId: savedId,
          orderSessionCode: stored.orderSessionCode,
          orderSessionName: stored.orderSessionName,
          includeProductIds: ids,
        });
        setData(next);
        await onSave(next);
      } catch {
        /* No connection right now: keep the stored snapshot. */
      }
    })();
    return () => { cancelled = true; };
    // Only once per quiz; a manual “Verversen” updates the numbers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.event?.id]);

  const link = async () => {
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const found = await findOrderSession(code);
      if (!found) { setError('Geen bestelsessie gevonden met die code.'); return; }
      setSession(found);
      const list = await loadProducts(found.code);
      const nextSelected = stored.includeProductIds !== undefined
        ? stored.includeProductIds.filter((id) => list.some((p) => p.id === id))
        : list.filter((p) => p.station === 'drink').map((p) => p.id);
      setSelected(nextSelected);
      await refresh(found, nextSelected);
      setMessage(`Gekoppeld aan “${found.event_name}”.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Koppelen mislukt.');
    } finally {
      setLoading(false);
    }
  };

  const toggle = (id: string) => {
    setSelected((old) => old.includes(id) ? old.filter((x) => x !== id) : [...old, id]);
  };

  const applySelection = async () => {
    if (!session) return;
    await refresh(session, selected);
  };

  const show = () => {
    const title = data.orderSessionName ? `Zuipbeker · ${data.orderSessionName}` : 'Zuipbeker';
    onShow(rows, title);
  };

  const commitPrize = async () => {
    const nextPrize = prizeDraft.trim();
    if ((data.winnerPrize ?? '') === nextPrize) return;
    const next: ZuipbekerData = { ...data, winnerPrize: nextPrize || undefined };
    setData(next);
    const ok = await onSave(next);
    if (!ok) setError('De prijs voor de winnaar kon niet worden opgeslagen.');
    else setMessage('Prijs voor de winnaar opgeslagen.');
  };

  const drinks = products.filter((p) => p.station !== 'food');
  const food = products.filter((p) => p.station === 'food');
  const savedSelection = data.includeProductIds ?? [];
  const sameSelection = selected.length === savedSelection.length && selected.every((id) => savedSelection.includes(id));
  const selectedNames = products.filter((p) => selected.includes(p.id) && p.station !== 'food').map((p) => `${p.emoji ? `${p.emoji} ` : ''}${p.name}`);
  const selectDrinks = () => setSelected(drinks.map((p) => p.id));
  const clearSelection = () => setSelected([]);

  return <div className="zuipbeker-page">
    <section className="panel zuipbeker-mode">
      <label className="zuipbeker-mode-toggle">
        <input type="checkbox" checked={isZuipbeker} disabled={busy} onChange={(e) => onSetMode(e.target.checked)} />
        <span><b>Zuipbeker</b></span>
      </label>
      {step ? <label className="plan-wide zuipbeker-placement">Wanneer in de prijsuitreiking
        <select className="input select-input" value={step.ceremonyZuipbeker ?? 'none'} onChange={(e) => onPlacementChange(e.target.value as 'before' | 'after' | 'none')}>
          <option value="none">Niet automatisch tonen</option>
          <option value="before">Voor de prijsuitreiking</option>
          <option value="after">Na de prijsuitreiking</option>
        </select>
        <small className="subtle-label">{step.ceremonyZuipbeker === 'before' || step.ceremonyZuipbeker === 'after'
          ? 'De zuipbekerstand komt als aparte stap in het draaiboek te staan.'
          : 'Je kan de zuipbeker ook altijd manueel tonen met “Toon op beamer”.'}</small>
      </label> : <p className="subtle-label zuipbeker-placement-hint">Voeg eerst een prijsuitreiking toe om de zuipbeker automatisch in het draaiboek te zetten.</p>}
    </section>
    <section className="panel zuipbeker-prize">
      <div className="panel-heading"><div><h2><Trophy size={19} /> Prijs voor de winnaar</h2></div></div>
      <label className="plan-wide">Wat wint de winnaar?
        <input
          className="input"
          value={prizeDraft}
          placeholder="bv. een gevulde bierpul en eeuwige roem"
          onChange={(e) => setPrizeDraft(e.target.value)}
          onBlur={() => void commitPrize()}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        />
        <small className="subtle-label">Dit verschijnt op de winnaarskaart van de zuipbeker. Laat leeg om geen prijs te tonen.</small>
      </label>
    </section>
    <section className="panel zuipbeker-intro">
      <div className="panel-heading"><div><h2><Wine size={19} /> Wie heeft het meest besteed?</h2></div>{data.syncedAt && <span className="subtle-label">Laatst bijgewerkt: {new Date(data.syncedAt).toLocaleString('nl-BE')}</span>}</div>
      {!isOrderConfigured && <div className="form-error zuipbeker-config-warning"><AlertTriangle size={16} /> De koppeling is nog niet ingesteld. Voeg <code>VITE_ORDER_SUPABASE_URL</code> en <code>VITE_ORDER_SUPABASE_ANON_KEY</code> toe aan de omgeving en herlaad.</div>}
      <div className="zuipbeker-link-row">
        <label>Code van de bestelsessie
          <input className="input" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 12))} placeholder="bv. 123456" />
        </label>
        <button className="btn btn-primary" disabled={!isOrderConfigured || loading || code.trim().length < 4} onClick={() => void link()}><Link2 size={16} /> {session ? 'Opnieuw koppelen' : 'Koppelen'}</button>
        {session && <button className="btn btn-secondary" disabled={loading} onClick={() => void refresh(session, selected)}><RefreshCw size={16} className={loading ? 'spin' : ''} /> Verversen</button>}
      </div>
      {session && <p className="zuipbeker-session-info"><Check size={14} /> Gekoppeld aan <b>{session.event_name}</b> (code {session.code}).</p>}
      {error && <div className="form-error zuipbeker-error">{error}</div>}
      {message && <div className="form-info zuipbeker-message">{message}</div>}
    </section>

    <section className="panel zuipbeker-tables">
      <div className="panel-heading"><div><h2><Users size={19} /> Tafel per team</h2></div><span className="subtle-label">{teamsByTable.filter((t) => t.table_number).length}/{teamsByTable.length} gekoppeld</span></div>
      <p className="zuipbeker-tables-hint">Vul hier de tafel van elk team in. Zo staat op de zuipbekerpagina én op de beamer meteen welk team aan welke tafel zit.</p>
      <div className="zuipbeker-table-grid">
        {teamsByTable.map((team) => <label key={team.id} className={`zuipbeker-table-row ${team.table_number ? 'is-set' : ''}`}>
          <span>{team.name}</span>
          <input
            className="input"
            inputMode="numeric"
            maxLength={3}
            placeholder="—"
            value={tableDrafts[team.id] ?? (team.table_number ? String(team.table_number) : '')}
            disabled={tableBusy[team.id]}
            onChange={(e) => setTableDrafts((old) => ({ ...old, [team.id]: e.target.value.replace(/\D/g, '') }))}
            onBlur={() => void commitTable(team)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            aria-label={`Tafel voor ${team.name}`}
          />
        </label>)}
      </div>
      {duplicateTables.length > 0 && <div className="form-warning zuipbeker-table-warning"><AlertTriangle size={15} /> Twee teams staan op dezelfde tafel: {duplicateTables.join(', ')}.</div>}
      {tableError && <div className="form-error zuipbeker-error">{tableError}</div>}
    </section>

    {session && products.length > 0 && <section className="panel zuipbeker-products">
      <div className="panel-heading">
        <div>
          <h2><Check size={19} /> Wat telt mee voor de zuipbeker?</h2>
          <p className="zuipbeker-products-hint">Vink enkel de dranken aan die meetellen. Eten telt nooit mee.</p>
        </div>
        <div className="zuipbeker-products-actions">
          <button className="btn btn-secondary btn-small" disabled={loading} onClick={selectDrinks}>Alles</button>
          <button className="btn btn-secondary btn-small" disabled={loading || !selected.length} onClick={clearSelection}>Niets</button>
          <button className="btn btn-primary btn-small" disabled={loading || sameSelection} onClick={() => void applySelection()}>{sameSelection ? 'Toegepast' : 'Toepassen'}</button>
        </div>
      </div>
      <div className="zuipbeker-product-groups">
        {[['Dranken', drinks], ['Eten (telt nooit mee)', food]].map(([label, list]) => (list as OrderProductInfo[]).length > 0 && <div key={label as string} className="zuipbeker-product-group">
          <strong>{label as string}</strong>
          <div className="zuipbeker-product-grid">{(list as OrderProductInfo[]).map((p) => {
            const isFood = p.station === 'food';
            const on = selected.includes(p.id) && !isFood;
            return <label key={p.id} className={`zuipbeker-product ${on ? 'is-on' : ''} ${isFood ? 'is-food' : ''}`}>
              <input type="checkbox" checked={on} disabled={isFood} onChange={() => toggle(p.id)} />
              <span>{p.emoji ? `${p.emoji} ` : ''}{p.name}</span>
              <small>{formatEuro(Number(p.price) || 0)}</small>
            </label>;
          })}</div>
        </div>)}
      </div>
      <p className={`zuipbeker-footnote${sameSelection ? '' : ' is-pending'}`}>
        {sameSelection
          ? (selectedNames.length ? `Telt mee: ${selectedNames.join(', ')}.` : 'Er telt niets mee: de rangschikking blijft op nul staan.')
          : 'Deze keuze is nog niet toegepast. Druk op “Toepassen” om de rangschikking opnieuw te berekenen.'}
      </p>
    </section>}

    <section className="panel zuipbeker-ranking">
      <div className="panel-heading"><div><h2><Trophy size={19} /> {data.orderSessionName ? `Zuipbeker · ${data.orderSessionName}` : 'Zuipbeker'}</h2></div><button className="btn btn-primary btn-small" disabled={!rows.length} onClick={show}><MonitorPlay size={14} /> Toon op beamer</button></div>
      {rows.length ? <div className="table-wrap"><table className="data-table zuipbeker-table"><thead><tr><th>POS.</th><th>TEAM</th><th>TAFEL</th><th>BESTEDEN</th><th>GROOTSTE BESTELLING</th><th>BESTELLINGEN</th></tr></thead><tbody>{rows.map((row, i) => <tr key={`${row.table}-${row.name}`}><td><span className={`rank-badge ${i === 0 ? 'rank-1' : ''}`}>{i + 1}</span></td><td><strong>{row.name}</strong></td><td>{row.table ? `Tafel ${row.table}` : <span className="zuipbeker-no-table">Geen tafel</span>}</td><td><strong>{formatEuro(row.total)}</strong></td><td>{formatEuro(row.largestOrder)}</td><td>{row.orders}</td></tr>)}</tbody></table></div> : <div className="subtle-label zuipbeker-empty">Geen teams met een tafelnummer.</div>}
    </section>

    <button className="sr-only" disabled={busy || loading} onClick={() => void applySelection()}>Toepassen</button>
  </div>;
}
