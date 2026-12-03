import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { callConfirmed, connect, errorText } from './bridge';
import { ActionForm, Widget } from './components';

type Item = { productId: string; quantity: number };
function OrderForm() {
  const [customerId, setCustomerId] = useState('');
  const [orderedAt, setOrderedAt] = useState(new Date().toISOString().slice(0, 10));
  const [items, setItems] = useState<Item[]>([{ productId: '', quantity: 1 }]);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  useEffect(() => connect((_value, message) => { if (message) setError(message); }), []);
  function update(index: number, change: Partial<Item>) { setItems((current) => current.map((item, i) => i === index ? { ...item, ...change } : item)); }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setSuccess('');
    try {
      const result = await callConfirmed('create_order', {
        customerId: customerId.trim(), orderedAt, items: items.map((item) => ({ productId: item.productId.trim(), quantity: item.quantity })),
      }, answer);
      const message = result.content?.find((part) => part.type === 'text');
      if (result.isError) throw new Error(message?.type === 'text' ? message.text : 'Could not create the order.');
      const data = result.structuredContent;
      if (!data || typeof data !== 'object' || !('orderId' in data)) throw new Error('The order was not confirmed.');
      setAnswer('');
      setSuccess(message?.type === 'text' ? message.text : 'Order created.');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <Widget title="Create order" error={error}><p>Use an existing customer ID and catalog product IDs.</p>
    <ActionForm onSubmit={submit}><div className="row"><label className="field">Customer ID<input required maxLength={100} value={customerId} onChange={(e) => setCustomerId(e.target.value)} /></label>
      <label className="field">Order date<input required type="date" value={orderedAt} onChange={(e) => setOrderedAt(e.target.value)} /></label></div>
      <h2>Items</h2>{items.map((item, index) => <div className="row" key={index}>
        <label className="field">Product ID<input required maxLength={100} value={item.productId} onChange={(e) => update(index, { productId: e.target.value })} /></label>
        <label className="field">Quantity<input required type="number" min={1} max={10000} step={1} value={item.quantity} onChange={(e) => update(index, { quantity: Number(e.target.value) })} /></label>
        {items.length > 1 && <button type="button" onClick={() => setItems((current) => current.filter((_, i) => i !== index))}>Remove</button>}
      </div>)}
      {items.length < 50 && <p><button type="button" onClick={() => setItems((current) => [...current, { productId: '', quantity: 1 }])}>Add item</button></p>}
      <label className="field">Type ORDER to confirm
        <input required maxLength={5} value={answer} onChange={(event) => setAnswer(event.target.value)} />
      </label>
      <button type="submit" disabled={busy || answer !== 'ORDER'}>{busy ? 'Creating…' : 'Create order'}</button>
    </ActionForm>{success && <p role="status" className="notice">{success}</p>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<OrderForm />);
