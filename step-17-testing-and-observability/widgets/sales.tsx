import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { connect } from './bridge';
import './style.css';

type Row = { label: string; orders: number; units: number; revenue: string };
type Summary = { groupBy: 'month' | 'product' | 'customer'; rows: Row[] };
function isSummary(value: unknown): value is Summary {
  return !!value && typeof value === 'object' && Array.isArray((value as Summary).rows);
}
function Sales() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  useEffect(() => connect((value, message) => {
    if (message) setError(message);
    else if (isSummary(value)) { setSummary(value); setError(''); }
    else setError('The sales response was incomplete.');
  }), []);
  const maximum = Math.max(1, ...(summary?.rows ?? []).map((row) => Number(row.revenue) || 0));
  return <main><h1>Sales by {summary?.groupBy ?? 'group'}</h1>{error && <p role="alert" className="error">{error}</p>}
    {!summary && !error && <p>Loading sales…</p>}
    {summary && (summary.rows.length ? <div role="list" aria-label={`Sales by ${summary.groupBy}`}>
      {summary.rows.map((row, index) => <div role="listitem" className="bar-row" key={`${row.label}-${index}`}>
        <span className="label">{row.label}</span><div className="bar" style={{ width: `${Math.max(1, (Number(row.revenue) / maximum) * 100)}%` }} aria-hidden="true" />
        <span title={`${row.orders} orders, ${row.units} units`}>{row.revenue}</span>
      </div>)}
    </div> : <p>No sales in this period.</p>)}
    {summary && <p className="muted">Revenue values are shown in the company’s configured currency.</p>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Sales />);
