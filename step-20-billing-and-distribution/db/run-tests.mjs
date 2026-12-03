import { spawnSync } from 'node:child_process';

// The Vitest Worker runtime needs both Hyperdrive bindings, even for tests
// that never open a database socket.
const shared = 'postgresql://test:test@localhost:5432/unused';
const enterprise = 'postgresql://test:test@localhost:5432/stockroom_enterprise';
const result = spawnSync('node_modules/.bin/vitest', ['run'], {
  stdio: 'inherit', env: {
    ...process.env,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: shared,
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_ENTERPRISE_HYPERDRIVE: enterprise,
  },
});
process.exitCode = result.status ?? 1;
