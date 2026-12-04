import { AsyncLocalStorage } from 'node:async_hooks';
import { tracing } from 'cloudflare:workers';


type OperationContext = { requestId: string; trace?: TracingSpanContext };
type Attributes = Record<string, string | number | boolean>;
const requests = new AsyncLocalStorage<string>();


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
