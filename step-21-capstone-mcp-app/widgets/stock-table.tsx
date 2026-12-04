import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { z } from 'zod';
import { stockPage } from '../src/stock-page';
import { app, connect } from './bridge';
import './style.css';

type StockPage = z.output<typeof stockPage>;
const number = new Intl.NumberFormat();

function StockTable() {
  const [page, setPage] = useState<StockPage>();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    connect((value, message) => {
      const result = stockPage.safeParse(value);
      if (result.success) {
        setPage(result.data);
        setCursors([result.data.query.afterSku]);
        setError(undefined);
      } else {
        setError(message ?? 'The stock data could not be displayed.');
      }
    });
  }, []);

  async function changePage(next: (string | undefined)[]) {
    if (!page) return;
    const afterSku = next.at(-1);
    setPending(true);
    setError(undefined);
    try {
      const response = await app.callServerTool({
        name: 'list_low_stock',
        arguments: afterSku === undefined ? { limit: page.query.limit } : { afterSku, limit: page.query.limit },
      });
      const parsed = stockPage.safeParse(response.structuredContent);
      if (response.isError || !parsed.success) {
        setError('Could not load that page. Try again.');
        return;
      }
      setPage(parsed.data);
      setCursors(next);
    } catch {
      setError('Could not load that page. Try again.');
    } finally {
      setPending(false);
    }
  }

  const hasPagination = page && (page.nextCursor !== null || cursors.length > 1);
  return (
    <main className="card" aria-labelledby="title" aria-busy={pending || (!page && !error)}>
      <header>
        <h1 id="title">Low stock</h1>
        <p>Products at or below their reorder point.</p>
      </header>

      {error && <p className="message error" role="alert">{error}</p>}
      {!page && !error && <div className="body stack" role="status" aria-label="Loading stock levels">
        <span className="skeleton short" /><span className="skeleton" /><span className="skeleton" />
      </div>}
      {page?.rows.length === 0 && <p className="message" role="status">No low-stock items on this page.</p>}
      {page && page.rows.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Low-stock products">
          <table aria-labelledby="title">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="numeric">On hand</th>
                <th scope="col" className="numeric">Reorder at</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map(({ sku, name, onHand, reorderPoint }) => (
                <tr key={sku}>
                  <th scope="row"><span className="product">{name}</span><span className="sku">{sku}</span></th>
                  <td className="numeric">{number.format(onHand)}</td>
                  <td className="numeric muted">{number.format(reorderPoint)}</td>
                  <td><span className={onHand <= 0 ? 'badge critical' : 'badge'}>
                    {onHand < 0 ? 'Stock deficit' : onHand === 0 ? 'Out of stock' : 'Low stock'}
                  </span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hasPagination && (
        <footer>
          <span aria-live="polite">{pending ? 'Loading page…' : `Page ${cursors.length}`}</span>
          <nav aria-label="Stock table pages">
            <button disabled={pending || cursors.length === 1} onClick={() => void changePage(cursors.slice(0, -1))}>
              Previous
            </button>
            <button disabled={pending || page.nextCursor === null} onClick={() => {
              if (page.nextCursor !== null) void changePage([...cursors, page.nextCursor]);
            }}>Next</button>
          </nav>
        </footer>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StockTable />);
