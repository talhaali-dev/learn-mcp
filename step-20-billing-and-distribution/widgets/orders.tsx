import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { app, connect, errorText } from './bridge';
import { DataTable, Widget } from './components';

type Order = { order_id: string; ordered_at: string; customer: string; total: string };
type Page = { orders: Order[]; nextCursor: string | null; query?: { from?: string; to?: string; customerId?: string; productId?: string; limit?: number } };
function isPage(value: unknown): value is Page {
  return !!value && typeof value === 'object' && Array.isArray((value as Page).orders);
}

function Orders() {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => connect((value, message) => {
    if (message) setError(message);
    else if (isPage(value)) { setPage(value); setError(''); }
    else setError('The orders response was incomplete.');
  }), []);
  async function next() {
    if (!page?.nextCursor) return;
    setBusy(true);
    try {
      const result = await app.callServerTool({ name: 'list_orders', arguments: { ...page.query, cursor: page.nextCursor } });
      if (result.isError) throw new Error(result.content?.find((item) => item.type === 'text')?.text ?? 'Could not load orders.');
      if (!isPage(result.structuredContent)) throw new Error('The orders response was incomplete.');
      setPage(result.structuredContent); setError('');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <Widget title="Orders" loading={!page} error={error}>
    {page && (page.orders.length ? <><DataTable label="Orders" columns={['Order', 'Date', 'Customer', 'Total']}
      rows={page.orders.map((order) => ({
        key: order.order_id, cells: [order.order_id, order.ordered_at, order.customer, order.total],
      }))} /><p>{page.orders.length} orders on this page</p></> : <p>No orders found.</p>)}
    {page?.nextCursor && <button type="button" onClick={next} disabled={busy}>{busy ? 'Loading…' : 'Next page'}</button>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<Orders />);
