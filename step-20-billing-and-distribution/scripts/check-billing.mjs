import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';

try { loadEnvFile('.dev.vars'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
await mkdir('src/generated', { recursive: true });
await build({
  entryPoints: ['db/check-billing.ts'],
  outfile: 'src/generated/billing-integration.mjs',
  bundle: true, platform: 'node', format: 'esm', packages: 'external',
  plugins: [{ name: 'node-tracing-shim', setup(builder) {
    builder.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'tracing', namespace: 'node-fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'node-fixture' }, () => ({
      contents: 'export const tracing = { enterSpan: (_name, fn) => fn({ setAttribute() {}, setAttributes() {}, setStatus() {} }) };',
    }));
  } }],
});
await import('../src/generated/billing-integration.mjs');
