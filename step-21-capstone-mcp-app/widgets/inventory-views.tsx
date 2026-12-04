import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { app, connect } from './bridge';
import './style.css';

declare const WIDGET_VIEW: 'reorder' | 'order' | 'kpis' | 'imports' | 'billing';
const money = new Intl.NumberFormat('en-US',{ style:'currency',currency:'USD' });
const number = new Intl.NumberFormat();
const currency = (cents: number) => money.format(cents/100);
const label = (value: string) => value.replaceAll('_',' ');
type Data = Record<string, unknown>;
type Orders = {
  id:string; supplier:string; status:string; reminderAt:string | null; total:number;
  canSubmit:boolean;canApprove:boolean; lines:{ sku:string;name:string;quantity:number;price:number }[];
};
type Catalog = { suppliers:{ code:string;name:string }[];products:{ supplier:string;sku:string;name:string;price:number }[] };
type Kpis = { products:number;low:number;out:number;open:number;value:number };
type Import = { id:string;state:string;total:number;applied:number;failed:number;errors:{ row:number;error:string }[] };
type Plan = { plan:string;used:number;limit:number;remaining:number;month:string;url:string;canUpgrade:boolean };

function Frame({ title, description, children }: { title:string; description?:string; children:ReactNode }) {
  return <main className="card"><header><h1>{title}</h1>{description && <p>{description}</p>}</header>{children}</main>;
}

function Status({ error, text }: { error?:string; text?:string }) {
  if (error) return <div className="notice error" role="alert">{error}</div>;
  return text ? <div className="notice success" role="status">{text}</div> : null;
}

function Skeleton() {
  return <div className="body stack" aria-busy="true" role="status" aria-label="Loading">
    <span className="skeleton short" /><span className="skeleton"/><span className="skeleton"/>
  </div>;
}

async function call<T>(name: string, args: Data) {
  const response = await app.callServerTool({ name,arguments:args });
  const item = response.content?.find((part) => part.type === 'text');
  if (response.isError || !response.structuredContent)
    throw new Error(item?.type === 'text' ? item.text : 'Could not complete the request.');
  return response.structuredContent as T;
}

function useAction() {
  const [pending,setPending] = useState(false);
  const [error,setError] = useState<string>();
  const [success,setSuccess] = useState<string>();
  async function run(operation:() => Promise<void>) {
    setPending(true);
    setError(undefined);
    setSuccess(undefined);
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Try again shortly.'); }
    finally { setPending(false); }
  }
  return { pending,error,success,setSuccess,run };
}

function Order({ data }: { data:Orders }) {
  const [order,setOrder] = useState(data);
  const [confirmation,setConfirmation] = useState<{ name:string;token:string;message:string;phrase:string }>();
  const action = useAction();
  async function refresh() {
    setOrder(await call<Orders>('get_purchase_order',{ orderId:order.id }));
  }
  function protect(name:string,phrase:string) {
    void action.run(async () => {
      const preview = await call<{ confirmationToken?:string;message?:string }>(name,{ orderId:order.id });
      if (!preview.confirmationToken) { await refresh(); return; }
      setConfirmation({ name,token:preview.confirmationToken,message:preview.message ?? 'Confirm this action.',phrase });
    });
  }
  return <Frame title="Purchase order" description={order.supplier}>
    <section className="body stack">
      <div className="between"><span className="badge neutral">{label(order.status)}</span><span className="sku">PO {order.id.slice(0,8).toUpperCase()}</span></div>
      {order.reminderAt && order.status === 'approved' && <div className="notice warning">Delivery is overdue. Follow up with the supplier.</div>}
      <div className="table-scroll" role="region" aria-label="Purchase order items" tabIndex={0}>
        <table><thead><tr><th scope="col">Product</th><th scope="col" className="numeric">Qty</th><th scope="col" className="numeric">Total</th></tr></thead>
          <tbody>{order.lines.map((line) => <tr key={line.sku}><th scope="row">{line.name}<span className="sku">{line.sku}</span></th><td className="numeric">{line.quantity}</td><td className="numeric">{currency(line.price*line.quantity)}</td></tr>)}</tbody></table>
      </div>
      <div className="between total"><span>Order total</span><strong>{currency(order.total)}</strong></div>
      <Status error={action.error} text={action.success}/>
      {confirmation && <section className="notice warning stack" aria-label="Confirm action">
        <p>{confirmation.message}</p><div className="actions"><button type="button" onClick={() => setConfirmation(undefined)} disabled={action.pending}>Cancel</button>
          <button type="button" className="primary" disabled={action.pending} onClick={() => void action.run(async () => {
            const confirmed = await call<Orders>(confirmation.name,{ orderId:order.id,confirmationToken:confirmation.token,answer:confirmation.phrase });
            setOrder(confirmed);
            setConfirmation(undefined);
            action.setSuccess(confirmation.phrase === 'APPROVE' ? 'Manager decision recorded.' : 'Delivery recorded.');
          })}>{action.pending ? 'Saving…' : confirmation.phrase === 'APPROVE' ? 'Confirm approval' : 'Confirm receipt'}</button>
        </div>
      </section>}
      {!confirmation && <div className="actions">
        {order.canSubmit && (order.status === 'draft' || order.status === 'approval_pending') && <button className="primary" disabled={action.pending} onClick={() => void action.run(async () => {
          setOrder(await call<Orders>('submit_purchase_order',{ orderId:order.id }));
          action.setSuccess('Approval workflow is active.');
        })}>{action.pending ? 'Working…' : order.status === 'draft' ? 'Submit for approval' : 'Ensure workflow is active'}</button>}
        {order.canApprove && order.status === 'approval_pending' && <button className="primary" disabled={action.pending} onClick={() => protect('approve_purchase_order','APPROVE')}>Approve order</button>}
        {order.status === 'approved' && <button className="primary" disabled={action.pending} onClick={() => protect('receive_purchase_order','RECEIVE')}>Record full delivery</button>}
        <button disabled={action.pending} onClick={() => void action.run(refresh)}>{action.pending ? 'Working…' : 'Refresh'}</button>
      </div>}
    </section>
  </Frame>;
}

type Choice = { value:string; name:string; detail:string };

function InlinePicker({ title, value, choices, disabled, onSelect }: {
  title:string; value:string; choices:Choice[]; disabled:boolean; onSelect:(value:string) => void;
}) {
  const selected = choices.find((choice) => choice.value === value);
  const text = selected?.name ?? `Choose a ${title.toLowerCase()}`;
  return <div className="picker">
    <span className="picker-label">{title}</span>
    {disabled ? <span className="picker-trigger muted">{text}</span> :
      <details>
        <summary className="picker-trigger" aria-label={`${title}: ${text}`}>{text}</summary>
        <ul className="picker-options" aria-label={`${title} choices`}>
          {choices.map((choice) => <li key={choice.value}>
            <button type="button" aria-pressed={choice.value === value} onClick={(event) => {
              const disclosure = event.currentTarget.closest('details');
              if (disclosure) {
                disclosure.open = false;
                disclosure.querySelector('summary')?.focus();
              }
              onSelect(choice.value);
            }}>
              <span>{choice.name}</span><small className="muted">{choice.detail}</small>
            </button>
          </li>)}
        </ul>
      </details>}
  </div>;
}

function Reorder({ data }: { data:Catalog }) {
  const [supplier,setSupplier] = useState(data.products[0]?.supplier ?? data.suppliers[0]?.code ?? '');
  const [lines,setLines] = useState<{ sku:string;quantity:string }[]>([{ sku:'',quantity:'1' }]);
  const [saved,setSaved] = useState<Orders>();
  const action = useAction();
  const choices = data.products.filter((part) => part.supplier === supplier);
  const total = lines.reduce((sum,item) => sum+(choices.find(({ sku }) => sku === item.sku)?.price ?? 0)*(Number(item.quantity) || 0),0);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(async () => {
      if (lines.some(({ sku }) => !sku)) throw new Error('Choose a product for each order item.');
      if (new Set(lines.map(({ sku }) => sku)).size !== lines.length) throw new Error('Choose each product once.');
      setSaved(await call<Orders>('create_purchase_order',{ supplier,lines:lines.map(({ sku,quantity }) => ({ sku,quantity:Number(quantity) })) }));
    });
  }
  if (saved) return <><div className="notice success" role="status">Purchase order draft saved.</div><Order data={saved}/></>;
  return <Frame title="Reorder products" description="Choose a supplier and save a purchase order draft.">
    <form className="body stack" onSubmit={save}>
      {data.suppliers.length === 0 && <div className="notice">No suppliers have been set up for this company.</div>}
      <InlinePicker title="Supplier" value={supplier} disabled={action.pending || !data.suppliers.length}
        choices={data.suppliers.map(({ code,name }) => ({ value:code,name,detail:code }))}
        onSelect={(value) => {
          if (value !== supplier) {
            setSupplier(value);
            setLines([{ sku:'',quantity:'1' }]);
          }
        }}/>
      <fieldset disabled={action.pending || !choices.length}><legend>Order items</legend>
        {lines.map((line,index) => <div className="form-row" key={index}>
          <InlinePicker title="Product" value={line.sku} disabled={action.pending || !choices.length}
            choices={choices.map(({ sku,name,price }) => ({ value:sku,name,detail:`${sku} · ${currency(price)}` }))}
            onSelect={(sku) => setLines(lines.map((item,at) => at===index ? { ...item,sku } : item))}/>
          <label>Qty<input type="number" min="1" max="10000" required value={line.quantity} onChange={(event) => setLines(lines.map((item,at) => at===index ? { ...item,quantity:event.target.value } : item))}/></label>
          {lines.length > 1 && <button type="button" className="line-remove" aria-label={`Remove line ${index+1}`} onClick={() => setLines(lines.filter((_item,at) => at!==index))}>Remove</button>}
        </div>)}
        {lines.length < Math.min(choices.length,25) && <button type="button" onClick={() => setLines([...lines,{ sku:'',quantity:'1' }])}>Add item</button>}
      </fieldset>
      {supplier && choices.length === 0 && <div className="notice">No matching products for this supplier.</div>}
      <div className="between total"><span>Estimated total</span><strong>{currency(total)}</strong></div>
      <Status error={action.error}/>
      <div className="actions"><button className="primary" disabled={action.pending || !choices.length}>{action.pending ? 'Saving draft…' : 'Save draft'}</button></div>
    </form>
  </Frame>;
}

function Dashboard({ data }: { data:Kpis }) {
  const stats = [['Catalog products',data.products],['Low stock',data.low],['Out of stock',data.out],
    ['Open purchase orders',data.open],['Open order value',currency(data.value)]];
  return <Frame title="Inventory overview" description="Current stock and purchasing for your company.">
    <dl className="body metrics">{stats.map(([key,value]) => <div className="metric" key={key}>
      <dt>{key}</dt><dd>{typeof value === 'number' ? number.format(value) : value}</dd></div>)}</dl>
  </Frame>;
}

type ImportConfirmation = { confirmationToken:string; importDraft:{ supplier:string;csv:string } };

function ConfirmImport({ data }: { data:ImportConfirmation }) {
  const [preview,setPreview] = useState(data);
  const [job,setJob] = useState<Import>();
  const action = useAction();
  if (job) return <Imports data={job}/>;
  return <Frame title="Review supplier price import" description={`Supplier ${preview.importDraft.supplier}`}>
    <section className="body stack">
      <p>Valid rows replace the current catalog prices. Rejected rows appear in the import report.</p>
      <pre className="csv-preview" tabIndex={0} aria-label="CSV to import">{preview.importDraft.csv}</pre>
      <Status error={action.error} text={action.success}/>
      <div className="actions">
        <button className="primary" disabled={action.pending} onClick={() => void action.run(async () => {
          const response = await call<Import | ImportConfirmation>('start_price_import',{
            ...preview.importDraft,confirmationToken:preview.confirmationToken,answer:'IMPORT',
          });
          if ('importDraft' in response) {
            setPreview(response);
            action.setSuccess('Confirmation refreshed. Review the CSV and select Confirm import again.');
          } else {
            setJob(response);
          }
        })}>{action.pending ? 'Starting…' : 'Confirm import'}</button>
      </div>
    </section>
  </Frame>;
}

function Imports({ data }: { data:Import }) {
  const [job,setJob] = useState(data);
  const action = useAction();
  const remaining = job.total-job.applied-job.failed;
  return <Frame title="Supplier price import" description={`Import ${job.id.slice(0,8)}`}>
    <section className="body stack">
      <div className="between"><span className="badge neutral">{label(job.state)}</span><span>{job.total-remaining} of {job.total} processed</span></div>
      <progress value={job.total-remaining} max={job.total || 1} aria-label="Rows processed"/>
      <dl className="metrics"><div className="metric"><dt>Applied</dt><dd>{job.applied}</dd></div>
        <div className="metric"><dt>Rejected</dt><dd>{job.failed}</dd></div><div className="metric"><dt>Remaining</dt><dd>{remaining}</dd></div></dl>
      {job.state === 'complete' && <div className={`notice ${job.failed ? 'warning' : 'success'}`}>{job.failed ? 'Completed with rejected rows.' : 'All prices were imported.'}</div>}
      {job.state === 'stopped' && <div className="notice error">The import stopped after the manager lost access.</div>}
      {job.errors.length > 0 && <ul className="rejections">{job.errors.map((item) => <li key={item.row}><strong>Row {item.row}</strong> {item.error}</li>)}</ul>}
      <Status error={action.error} text={action.success}/>
      <div className="actions"><button disabled={action.pending} onClick={() => void action.run(async () =>
        setJob(await call<Import>('get_price_import',{ importId:job.id })))}>{action.pending ? 'Working…' : 'Refresh progress'}</button>
        {job.state === 'enqueue_failed' && <button className="primary" disabled={action.pending} onClick={() => void action.run(async () =>
          setJob(await call<Import>('resume_price_import',{ importId:job.id })))}>Resume import</button>}</div>
    </section>
  </Frame>;
}

function Billing({ data }: { data:Plan }) {
  const action = useAction();
  return <Frame title="Company plan" description={`Usage period · ${data.month} UTC`}>
    <section className="body stack">
      <div className="between"><span className="badge neutral">{data.plan}</span><span>{number.format(data.remaining)} units remaining</span></div>
      <progress value={Math.min(data.used,data.limit)} max={data.limit} aria-label="Monthly plan usage"/>
      <div className="muted">{number.format(data.used)} of {number.format(data.limit)} units used</div>
      <Status error={action.error}/>
      <div className="actions"><button className="primary" disabled={action.pending} onClick={() => void action.run(async () => {
        const response = await app.openLink({ url:data.url });
        if (response.isError) throw new Error('Could not open plans. Use the link in the chat response.');
      })}>{action.pending ? 'Opening…' : data.canUpgrade ? 'Manage plan' : 'View plans'}</button></div>
    </section>
  </Frame>;
}

const titles = { reorder:'Reorder products',order:'Purchase order',kpis:'Inventory overview',imports:'Supplier price import',billing:'Company plan' };

function Widget() {
  const [data,setData] = useState<unknown>();
  const [error,setError] = useState<string>();
  useEffect(() => connect((value,message) => {
    setData(value);
    setError(message);
  }),[]);
  if (error) return <Frame title={titles[WIDGET_VIEW]}><section className="body"><Status error={error}/></section></Frame>;
  if (!data) return <Frame title={titles[WIDGET_VIEW]}><Skeleton/></Frame>;
  switch (WIDGET_VIEW) {
    case 'reorder': return <Reorder data={data as Catalog}/>;
    case 'order': return <Order key={(data as Orders).id} data={data as Orders}/>;
    case 'kpis': return <Dashboard data={data as Kpis}/>;
    case 'imports': {
      const payload = data as Import | ImportConfirmation;
      return 'importDraft' in payload
        ? <ConfirmImport key={payload.confirmationToken} data={payload}/>
        : <Imports key={payload.id} data={payload}/>;
    }
    case 'billing': return <Billing data={data as Plan}/>;
  }
}

createRoot(document.getElementById('root')!).render(<Widget/>);
