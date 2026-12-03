import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { app } from './bridge';
import { BarChart, Report, Widget, useWidgetResult } from './components';

type ReportData = { reportId: string; year?: number; endYear?: number; state?: string; phase?: string;
  reason?: string | null; monthly?: { period: string; revenue: string; order_count: number }[] };
function isReport(value: unknown): value is ReportData {
  return !!value && typeof value === 'object' && typeof (value as ReportData).reportId === 'string';
}

function TaskStatus() {
  const { data, error, setData, setError } = useWidgetResult(isReport, 'The report response was incomplete.');
  const reportId = data?.reportId;
  const state = data?.state;
  useEffect(() => {
    if (!reportId || (state && ['published', 'refused', 'cancelled', 'failed'].includes(state))) return;
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const result = await app.callServerTool({ name: 'get_report_status', arguments: { reportId } });
        if (!active) return;
        if (result.isError || !isReport(result.structuredContent)) {
          setData(null);
          setError(result.content?.find((part) => part.type === 'text')?.text ?? 'Could not refresh the report.');
          return;
        }
        setData(result.structuredContent);
        setError('');
      } catch {
        if (active) setError('Could not refresh the report status. Retrying…');
      }
      if (active) timer = window.setTimeout(refresh, 5000);
    }
    timer = window.setTimeout(refresh, 5000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [reportId, state, setData, setError]);

  return <Widget title="Sales report" loading={!data} error={error}>
    {data && <Report status={data.state ?? 'queued'} detail={data.reason ?? data.phase}>
      {data.year && <p>{data.year}{data.endYear && data.endYear !== data.year ? `–${data.endYear}` : ''}</p>}
      {data.state === 'published' && data.monthly && <BarChart label="Monthly revenue" rows={data.monthly.map((row) => ({
        label: `${row.period} · ${row.order_count} orders`, values: [{ series: 'Revenue', amount: row.revenue }],
      }))} />}
      <p className="identifier">Report ID {data.reportId}</p>
    </Report>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<TaskStatus />);
