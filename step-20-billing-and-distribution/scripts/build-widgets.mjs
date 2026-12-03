import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';

const entries = [
  ['billingHtml', 'widgets/billing.tsx'],
  ['ordersHtml', 'widgets/orders.tsx'],
  ['salesHtml', 'widgets/sales.tsx'],
  ['orderFormHtml', 'widgets/order-form.tsx'],
  ['draftOrderHtml', 'widgets/draft-order.tsx'],
  ['taskStatusHtml', 'widgets/task-status.tsx'],
  ['salesKpiHtml', 'widgets/sales-kpis.tsx'],
  ['salesForecastHtml', 'widgets/sales-forecast.tsx'],
  ['importStatusHtml', 'widgets/import-status.tsx'],
];
const output = [];
for (const [exportName, entry] of entries) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, minify: true,
    format: 'iife', define: { 'process.env.NODE_ENV': '"production"' }, platform: 'browser', target: 'es2022', jsx: 'automatic', loader: { '.css': 'css' },
    outdir: '/widget' });
  const js = result.outputFiles.find((file) => file.path.endsWith('.js'))?.text;
  const css = result.outputFiles.find((file) => file.path.endsWith('.css'))?.text ?? '';
  if (!js) throw new Error(`No JavaScript bundle for ${entry}`);
  const safeJs = js.replaceAll('</script', '<\\/script');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${safeJs}</script></body></html>`;
  output.push(`export const ${exportName} = ${JSON.stringify(html)};`);
  console.log(`${entry}: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);
}
await mkdir('src/generated', { recursive: true });
await writeFile('src/generated/widgets.ts', `${output.join('\n')}\n`);
