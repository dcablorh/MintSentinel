import { createInterface } from 'node:readline';
import { createMcpHandler } from './mcp-core.mjs';
import { fromEnv } from './service.mjs';

const handle = createMcpHandler(fromEnv());
const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
const out = msg => process.stdout.write(JSON.stringify(msg) + '\n');
for await (const line of input) {
  if (!line.trim()) continue;
  if (line.length > 65_536) { out({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } }); continue; }
  let msg;
  try { msg = JSON.parse(line); } catch { out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
  const response = await handle(msg);
  if (response) out(response);
}
