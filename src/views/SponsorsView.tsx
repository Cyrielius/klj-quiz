import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, Trash2, Upload } from 'lucide-react';
import type { Asset, Bundle, TimelineStep } from '../types';
import { isPdfAsset } from '../lib/helpers';
import { stepPageRange } from '../lib/timeline';
import PdfViewer from '../components/PdfViewer';

export function SponsorsView(props: {
  bundle: Bundle;
  step: TimelineStep | undefined;
  pageCounts: Record<string, number>;
  uploading: boolean;
  onUploadPdf: (file: File) => void;
  onChange: (patch: Partial<TimelineStep> | null) => void;
  onShowNow: () => void;
}) {
  const pdfs = props.bundle.assets.filter(isPdfAsset);
  const step = props.step;
  const asset: Asset | undefined = pdfs.find((a) => a.id === step?.assetId);
  const total = asset ? props.pageCounts[asset.id] || undefined : undefined;
  const range = step ? stepPageRange(step, (id) => (id ? props.pageCounts[id] || undefined : undefined)) : null;
  const [page, setPage] = useState(1);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (range) setPage((p) => Math.min(Math.max(p, range.start), range.end)); }, [range?.start, range?.end]);
  const num = (v: string, fallback: number) => Math.max(1, Math.floor(Number(v.replace(/\D/g, ''))) || fallback);

  return <div className="sponsors-page">
    <section className="panel">
      <div className="panel-heading"><div><div className="eyebrow">VOOR DE START EN IN DE PAUZE</div><h2>Sponsorscherm</h2></div></div>
      <p className="panel-copy">De pagina’s van deze PDF wisselen om de zoveel seconden vanzelf op de beamer. Je toont ze <b>vóór de quiz begint</b> (bij Quiz bedienen) en altijd tussendoor via <b>Direct op de beamer → Sponsors</b>. Wil je sponsors liever op een vaste plek in je quiz? Voeg dan bij <b>Indeling</b> een rij “Sponsor” toe.</p>
      <div className="sponsor-fields">
        <label>PDF met sponsors
          <select className="input select-input" value={step?.assetId ?? ''} onChange={(e) => props.onChange({ assetId: e.target.value || undefined, page: 1, endPage: undefined })}>
            <option value="">Kies een PDF…</option>{pdfs.map((a) => <option key={a.id} value={a.id}>{a.original_name}</option>)}
          </select>
        </label>
        <div>
          <input ref={fileRef} type="file" accept=".pdf,application/pdf" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadPdf(f); e.target.value = ''; }} />
          <button className="btn btn-secondary" disabled={props.uploading} onClick={() => fileRef.current?.click()}><Upload size={15} /> {props.uploading ? 'Bezig…' : 'Nieuwe sponsor-PDF uploaden'}</button>
        </div>
      </div>
      {step?.assetId && <div className="sponsor-fields">
        <label>Van pagina<input className="input plan-number" value={String(step.page ?? 1)} onChange={(e) => props.onChange({ page: num(e.target.value, 1), endPage: Math.max(num(e.target.value, 1), step.endPage ?? 1) })} /></label>
        <label>Tot en met<input className="input plan-number" value={String(step.endPage ?? total ?? step.page ?? 1)} onChange={(e) => props.onChange({ endPage: Math.max(step.page ?? 1, num(e.target.value, 1)) })} /></label>
        <label>Seconden per pagina<input className="input plan-number" value={String(step.intervalSeconds ?? 8)} onChange={(e) => props.onChange({ intervalSeconds: Math.min(120, Math.max(2, num(e.target.value, 8))) })} /></label>
        <small className="plan-hint">{total ? `De PDF heeft ${total} pagina’s.` : 'Pagina’s tellen…'}</small>
      </div>}
      {step?.assetId && <div className="sponsor-actions">
        <button className="btn btn-primary" onClick={props.onShowNow}><Eye size={15} /> Toon nu op de beamer (test)</button>
        <button className="btn btn-secondary" onClick={() => props.onChange(null)}><Trash2 size={15} /> Sponsorscherm verwijderen</button>
      </div>}
    </section>
    {asset?.signed_url && range && <section className="panel file-preview-panel">
      <div className="panel-heading"><div><div className="eyebrow">VOORBEELD · ZO WISSELEN DE PAGINA’S</div><h2>{asset.original_name}</h2></div></div>
      <div className="file-preview-stage"><PdfViewer cacheKey={asset.id} url={asset.signed_url} page={page} /></div>
      <div className="file-preview-controls"><button className="btn btn-secondary btn-small" disabled={page <= range.start} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /></button><span>Pagina {page} <small>(van {range.start}–{range.end})</small></span><button className="btn btn-secondary btn-small" disabled={page >= range.end} onClick={() => setPage(page + 1)}><ChevronRight size={14} /></button></div>
    </section>}
  </div>;
}
