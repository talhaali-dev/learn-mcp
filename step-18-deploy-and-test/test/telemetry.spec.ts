import { expect, it } from 'vitest';
import { tenantEnvelope, tenantEnvelopeSchema } from '../src/tenant';
import { requestCorrelation, traceOperation } from '../src/telemetry';

it('propagates the request correlation across async work without sharing it between requests', async () => {
  const actor = { orgId: 'company', userId: 'user' };
  const ids = Array.from({ length: 2 }, () => crypto.randomUUID());

  const envelopes = await Promise.all(ids.map((requestId) => traceOperation('test.operation', async () => {
    await Promise.resolve();
    return traceOperation('test.child', async () => tenantEnvelope(actor));
  }, {}, { requestId })));
  expect(envelopes.map((envelope) => envelope.requestId)).toEqual(ids);
  expect(envelopes.every((envelope) => tenantEnvelopeSchema.safeParse(envelope).success)).toBe(true);
  expect(ids).not.toContain(requestCorrelation().requestId);
});

it('accepts prior envelopes and rejects malformed span links', () => {
  const envelope = { orgId: 'company', userId: 'user', requestId: crypto.randomUUID() };
  expect(tenantEnvelopeSchema.parse(envelope)).toEqual(envelope);
  expect(tenantEnvelopeSchema.safeParse({
    ...envelope, trace: { traceId: 'private payload', spanId: '1'.repeat(16), traceFlags: 1 },
  }).success).toBe(false);
});
