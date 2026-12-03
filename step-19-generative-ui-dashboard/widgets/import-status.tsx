import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { app, errorText } from './bridge';
import { DataTable, Kpis, Report, Widget, useWidgetResult } from './components';

type Import = { importId: string; state: string; reason: string | null; totalRows: number;
  done: number; failed: number; failures: { row_no: number; reason: string }[]; moreFailures: boolean };
function isImport(value: unknown): value is Import {
  return !!value && typeof value === 'object' && Array.isArray((value as Import).failures);
}

function ImportStatus() {
  const { data, error, setData, setError } = useWidgetResult(isImport, 'The import status response was incomplete.');
  const [busy, setBusy] = useState(false);
  async function refresh(importId: string) {
    setBusy(true);
    try {
      const result = await app.callServerTool({ name: 'get_import_status', arguments: { importId } });
      if (result.isError || !isImport(result.structuredContent)) {
        setData(null);
        throw new Error(result.content?.find((part) => part.type === 'text')?.text ?? 'Could not refresh the import.');
      }
      setData(result.structuredContent);
      setError('');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  return <Widget title="Order import" loading={!data} error={error}>
    {data && <Report status={data.state} detail={data.reason}>
      <Kpis metrics={[
        { label: 'Imported', value: data.done }, { label: 'Rejected', value: data.failed },
        { label: 'Unprocessed', value: data.totalRows - data.done - data.failed },
      ]} />
      {data.failures.length > 0 && <DataTable label="Rejected rows" columns={['Row', 'Reason']}
        rows={data.failures.map(({ row_no, reason }) => ({ key: String(row_no), cells: [row_no, reason] }))} />}
      {data.moreFailures && <p>Showing the first {data.failures.length} rejected rows.</p>}
      <p className="identifier">Import ID {data.importId}</p>
      <button type="button" disabled={busy} onClick={() => void refresh(data.importId)}>{busy ? 'Refreshing…' : 'Refresh status'}</button>
    </Report>}
  </Widget>;
}
createRoot(document.getElementById('root')!).render(<ImportStatus />);
