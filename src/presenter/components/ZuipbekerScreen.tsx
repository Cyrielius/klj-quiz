interface Row { table: number; name: string; total: number; largestOrder: number; orders: number }

/** Full-screen order ranking ("zuipbeker"), in the same KLJ look as the quiz standings. */
export default function ZuipbekerScreen({ title, rows, format }: { title: string; rows: Row[]; format: (n: number) => string }) {
  const cols = rows.length > 12 ? 2 : 1;
  const layoutRows = Math.max(1, Math.ceil(rows.length / cols));
  return <section className="klj-screen klj-standings">
    <span className="klj-circle" />
    <div className="klj-head">
      <small>KLJ QUIZ</small>
      <h1>Zuipbeker</h1>
      <span className="klj-bar" />
      <p>{title}</p>
    </div>
    {rows.length
      ? <ol className="klj-list" style={{ ['--rows' as string]: layoutRows, ['--cols' as string]: cols }}>
        {rows.map((row, i) => <li key={`${row.table}-${row.name}`} className={`klj-row ${i === 0 ? 'is-first' : ''}`}>
          <span className="klj-badge">{i + 1}</span>
          <span className="klj-name">{row.name}{row.table ? ` · tafel ${row.table}` : ''}</span>
          <span className="klj-pts">{format(row.total)}</span>
        </li>)}
      </ol>
      : <div className="klj-empty">Nog geen bestellingen geteld.</div>}
    <p className="klj-thanks">Proficiat aan de winnaar!</p>
  </section>;
}
