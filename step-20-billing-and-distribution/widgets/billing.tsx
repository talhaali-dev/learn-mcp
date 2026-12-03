import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { app, errorText } from './bridge';
import { Kpis, Widget, useWidgetResult } from './components';

type Plan = { plan: 'free' | 'pro' | 'team'; used: number; limit: number; remaining: number; month: string; canUpgrade: boolean };
function isPlan(value: unknown): value is Plan {
  return !!value && typeof value === 'object' && typeof (value as Plan).used === 'number';
}

function Billing() {
  const { data, error, setError, setData } = useWidgetResult(isPlan, 'The billing response was incomplete.');
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true);
    try {
      const result = await app.callServerTool({ name: 'get_my_plan', arguments: {} });
      if (result.isError || !isPlan(result.structuredContent)) throw new Error('Could not refresh plan usage.');
      setData(result.structuredContent);
      setError('');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function upgrade(plan: 'pro' | 'team') {
    setBusy(true);
    try {
      const result = await app.callServerTool({ name: 'get_billing_link', arguments: { plan } });
      const data = result.structuredContent;
      const href = data && typeof data === 'object' && 'url' in data ? data.url : undefined;
      if (result.isError || typeof href !== 'string')
        throw new Error(result.content?.find((item) => item.type === 'text')?.text ?? 'Ask in chat to open the Stripe upgrade.');
      const url = new URL(href);
      if (url.protocol !== 'https:' || !['checkout.stripe.com', 'billing.stripe.com'].includes(url.host) ||
        url.username || url.password) throw new Error('Could not open the Stripe link.');
      await app.openLink({ url: url.href });
      setError('');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <Widget title="Company plan and usage" loading={!data} error={error}>
    {data && <>
      <p>{data.month} UTC · test billing</p>
      <Kpis metrics={[
        { label: 'Plan', value: data.plan }, { label: 'Used', value: `${data.used} / ${data.limit}` },
        { label: 'Remaining', value: data.remaining },
      ]} />
      <div className="draft-actions">
        <button disabled={busy} onClick={() => void refresh()}>Refresh plan</button>
        {data.canUpgrade && data.plan === 'free' && <>
          <button disabled={busy} onClick={() => void upgrade('pro')}>Choose Pro</button>
          <button disabled={busy} onClick={() => void upgrade('team')}>Choose Team</button>
        </>}
        {data.canUpgrade && data.plan !== 'free' &&
          <button disabled={busy} onClick={() => void upgrade('team')}>Manage in Stripe</button>}
      </div>
    </>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<Billing />);
