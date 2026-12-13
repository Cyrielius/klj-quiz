import { Plus, X } from 'lucide-react';
import { PRIZE_ANIMATIONS, TIEBREAK_PLACE, defaultAnimation } from '../lib/ceremony';
import type { CeremonyOrder, Prize, PrizeAnimation } from '../lib/ceremony';
import DraftInput from './DraftInput';

export type PrizesUpdate = Prize[] | ((previous: Prize[]) => Prize[]);

interface Props {
  start: number;
  order: CeremonyOrder;
  prizes: Prize[];
  onStart: (n: number) => void;
  onOrder: (o: CeremonyOrder) => void;
  /** Pass an updater function so quick successive changes never overwrite each other. */
  onPrizes: (p: PrizesUpdate) => void;
}
const START_OPTIONS = [0, 20, 15, 12, 10, 8, 6, 5, 4, 3];
const PLACE_OPTIONS = [0, ...Array.from({ length: 30 }, (_, i) => i + 1)];

/** How the ceremony runs, and which places win a prize (any place you like) with which animation. The tiebreak prize has its own tab. */
export default function PrizeEditor({ start, order, prizes, onStart, onOrder, onPrizes }: Props) {
  const sorted = [...prizes].filter((p) => p.place !== TIEBREAK_PLACE).sort((a, b) => (a.place === 0 ? 999 : a.place) - (b.place === 0 ? 999 : b.place));
  const change = (place: number, patch: Partial<Prize>) => onPrizes((prev) => prev.map((p) => (p.place === place ? { ...p, ...patch } : p)));
  const add = () => onPrizes((prev) => {
    const free = PLACE_OPTIONS.find((p) => p !== 0 && !prev.some((x) => x.place === p) && (p === 1 || prev.some((x) => x.place === p - 1) || p <= 3)) ?? PLACE_OPTIONS.find((p) => !prev.some((x) => x.place === p));
    return free === undefined ? prev : [...prev, { place: free, prize: '', animation: defaultAnimation(free) }];
  });
  const addLast = () => onPrizes((prev) => (prev.some((p) => p.place === 0) ? prev : [...prev, { place: 0, prize: '', animation: 'pop' }]));
  return <div className="prize-editor">
    <div className="prize-top">
      <label>Begin met tonen bij<select className="input select-input" value={start} onChange={(e) => onStart(Number(e.target.value))}>{START_OPTIONS.map((n) => <option key={n} value={n}>{n === 0 ? 'De laatste plaats (alle teams)' : `Plaats ${n} (de rest wordt niet getoond)`}</option>)}</select></label>
      <label className="plan-wide">Volgorde<select className="input select-input" value={order} onChange={(e) => onOrder(e.target.value as CeremonyOrder)}>
        <option value="winnerFirst">Van onder naar boven, na plaats 3 meteen de winnaar, daarna plaats 2</option>
        <option value="classic">Klassiek: van onder naar boven tot plaats 1</option>
      </select></label>
    </div>
    <div className="prize-rows">
      {sorted.length > 0 && <div className="prize-head"><span>Welke plek?</span><span>Wat wint die plek?</span><span>Animatie bij het tonen</span><span /></div>}
      {sorted.map((p) => <div className="prize-row" key={p.place}>
        <select className="input select-input" value={p.place} aria-label="Plek" onChange={(e) => { const np = Number(e.target.value); if (!prizes.some((x) => x.place === np)) change(p.place, { place: np }); }}>{PLACE_OPTIONS.map((n) => <option key={n} value={n} disabled={n !== p.place && prizes.some((x) => x.place === n)}>{n === 0 ? 'Laatste plaats' : `Plaats ${n}`}</option>)}</select>
        <DraftInput className="input" placeholder="Prijs, bv. Geschenkmand" value={p.prize} onCommit={(text) => change(p.place, { prize: text })} aria-label={`Prijs ${p.place === 0 ? 'laatste plaats' : `plaats ${p.place}`}`} />
        <select className="input select-input" value={p.animation} onChange={(e) => change(p.place, { animation: e.target.value as PrizeAnimation })} aria-label={`Animatie ${p.place === 0 ? 'laatste plaats' : `plaats ${p.place}`}`}>{PRIZE_ANIMATIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
        <button className="icon-button danger-icon" title="Prijs verwijderen" onClick={() => onPrizes((prev) => prev.filter((x) => x.place !== p.place))}><X size={15} /></button>
      </div>)}
      {!sorted.length && <div className="subtle-label">Nog geen prijzen.</div>}
      <div className="prize-add"><button className="btn btn-secondary btn-small" onClick={add}><Plus size={13} /> Prijs toevoegen</button>{!prizes.some((p) => p.place === 0) && <button className="btn btn-secondary btn-small" onClick={addLast}><Plus size={13} /> Prijs voor de laatste plaats</button>}</div>
    </div>
  </div>;
}
