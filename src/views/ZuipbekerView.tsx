import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Link2, LoaderCircle, MonitorPlay, RefreshCw, Trophy, Wine } from 'lucide-react';
import type { Bundle, ZuipbekerData } from '../types';
import { isOrderConfigured, findOrderSession, fetchOrderProducts, fetchOrderRows } from '../lib/orderClient';
import type { OrderProductInfo, OrderSessionInfo } from '../lib/orderClient';
import { buildZuipbekerData, computeZuipbekerTables, formatEuro, zuipbekerRanking } from '../lib/zuipbeker';
import type { ZuipbekerRow } from '../lib/zuipbeker';

interface Props {
  bundle: Bundle;
  busy: boolean;
  onSave: (data: ZuipbekerData) => Promise<boolean>;
  onShow: (rows: ZuipbekerRow[], title: string) => void;
  onSetMode: (zuipbeker: boolean) => void;
}

export function ZuipbekerView({ bundle, busy, onSave, onShow, onSetMode }: Props) {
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

  const rows = useMemo(() => zuipbekerRanking(bundle.teams, data), [bundle.teams, data]);
  const linked = Boolean(session?.id);

  const loadProducts = useCallback(async (sessionId: string) => {
    const list = await fetchOrderProducts(sessionId);
    setProducts(list);
    return list;
  }, []);

  const refresh = useCallback(async (target: OrderSessionInfo, includeIds: string[]) => {
    setLoading(true);
    setError('');
    try {
      const orders = await fetchOrderRows(target.id);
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
    if (!savedId) return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await loadProducts(savedId);
        if (cancelled) return;
        const ids = stored.includeProductIds ?? list.filter((p) => p.station === 'drink').map((p) => p.id);
        setSelected(ids);
        const orders = await fetchOrderRows(savedId);
        if (cancelled) return;
        const tables = computeZuipbekerTables(orders, ids);
        const next = buildZuipbekerData({}, tables, {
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
      const list = await loadProducts(found.id);
      const nextSelected = stored.includeProductIds?.length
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

  const drinks = products.filter((p) => p.station !== 'food');
  const food = products.filter((p) => p.station === 'food');

  return <div className="zuipbeker-page">
    <section className="panel zuipbeker-mode">
      <label className="zuipbeker-mode-toggle">
        <input type="checkbox" checked={isZuipbeker} disabled={busy} onChange={(e) => onSetMode(e.target.checked)} />
        <span><b>Deze quizavond telt als zuipbeker</b><small> Elk team krijgt bij aankomst één vaste tafel. De winnaar is het team dat het meest besteedde; bij een gelijke stand wint de grootste enkele bestelling.</small></span>
      </label>
    </section>
    <section className="panel zuipbeker-intro">
      <div className="panel-heading"><div><div className="eyebrow">ZUIDBeker</div><h2><Wine size={19} /> Wie heeft het meest besteed?</h2></div>{data.syncedAt && <span className="subtle-label">Laatst bijgewerkt: {new Date(data.syncedAt).toLocaleString('nl-BE')}</span>}</div>
      <p className="panel-copy">Koppel de bestelsessie van “KLJ ober”. De quiz leest enkel de bestellingen, nooit andersom. Annuleringen tellen niet mee. Bij een gelijke stand wint de grootste enkele bestelling.</p>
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

    {session && products.length > 0 && <section className="panel zuipbeker-products">
      <div className="panel-heading"><div><div className="eyebrow">WAT TELT MEE</div><h2><Check size={19} /> Aangevinkte producten tellen voor de zuipbeker</h2></div><button className="btn btn-secondary btn-small" disabled={loading} onClick={() => void applySelection()}>Toepassen</button></div>
      <p className="panel-copy">Standaard staan alle dranken aan. Vink uit wat niet mag meetellen (bv. water of friet). Voedsel telt nooit mee.</p>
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
    </section>}

    <section className="panel zuipbeker-ranking">
      <div className="panel-heading"><div><div className="eyebrow">STAND</div><h2><Trophy size={19} /> {data.orderSessionName ? `Zuipbeker · ${data.orderSessionName}` : 'Zuipbeker'}</h2></div><button className="btn btn-primary btn-small" disabled={!rows.length} onClick={show}><MonitorPlay size={14} /> Toon op beamer</button></div>
      {rows.length ? <div className="table-wrap"><table className="data-table zuipbeker-table"><thead><tr><th>POS.</th><th>TEAM</th><th>TAFEL</th><th>BESTEDEN</th><th>GROOTSTE BESTELLING</th><th>BESTELLINGEN</th></tr></thead><tbody>{rows.map((row, i) => <tr key={`${row.table}-${row.name}`}><td><span className={`rank-badge ${i === 0 ? 'rank-1' : ''}`}>{i + 1}</span></td><td><strong>{row.name}</strong></td><td>{row.table ? `Tafel ${row.table}` : '—'}</td><td><strong>{formatEuro(row.total)}</strong></td><td>{formatEuro(row.largestOrder)}</td><td>{row.orders}</td></tr>)}</tbody></table></div> : <div className="subtle-label zuipbeker-empty">Nog geen teams met een tafelnummer. Zet eerst de aanwezigheid en tafels vast bij “Aanwezigheid”.</div>}
      {rows.length > 0 && <p className="zuipbeker-footnote">Winnaar = hoogste bedrag. Gelijke stand? Dan wint de grootste enkele bestelling. Geannuleerde bestellingen worden niet meegerekend.</p>}
    </section>

    <button className="sr-only" disabled={busy || loading} onClick={() => void applySelection()}>Toepassen</button>
  </div>;
}
