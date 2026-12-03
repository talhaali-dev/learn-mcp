import { createRoot } from 'react-dom/client';
import { BarChart, Widget, useWidgetResult } from './components';

type Forecast = { year: number; quarter: number; currency: string; method: string;
  rows: { month: string; estimate: string | null; actual: string | null }[] };
function isForecast(value: unknown): value is Forecast {
  return !!value && typeof value === 'object' && Array.isArray((value as Forecast).rows);
}

function SalesForecast() {
  const { data, error } = useWidgetResult(isForecast, 'The sales forecast response was incomplete.');
  return <Widget title={data ? `Q${data.quarter} ${data.year} sales forecast` : 'Sales forecast'} loading={!data} error={error}>
    {data && <>
      <BarChart label={`Monthly estimates and actuals in ${data.currency}`} rows={data.rows.map(({ month, estimate, actual }) => ({
        label: month, values: [{ series: 'Estimate', amount: estimate }, { series: 'Actual', amount: actual }],
      }))} />
      <p>{data.currency}. {data.method}</p>
    </>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<SalesForecast />);
