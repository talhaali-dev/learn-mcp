import { createRoot } from 'react-dom/client';
import { BarChart, Widget, useWidgetResult } from './components';

type Summary = { groupBy: 'month' | 'product' | 'customer'; from?: string; to?: string;
  rows: { label: string; orders: number; units: number; revenue: string }[] };
function isSummary(value: unknown): value is Summary {
  return !!value && typeof value === 'object' && Array.isArray((value as Summary).rows);
}

function Sales() {
  const { data, error } = useWidgetResult(isSummary, 'The sales response was incomplete.');
  return <Widget title={data ? `Sales by ${data.groupBy}` : 'Sales revenue'} loading={!data} error={error}>
    {data && <>
      {(data.from || data.to) && <p>{data.from && `From ${data.from}`}{data.to && ` through ${data.to}`}</p>}
      {data.rows.length === 0 ? <p>No sales in this period.</p> :
        <BarChart label="Revenue" rows={data.rows.map(({ label, revenue }) => ({
          label, values: [{ series: 'Revenue', amount: revenue }],
        }))} />}
    </>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<Sales />);
