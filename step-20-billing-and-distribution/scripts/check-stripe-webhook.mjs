import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
const stage = config.env[process.argv[2]];
assert.ok(stage?.vars.PUBLIC_URL, 'Choose staging or production.');
const secret = process.env.STRIPE_WEBHOOK_SECRET;
assert.ok(secret?.startsWith('whsec_'), 'Set this Worker’s Stripe webhook signing secret.');
const url = new URL('/billing/webhook', stage.vars.PUBLIC_URL);
const stamp = Math.floor(Date.now() / 1000);
// The signed probe uses an unhandled test event and never writes to the ledger.
const body = JSON.stringify({ id: 'evt_probe' + randomUUID().replaceAll('-', ''),
  type: 'stockroom.release_probe', created: stamp, livemode: false, data: { object: { id: 'probe' } } });
const signature = createHmac('sha256', secret).update(`${stamp}.${body}`).digest('hex');
for (const [header, expected] of [[`t=${stamp},v1=${signature}`, 204], ['invalid', 400]]) {
  const response = await fetch(url, { method: 'POST', headers: { 'stripe-signature': header }, body,
    redirect: 'error', signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, expected, 'Stripe webhook signature check');
}
console.log('The deployed webhook accepts signed test events and rejects invalid signatures.');
