const maxBytes = 256 * 1024;

function reject(status: number, code: number, message: string) {
  return Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}
// Bound the bytes read even when the caller omits Content-Length.
export async function readMcpRequest(request: Request): Promise<Request | Response> {
  const overflow = () => reject(413, -32600, 'MCP request exceeds the 256 KiB limit.');
  if (Number(request.headers.get('content-length')) > maxBytes) return overflow();
  if (!request.body) return request;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > maxBytes) {
        await reader.cancel();
        return overflow();
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    return new Request(request, { body: bytes.subarray(0, length) });
  } catch {
    return reject(400, -32700, 'Could not read the MCP request.');
  } finally {
    reader.releaseLock();
  }
}
