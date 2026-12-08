import { useRef, useState } from 'react';
import type { RefObject } from 'react';
import { ChevronLeft, ChevronRight, FileText, Music, Plus, RefreshCw, Trash2, Upload, AlertTriangle } from 'lucide-react';
import type { Asset, Bundle } from '../types';
import { isAudioAsset, isPdfAsset, isPptx } from '../lib/helpers';
import PdfViewer from '../components/PdfViewer';

export function FilesView(props: {
  bundle: Bundle;
  pageCounts: Record<string, number>;
  uploading: boolean;
  pdfInputRef: RefObject<HTMLInputElement>;
  audioInputRef: RefObject<HTMLInputElement>;
  onUploadPdf: (file: File) => void;
  onUploadAudio: (file: File) => void;
  onDelete: (asset: Asset) => void;
  usedAssetIds: Set<string>;
}) {
  const pdfs = props.bundle.assets.filter(isPdfAsset);
  const audios = props.bundle.assets.filter(isAudioAsset);
  const other = props.bundle.assets.filter((a) => !isPdfAsset(a) && !isAudioAsset(a));
  const [previewId, setPreviewId] = useState('');
  const [page, setPage] = useState(1);
  const audioPreview = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState('');
  const preview = pdfs.find((a) => a.id === previewId) ?? null;
  const total = preview ? props.pageCounts[preview.id] : undefined;

  function playAudio(asset: Asset) {
    audioPreview.current?.pause();
    if (playingId === asset.id || !asset.signed_url) { setPlayingId(''); return; }
    const player = new Audio(asset.signed_url);
    player.addEventListener('ended', () => setPlayingId(''));
    audioPreview.current = player;
    setPlayingId(asset.id);
    void player.play().catch(() => setPlayingId(''));
  }

  const used = (a: Asset) => props.usedAssetIds.has(a.id);
  return <div className="files-page">
    <div className="files-upload-row">
      <section className="panel upload-panel">
        <div className="panel-heading"><div><div className="eyebrow">VRAGEN & DIA’S</div><h2><Upload size={19} /> PDF uploaden</h2></div><span className="max-points-pill">Max. 50 MB</span></div>
        <p className="panel-copy">Upload je presentatie als <b>PDF</b>. Een PowerPoint exporteer je in PowerPoint via <i>Bestand → Exporteren → PDF</i>. Eén PDF voor de hele quiz is prima: bij het draaiboek kies je welke pagina’s bij welke ronde horen.</p>
        <input ref={props.pdfInputRef} type="file" accept=".pdf,application/pdf" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadPdf(f); }} />
        <button className="upload-dropzone" disabled={props.uploading} onClick={() => props.pdfInputRef.current?.click()}><span className="upload-drop-icon"><Upload size={22} /></span><strong>{props.uploading ? 'Bezig met uploaden…' : 'Klik om een PDF te kiezen'}</strong><small>Alleen PDF · maximaal 50 MB</small><span className="upload-drop-button">{props.uploading ? <RefreshCw className="spin" size={15} /> : <Plus size={15} />}{props.uploading ? 'UPLOADEN' : 'PDF KIEZEN'}</span></button>
      </section>
      <section className="panel upload-panel">
        <div className="panel-heading"><div><div className="eyebrow">MUZIEKRONDE</div><h2><Music size={19} /> Muziekfragment uploaden</h2></div><span className="max-points-pill">Max. 50 MB</span></div>
        <p className="panel-copy">MP3, WAV, OGG, M4A, AAC, FLAC of OPUS. De muziek speelt op de computer waarop je de bediening open hebt staan — sluit die aan op de geluidsinstallatie.</p>
        <input ref={props.audioInputRef} type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.mp4,.aac,.flac,.opus,.webm" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) props.onUploadAudio(f); }} />
        <button className="upload-dropzone" disabled={props.uploading} onClick={() => props.audioInputRef.current?.click()}><span className="upload-drop-icon"><Music size={22} /></span><strong>Klik om muziek te kiezen</strong><small>Audio · maximaal 50 MB</small><span className="upload-drop-button"><Plus size={15} />MUZIEK KIEZEN</span></button>
      </section>
    </div>

    <section className="panel files-list-panel">
      <div className="panel-heading"><div><div className="eyebrow">JOUW BESTANDEN</div><h2><FileText size={19} /> {pdfs.length} PDF’s · {audios.length} muziekbestanden</h2></div></div>
      {!pdfs.length && !audios.length && <div className="empty-state"><div className="empty-icon"><FileText size={22} /></div><strong>Nog geen bestanden</strong><p>Upload hierboven je eerste PDF.</p></div>}
      <div className="file-list">
        {pdfs.map((a) => <div className={`file-row ${previewId === a.id ? 'file-row-active' : ''}`} key={a.id}>
          <span className="file-icon"><FileText size={18} /></span>
          <div className="file-main"><strong>{a.original_name}</strong><small>{a.load_error ? <span className="file-error">Niet te openen: {a.load_error}</span> : props.pageCounts[a.id] ? `${props.pageCounts[a.id]} pagina’s` : props.pageCounts[a.id] === 0 ? <span className="file-error">PDF is onleesbaar</span> : 'Pagina’s tellen…'}{used(a) ? ' · in gebruik in het draaiboek' : ''}</small></div>
          <button className="btn btn-secondary btn-small" onClick={() => { setPreviewId(previewId === a.id ? '' : a.id); setPage(1); }}>{previewId === a.id ? 'Preview sluiten' : 'Bekijken'}</button>
          <button className="icon-button danger-icon" title="Bestand verwijderen" onClick={() => props.onDelete(a)}><Trash2 size={15} /></button>
        </div>)}
        {audios.map((a) => <div className="file-row" key={a.id}>
          <span className="file-icon file-icon-audio"><Music size={18} /></span>
          <div className="file-main"><strong>{a.original_name}</strong><small>Muziekfragment{used(a) ? ' · in gebruik in het draaiboek' : ''}</small></div>
          <button className="btn btn-secondary btn-small" disabled={!a.signed_url} onClick={() => playAudio(a)}>{playingId === a.id ? 'Stop' : 'Beluisteren'}</button>
          <button className="icon-button danger-icon" title="Bestand verwijderen" onClick={() => props.onDelete(a)}><Trash2 size={15} /></button>
        </div>)}
        {other.map((a) => <div className="file-row file-row-warn" key={a.id}>
          <span className="file-icon"><AlertTriangle size={18} /></span>
          <div className="file-main"><strong>{a.original_name}</strong><small>{isPptx(a.original_name) ? 'PowerPoint kan niet bediend worden. Exporteer naar PDF en upload die.' : 'Niet-ondersteund bestandstype.'}</small></div>
          <button className="icon-button danger-icon" title="Bestand verwijderen" onClick={() => props.onDelete(a)}><Trash2 size={15} /></button>
        </div>)}
      </div>
    </section>

    {preview && preview.signed_url && <section className="panel file-preview-panel">
      <div className="panel-heading"><div><div className="eyebrow">PRIVÉ-PREVIEW · HET PUBLIEK ZIET DIT NIET</div><h2>{preview.original_name}</h2></div></div>
      <div className="file-preview-stage"><PdfViewer cacheKey={preview.id} url={preview.signed_url} page={page} /></div>
      <div className="file-preview-controls"><button className="btn btn-secondary btn-small" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft size={14} /> Vorige</button><label>Pagina <input className="input" type="number" min={1} max={total || undefined} value={page} onChange={(e) => setPage(Math.max(1, Math.min(total || 100000, Math.floor(Number(e.target.value)) || 1)))} /> van {total ?? '…'}</label><button className="btn btn-secondary btn-small" disabled={Boolean(total) && page >= (total ?? 1)} onClick={() => setPage((p) => p + 1)}>Volgende <ChevronRight size={14} /></button></div>
    </section>}
  </div>;
}
