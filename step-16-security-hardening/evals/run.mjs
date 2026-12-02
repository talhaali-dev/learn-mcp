import { spawnSync } from 'node:child_process';

// CI runs the fixed offline corpus. Supply two company-bound tokens to measure
// the same corpus against the deployed Worker and real bge-m3 embeddings.
if (process.env.MCP_TOKEN_SHARED && process.env.MCP_TOKEN_ENTERPRISE) {
  const { evaluate } = await import('./remote.mjs');
  await evaluate({ shared: process.env.MCP_TOKEN_SHARED, enterprise: process.env.MCP_TOKEN_ENTERPRISE });
} else {
  const result = spawnSync('node_modules/.bin/vitest', ['run', '--config', 'evals/vitest.config.ts'], {
    stdio: 'inherit', env: { ...process.env, EMBEDDER_MODE: 'test' },
  });
  process.exitCode = result.status ?? 1;
}
