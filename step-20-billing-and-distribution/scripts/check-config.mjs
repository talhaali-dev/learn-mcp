import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const config = JSON.parse(readFileSync('wrangler.jsonc'));
const stages = [config, config.env.staging, config.env.production];

test('Wrangler environments allocate distinct named resources and exact HTTPS origins', () => {
  for (const select of [
    (stage) => [stage.name],
    (stage) => stage.d1_databases.map((db) => db.database_name),
    (stage) => stage.queues.consumers.map((consumer) => consumer.queue),
    (stage) => stage.workflows.map((workflow) => workflow.name),
  ]) {
    const names = stages.flatMap(select);
    assert.equal(new Set(names).size, names.length);
  }
  for (const stage of stages.slice(1)) {
    const origin = new URL(stage.vars.PUBLIC_URL);
    assert.equal(origin.protocol, 'https:');
    if (stage.workers_dev) {
      assert.equal(origin.hostname.split('.')[0], stage.name);
      assert.ok(origin.hostname.endsWith('.workers.dev'));
      assert.equal(stage.preview_urls, false);
    } else {
      assert.deepEqual(stage.routes, [{ pattern: origin.hostname, custom_domain: true }]);
    }
    assert.deepEqual(stage.durable_objects.bindings, [{ name: 'USER_STATE', class_name: 'UserState' }, { name: 'COMPANY_USAGE', class_name: 'CompanyUsage' }]);
    const queues = stage.queues.consumers.map((consumer) => consumer.queue);
    for (const binding of stage.queues.producers) assert.ok(queues.includes(binding.queue));
  }
});

const sample = {
  staging: { d1: '12345678-1234-1234-1234-123456789012', sharedHyperdrive: '1'.repeat(32),
    enterpriseHyperdrive: '2'.repeat(32), settingsKv: '3'.repeat(32) },
  production: { d1: '87654321-1234-1234-1234-123456789012', sharedHyperdrive: '4'.repeat(32),
    enterpriseHyperdrive: '5'.repeat(32), settingsKv: '6'.repeat(32) },
};

function runRelease(stage, bindings) {
  return spawnSync(process.execPath, ['scripts/release.mjs', stage, '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, STEP20_BINDINGS_JSON: JSON.stringify(bindings) },
  });
}

test('release fails before deployment if staging and production share a binding', () => {
  const bindings = structuredClone(sample);
  bindings.production.settingsKv = bindings.staging.settingsKv;
  const result = runRelease('production', bindings);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Each environment and tenant tier must use its own binding/);
});

test('staging can release before production has been provisioned', () => {
  const result = runRelease('staging', { staging: sample.staging });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /--dry-run: exiting now/);
});

for (const stage of ['staging', 'production']) {
  test(`Wrangler can bundle and resolve the ${stage} release configuration`, () => {
    const result = runRelease(stage, sample);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /--dry-run: exiting now/);
  });
}
