import type { Client } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { listLowStock } from '../src/inventory';
import { pageInput } from '../src/stock-contract';

describe('low-stock contract', () => {
  it('bounds the payload and rejects caller-supplied identity', () => {
    expect(pageInput.parse({})).toEqual({ limit: 12 });
    for (const input of [{ orgId: 'other-company' }, { limit: 26 }, { limit: 0 }, { afterSku: '' }]) {
      expect(pageInput.safeParse(input).success).toBe(false);
    }
  });

  it('uses the verified company and returns a cursor only when more rows exist', async () => {
    const first = { sku: 'BX-01', name: 'Small carton', onHand: '0', reorderPoint: 8 };
    const second = { sku: 'BX-02', name: 'Large carton', onHand: '2', reorderPoint: 6 };
    const query = vi.fn().mockResolvedValueOnce({ rows: [first, second] }).mockResolvedValueOnce({ rows: [second] });
    const db = { query } as unknown as Client;

    expect(await listLowStock(db, 'company-a', { limit: 1 })).toEqual({
      rows: [{ ...first, onHand: 0 }],
      nextCursor: 'BX-01',
      query: { limit: 1 },
    });
    expect(query).toHaveBeenNthCalledWith(1, expect.any(String), ['company-a', null, 2]);

    expect(await listLowStock(db, 'company-a', { afterSku: 'BX-01', limit: 1 })).toEqual({
      rows: [{ ...second, onHand: 2 }],
      nextCursor: null,
      query: { afterSku: 'BX-01', limit: 1 },
    });
    expect(query).toHaveBeenNthCalledWith(2, expect.any(String), ['company-a', 'BX-01', 2]);
  });
});
