import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { app, connect, errorText } from './bridge';
import './style.css';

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
  return <main><h1>Orders</h1>{error && <p role="alert" className="error">{error}</p>}
    {!page && !error && <p>Loading orders…</p>}
    {page && (page.orders.length ? <><div className="scroll"><table><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Total</th></tr></thead><tbody>
      {page.orders.map((order) => <tr key={order.order_id}><td>{order.order_id}</td><td>{order.ordered_at}</td><td>{order.customer}</td><td>{order.total}</td></tr>)}
    </tbody></table></div><p>{page.orders.length} orders on this page</p></> : <p>No orders found.</p>)}
    {page?.nextCursor && <button type="button" onClick={next} disabled={busy}>{busy ? 'Loading…' : 'Next page'}</button>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Orders />);
