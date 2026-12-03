import { loadEnvFile } from 'node:process';

try { loadEnvFile('.dev.vars'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const key = process.env.STRIPE_SECRET_KEY;
if (!/^(?:sk|rk)_test_[a-zA-Z0-9]+$/.test(key ?? '')) throw new Error('Set STRIPE_SECRET_KEY to a test-mode key.');

async function request(method, path, params, idempotency) {
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    method, headers: {
      authorization: 'Bearer ' + key,
      'Stripe-Version': '2026-11-18.endive',
      ...(idempotency ? { 'Idempotency-Key': idempotency } : {}),
    },
    ...(method === 'POST' ? { body: new URLSearchParams(params) } : {}),
    redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Stripe product setup failed (HTTP ${response.status}). Check the test key and permissions.`);
  return response.json();
}

for (const [plan, amount] of [['Pro', 1900], ['Team', 5900]]) {
  const lookupKey = 'stockroom_step20_' + plan.toLowerCase() + '_monthly_v1';
  const query = new URLSearchParams({ 'lookup_keys[0]': lookupKey, active: 'true' });
  const { data } = await request('GET', 'prices?' + query);
  const price = data[0] ?? await request('POST', 'prices', {
    'product_data[name]': 'Stockroom ' + plan, currency: 'usd', unit_amount: String(amount),
    'recurring[interval]': 'month', lookup_key: lookupKey,
  }, lookupKey);
  if (price.livemode !== false || price.currency !== 'usd' || price.unit_amount !== amount ||
    price.recurring?.interval !== 'month' || typeof price.id !== 'string')
    throw new Error('An existing price does not match the configured monthly test plan.');
  console.log(`STRIPE_${plan.toUpperCase()}_PRICE=${price.id}`);
}
