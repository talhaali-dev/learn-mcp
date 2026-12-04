import { expect, test } from 'vitest';
import { parseCsv } from '../src/csv';

test('supplier CSV preserves physical line numbers and quoted fields', () => {
  expect(parseCsv('\uFEFFsku,price_minor\r\n"BOX,12",350\r\n\r\n"BOX ""A""",0')).toEqual([
    { row:2,fields:['BOX,12','350'] },
    { row:4,fields:['BOX "A"','0'] },
  ]);
  expect(() => parseCsv('sku,price_minor\n"BOX"wrong,20')).toThrow('Invalid CSV quoting on line 2');
  expect(() => parseCsv('sku,cost\nA,100')).toThrow('CSV header must be');
});
