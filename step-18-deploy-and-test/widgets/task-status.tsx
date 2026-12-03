import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { app, connect } from './bridge';
import './style.css';

type Report = { reportId: string; year: number; endYear: number; state: string; phase: string;
  reason: string | null; monthly: { period: string; revenue: string; order_count: number }[] };
function isReport(value: unknown): value is Report {
  return !!value && typeof value === 'object' && typeof (value as Report).reportId === 'string';
}
function TaskStatus() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  useEffect(() => connect((value, message) => {
    if (message) setError(message);
    else if (isReport(value)) { setReport(value); setError(''); }
  }), []);
  useEffect(() => {
    if (!report || ['published', 'refused', 'cancelled'].includes(report.state)) return;
    const timer = window.setInterval(async () => {
      try {
        const result = await app.callServerTool({ name: 'get_report_status', arguments: { reportId: report.reportId } });
        if (result.isError) { setError('Could not refresh the report status.'); return; }
        if (isReport(result.structuredContent)) setReport(result.structuredContent);
      } catch { setError('Could not refresh the report status.'); }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [report?.reportId, report?.state]);
  return <main><h1>Sales report</h1>
    {error && <p role="alert" className="error">{error}</p>}
    {!report && !error && <p>Loading report…</p>}
    {report && <>
      <p><strong>{report.year}{report.endYear !== report.year ? `–${report.endYear}` : ''}</strong> · {report.state.replaceAll('_', ' ')}</p>
      <p aria-live="polite">{report.reason ?? report.phase}</p>
      {report.state === 'published' && <div role="list" aria-label="Monthly revenue">
        {report.monthly.map((row) => <div role="listitem" className="bar-row" key={row.period}>
          <span className="label">{row.period}</span><span>{row.revenue}</span><span>{row.order_count} orders</span>
        </div>)}
      </div>}
      <p className="muted">Report ID: {report.reportId}</p>
    </>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<TaskStatus />);
