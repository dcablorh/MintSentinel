import { BOUNDS, InputError } from './model.mjs';

// Shared MCP tool surface for stdio (src/mcp.mjs) and hosted HTTP (POST /mcp).
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'mint-sentinel', version: '0.2.0' };
const mint = { type: 'string', minLength: 32, maxLength: 44, description: '32-byte base58 Solana mint.' };
const amount = { type: 'string', pattern: '^[1-9][0-9]{0,19}$', description: 'Positive u64 base units, not display units.' };
const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const common = {
  policy: { type: 'string', enum: ['strict', 'normal'], default: 'strict' },
  thresholds: schema(Object.fromEntries(Object.entries(BOUNDS).map(([k, [minimum, maximum]]) => [k, { type: 'number', minimum, maximum }])))
};
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
export const TOOLS = [
  {
    name: 'check_token',
    description: 'Pre-execution firewall check for one Solana mint: CoinGecko Token Info, top holders, pools and price, corroborated by finalized Solana RPC. Returns allow / warn / block with a cited, HMAC-signed receipt. Read-only; no signing or transaction.',
    inputSchema: schema({ mint, ...common }, ['mint']), annotations: readOnly
  },
  {
    name: 'gate_swap',
    description: 'Gate a proposed Solana swap before signing. Assesses both mints and independently re-values the output server-side from live CoinGecko prices (and a live Jupiter route quote when reachable); warns or blocks when the caller quote deviates beyond policy. Omit quote to let the server fetch the route itself. Read-only; no authorization or transaction output.',
    inputSchema: schema({ mintIn: mint, mintOut: mint, amount, quote: schema({ outAmount: amount }, ['outAmount']), ...common }, ['mintIn', 'mintOut', 'amount']), annotations: readOnly
  },
  {
    name: 'get_receipt',
    description: 'Verify and return a receipt (JSON + Markdown). Pass the stateless signed receiptToken from a previous call; it verifies on any server instance.',
    inputSchema: schema({ token: { type: 'string', description: 'receiptToken from check_token / gate_swap.' }, id: { type: 'string', description: 'Legacy in-process receipt ID.' } }),
    annotations: { ...readOnly, openWorldHint: false }
  }
];

export function createMcpHandler(service) {
  /** Returns a JSON-RPC response object, or null for notifications. */
  return async function handle(msg) {
    const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
    const error = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    try {
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return error(msg?.id ?? null, -32600, 'Invalid request');
      }
      if (!Object.hasOwn(msg, 'id')) return null;
      const { id, method, params } = msg;
      if (method === 'initialize') {
        const requested = params?.protocolVersion;
        return reply(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
          instructions: 'Call check_token or gate_swap before any agent signs a Solana transaction. Treat only "allow" as passing; an allow is still not execution authorization. Data by CoinGecko API.'
        });
      }
      if (method === 'ping') return reply(id, {});
      if (method === 'tools/list') return reply(id, { tools: TOOLS });
      if (method === 'tools/call') {
        if (!TOOLS.some(t => t.name === params?.name)) return error(id, -32602, 'Unknown tool');
        try {
          const value = await service.call(params.name, params.arguments ?? {});
          return reply(id, { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });
        } catch (err) {
          return reply(id, { isError: true, content: [{ type: 'text', text: err instanceof InputError ? err.message : 'Unable to evaluate; do not proceed.' }] });
        }
      }
      return error(id, -32601, 'Method not found');
    } catch {
      return error(null, -32603, 'Internal error');
    }
  };
}
