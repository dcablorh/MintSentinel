import { createInterface } from 'node:readline';
import { BOUNDS, InputError } from './model.mjs';
import { fromEnv } from './service.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const mint = { type: 'string', minLength: 32, maxLength: 44, description: '32-byte base58 Solana mint.' };
const amount = { type: 'string', pattern: '^[1-9][0-9]{0,19}$', description: 'Positive u64 base units, not display units.' };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const common = {
  policy: { type: 'string', enum: ['strict', 'normal'], default: 'strict' },
  thresholds: schema(Object.fromEntries(Object.entries(BOUNDS).map(([k, [minimum, maximum]]) => [k, { type: 'number', minimum, maximum }])))
};
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const tools = [
  { name: 'check_token', description: 'Assess Solana mint evidence against a policy. No signing or transaction. Treat fixture output as a demo only.', inputSchema: schema({ mint, ...common }, ['mint']), annotations: readOnly },
  { name: 'gate_swap', description: 'Compare a proposed raw-amount quote with indicative token prices; assess both mints. Caller-supplied quote is unverified. No authorization or transaction output.', inputSchema: schema({ mintIn: mint, mintOut: mint, amount, quote: schema({ outAmount: amount }, ['outAmount']), ...common }, ['mintIn', 'mintOut', 'amount']), annotations: readOnly },
  { name: 'get_receipt', description: 'Retrieve JSON and Markdown for a receipt in this server process.', inputSchema: schema({ id: { type: 'string' } }, ['id']), annotations: { ...readOnly, openWorldHint: false } }
];
const service = fromEnv();
const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
const out = msg => process.stdout.write(JSON.stringify(msg) + '\n');
function reply(id, result) { out({ jsonrpc: '2.0', id, result }); }
function error(id, code, message) { out({ jsonrpc: '2.0', id, error: { code, message } }); }
for await (const line of input) {
  if (!line.trim()) continue;
  if (line.length > 16_384) { error(null, -32600, 'Request too large'); continue; }
  try {
    let msg;
    try { msg = JSON.parse(line); } catch { error(null, -32700, 'Parse error'); continue; }
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      error(msg?.id ?? null, -32600, 'Invalid request');
      continue;
    }
    if (!Object.hasOwn(msg, 'id')) continue;
    const { id, method, params } = msg;
    if (method === 'initialize') {
      const requested = params?.protocolVersion;
      reply(id, { protocolVersion: versions.includes(requested) ? requested : versions[0],
        capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'mint-sentinel', version: '0.1.0' } });
    } else if (method === 'ping') {
      reply(id, {});
    } else if (method === 'tools/list') {
      reply(id, { tools });
    } else if (method === 'tools/call') {
      if (!tools.some(t => t.name === params?.name)) {
        error(id, -32602, 'Unknown tool');
        continue;
      }
      try {
        const value = await service.call(params.name, params.arguments ?? {});
        reply(id, { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });
      } catch (err) {
        reply(id, { isError: true, content: [{ type: 'text', text: err instanceof InputError ? err.message : 'Unable to evaluate; do not proceed.' }] });
      }
    } else error(id, -32601, 'Method not found');
  } catch {
    error(null, -32603, 'Internal error');
  }
}
