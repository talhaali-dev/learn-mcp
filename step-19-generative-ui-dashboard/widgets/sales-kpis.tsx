import { createRoot } from 'react-dom/client';
import { Kpis, Widget, useWidgetResult } from './components';

type Totals = { from: string; to: string; currency: string; revenue: string; orders: number; units: string; average: string | null };
function isTotals(value: unknown): value is Totals {
  return !!value && typeof value === 'object' && typeof (value as Totals).orders === 'number';
}

function SalesKpis() {
  const { data, error } = useWidgetResult(isTotals, 'The sales totals response was incomplete.');
  return <Widget title="Sales totals" loading={!data} error={error}>
    {data && <>
      <p>{data.from} through {data.to}</p>
      <Kpis metrics={[
        { label: 'Revenue', value: `${data.currency} ${data.revenue}` },
        { label: 'Orders', value: data.orders },
        { label: 'Units sold', value: data.units },
        { label: 'Average order value', value: data.average === null ? 'Unavailable' : `${data.currency} ${data.average}` },
      ]} />
    </>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<SalesKpis />);
