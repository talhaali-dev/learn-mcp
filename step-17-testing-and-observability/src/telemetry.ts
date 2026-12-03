import { AsyncLocalStorage } from 'node:async_hooks';
import { tracing } from 'cloudflare:workers';
import { z } from 'zod';

export const spanContextSchema = z.strictObject({
  traceId: z.string().regex(/^[0-9a-f]{32}$/).refine((value) => /[1-9a-f]/.test(value)),
  spanId: z.string().regex(/^[0-9a-f]{16}$/).refine((value) => /[1-9a-f]/.test(value)),
  traceFlags: z.number().int().min(0).max(255),
});

type OperationContext = { requestId: string; trace?: TracingSpanContext };
type Attributes = Record<string, string | number | boolean>;
const requests = new AsyncLocalStorage<string>();

export function requestCorrelation(): OperationContext {
  const span = tracing.getActiveSpan();
  return { requestId: requests.getStore() ?? crypto.randomUUID(),
    ...(span?.isTraced ? { trace: span.spanContext() } : {}) };
}

export async function traceOperation<T>(
  name: string, work: (span: Span) => Promise<T>, attributes: Attributes = {}, correlation?: OperationContext,
): Promise<T> {
  const run = () => tracing.enterSpan(name, async (span) => {
    const requestId = requests.getStore();
    if (requestId) span.setAttribute('stockroom.request_id', requestId);
    span.setAttributes(attributes);
    if (correlation?.trace) span.addLink({ context: correlation.trace });
    try {
      return await work(span);
    } catch (error) {
      span.setStatus({ code: 'error' });
      throw error;
    }
  });
  return correlation ? requests.run(correlation.requestId, run) : run();
}
