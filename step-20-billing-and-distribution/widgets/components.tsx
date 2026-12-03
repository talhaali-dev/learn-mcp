import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { connect } from './bridge';
import './style.css';

export function useWidgetResult<T>(validate: (value: unknown) => value is T, incomplete: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  useEffect(() => connect((value, message) => {
    if (!message && validate(value)) {
      setData(value);
      setError('');
    } else {
      setData(null);
      setError(message ?? incomplete);
    }
  }), [validate, incomplete]);
  return { data, error, setData, setError };
}

export function Widget({ title, loading, error, children }: {
  title: string; loading?: boolean; error?: string; children?: ReactNode;
}) {
  return <main className="stockroom-widget">
    <h1>{title}</h1>
    {error && <p role="alert" className="error">{error}</p>}
    {loading && !error && <p role="status">Loading…</p>}
    {children}
  </main>;
}

export function Kpis({ metrics }: { metrics: { label: string; value: string | number }[] }) {
  return <dl className="metrics">{metrics.map(({ label, value }) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function DataTable({ label, columns, rows }: {
  label: string; columns: string[]; rows: { key: string; cells: ReactNode[] }[];
}) {
  return <div className="scroll"><table aria-label={label}>
    <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map(({ key, cells }) =>
      <tr key={key}>{cells.map((cell, index) => <td key={columns[index]}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function BarChart({ label, rows }: {
  label: string;
  rows: { label: string; values: { series: string; amount: string | null }[] }[];
}) {
  const maximum = Math.max(1, ...rows.flatMap(({ values }) => values.map(({ amount }) => Number(amount) || 0)));
  return <ul className="chart" aria-label={label}>
    {rows.map((row, index) => <li key={index}>
      <strong>{row.label}</strong>
      {row.values.map(({ series, amount }, seriesIndex) => <div className="chart-value" key={series}>
        <span>{series}</span>
        <div className="chart-track" aria-hidden="true">
          <div className={seriesIndex === 0 ? 'chart-bar' : 'chart-bar alternate'}
            style={{ width: `${Math.max(0, Number(amount) / maximum) * 100}%` }} />
        </div>
        <span>{amount ?? 'Unavailable'}</span>
      </div>)}
    </li>)}
  </ul>;
}

export function Report({ status, detail, children }: { status: string; detail?: string | null; children?: ReactNode }) {
  return <section aria-label="Status and results">
    <div className="notice" role="status"><strong>{status.replaceAll('_', ' ')}</strong>{detail && <p>{detail}</p>}</div>
    {children}
  </section>;
}

export function ActionForm({ onSubmit, children }: { onSubmit: (event: FormEvent) => void; children: ReactNode }) {
  return <form onSubmit={onSubmit} className="action-form">{children}</form>;
}
