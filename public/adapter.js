class CheckError extends Error {
  constructor(message, retryable) {
    super(message);
    this.retryable = retryable;
  }
}
async function request(path, options) {
  let response;
  try { response = await fetch(path, options); }
  catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new CheckError('Could not reach the evidence service. Your inputs are still here.', true);
  }
  if (!response.ok) {
    if (response.status < 500) {
      const payload = await response.json().catch(() => ({}));
      throw new CheckError(payload.error || 'Check your inputs and try again.', response.status === 429);
    }
    throw new CheckError('The evidence service is unavailable. Your inputs are still here.', true);
  }
  return response;
}
export async function configuration() {
  return (await request('./v1/config')).json();
}
export async function check(action, data, signal) {
  return (await request('./v1/' + action, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal
  })).json();
}
export async function markdown(receipt) {
  return (await request('./v1/receipts/' + encodeURIComponent(receipt.receiptToken || receipt.id) + '?format=md')).text();
}
export async function post(path, data) {
  return (await request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })).json();
}
let rpcId = 0;
/** JSON-RPC call to the hosted MCP endpoint, the same way an external agent would. */
export async function mcp(method, params) {
  const reply = await (await request('./mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params })
  })).json();
  if (reply.error) throw new CheckError(reply.error.message, false);
  return reply.result;
}
export async function mcpTool(name, args) {
  const result = await mcp('tools/call', { name, arguments: args });
  if (result.isError) throw new CheckError(result.content?.[0]?.text || 'Tool call failed.', false);
  return result.structuredContent;
}
