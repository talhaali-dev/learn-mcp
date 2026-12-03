import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { app, callConfirmed, connect, errorText } from './bridge';
import './style.css';

type Draft = { customerId: string; orderedAt: string; items: Array<{ productId: string; quantity: number }>; updatedAt: number };
type DraftResult = { draft: Draft | null };

function isDraftResult(value: unknown): value is DraftResult {
  if (!value || typeof value !== 'object' || !('draft' in value)) return false;
  const draft = value.draft;
  return draft === null || (!!draft && typeof draft === 'object' && 'items' in draft && Array.isArray(draft.items));
}

function DraftOrder() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [orderedAt, setOrderedAt] = useState(new Date().toISOString().slice(0, 10));
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [orderAnswer, setOrderAnswer] = useState('');
  const [discardAnswer, setDiscardAnswer] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function showDraft(next: Draft | null) {
    setDraft(next);
    if (next) { setCustomerId(next.customerId); setOrderedAt(next.orderedAt); }
    setLoaded(true);
  }

  useEffect(() => connect((value, message) => {
    if (message) { setError(message); setLoaded(true); }
    else if (isDraftResult(value)) { showDraft(value.draft); setError(''); }
    else { setError('The draft response was incomplete.'); setLoaded(true); }
  }), []);

  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await app.callServerTool({ name, arguments: args });
    const message = result.content?.find((part) => part.type === 'text');
    if (result.isError) throw new Error(message?.type === 'text' ? message.text : 'The request failed.');
    return { data: result.structuredContent, message: message?.type === 'text' ? message.text : '' };
  }

  async function refresh() {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await call('view_draft');
      if (!isDraftResult(result.data)) throw new Error('The draft response was incomplete.');
      showDraft(result.data.draft);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function add(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await call('add_to_draft', {
        customerId: customerId.trim(), orderedAt, productId: productId.trim(), quantity,
      });
      if (!isDraftResult(result.data) || !result.data.draft) throw new Error('The updated draft was not returned.');
      showDraft(result.data.draft);
      setProductId(''); setQuantity(1);
      setNotice(result.message || 'Item added to the saved draft.');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function discard() {
    if (!draft) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await callConfirmed('clear_draft', { expectedUpdatedAt: draft.updatedAt }, discardAnswer);
      const data = result.structuredContent;
      if (result.isError || !data || typeof data !== 'object' || !('cleared' in data) || data.cleared !== true)
        throw new Error('The draft was kept. Refresh it before trying again.');
      setDiscardAnswer('');
      showDraft(null); setConfirmDiscard(false);
      setNotice('Draft discarded.');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function submit() {
    if (!draft) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await callConfirmed('submit_draft', { expectedUpdatedAt: draft.updatedAt }, orderAnswer);
      const data = result.structuredContent;
      if (result.isError || !data || typeof data !== 'object' || !('orderId' in data))
        throw new Error('The order was not confirmed. Check recent orders before trying again.');
      showDraft(null); setConfirmDiscard(false); setOrderAnswer('');
      setNotice('Order submitted.');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  return <main className="draft-app">
    <div className="draft-heading"><div><h1>Draft order</h1><p>Build an order over several messages, then submit it.</p></div>
      <button type="button" className="secondary" onClick={refresh} disabled={busy}>Refresh</button></div>
    {!loaded && <p>Loading draft…</p>}
    {loaded && <div className="draft-panel">
      <h2>{draft ? `Saved draft · ${draft.items.length} item${draft.items.length === 1 ? '' : 's'}` : 'Start a draft'}</h2>
      {draft ? <><p>Customer <strong>{draft.customerId}</strong> · Order date <strong>{draft.orderedAt}</strong></p>
        <div className="scroll"><table><thead><tr><th>Product ID</th><th>Quantity</th></tr></thead><tbody>
          {draft.items.map((item, index) => <tr key={`${index}-${item.productId}`}><td>{item.productId}</td><td>{item.quantity}</td></tr>)}
        </tbody></table></div></> : <p>No saved items yet. Add the first item below.</p>}
    </div>}
    <form onSubmit={add}>
      <div className="row"><label className="field">Customer ID<input required maxLength={100} value={customerId} disabled={busy || !!draft} onChange={(event) => setCustomerId(event.target.value)} /></label>
        <label className="field">Order date<input required type="date" value={orderedAt} disabled={busy || !!draft} onChange={(event) => setOrderedAt(event.target.value)} /></label></div>
      <div className="row"><label className="field">Product ID<input required maxLength={100} value={productId} disabled={busy} onChange={(event) => setProductId(event.target.value)} /></label>
        <label className="field">Quantity<input required type="number" min={1} max={10000} step={1} value={quantity} disabled={busy} onChange={(event) => setQuantity(Number(event.target.value))} /></label></div>
      <button type="submit" disabled={busy || !loaded || (draft?.items.length ?? 0) >= 50}>{busy ? 'Working…' : 'Add to draft'}</button>
    </form>
    {draft && <div className="draft-actions"><label className="field">Type ORDER to submit your saved draft
      <input value={orderAnswer} maxLength={5} onChange={(event) => setOrderAnswer(event.target.value)} />
    </label><button type="button" onClick={submit} disabled={busy || orderAnswer !== 'ORDER'}>Submit order</button>
      {confirmDiscard ? <><label className="field">Type DISCARD to confirm
        <input value={discardAnswer} maxLength={7} onChange={(event) => setDiscardAnswer(event.target.value)} />
      </label><button type="button" className="danger" onClick={discard} disabled={busy || discardAnswer !== 'DISCARD'}>Discard draft</button>
        <button type="button" className="secondary" onClick={() => { setConfirmDiscard(false); setDiscardAnswer(''); }} disabled={busy}>Keep draft</button></>
        : <button type="button" className="secondary" onClick={() => setConfirmDiscard(true)} disabled={busy}>Discard draft</button>}
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<DraftOrder />);
