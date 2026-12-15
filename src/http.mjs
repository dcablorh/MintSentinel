import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { InputError } from './model.mjs';
import { FIXTURE, LIVE_ALLOWLIST, DEFAULT_COINGECKO_BASE_URL } from './research.mjs';
import { fromEnv } from './service.mjs';
import { createMcpHandler, SERVER_INFO, TOOLS } from './mcp-core.mjs';
import { createDevnet, GateLockedError } from './devnet.mjs';
import { createDevnetSwap } from './devnet-swap.mjs';
import { createClaimer, createSharedRateLimiter, redisFromEnv } from './shared-store.mjs';
import { readFileSync } from 'node:fs';
import { RECEIPT_TOKEN_PATTERN } from './receipt-token.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/adapter.js', ['adapter.js', 'text/javascript; charset=utf-8']],
  ['/wallet.js', ['wallet.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/brand/mark.svg', ['brand/mark.svg','image/svg+xml']],
  ['/brand/wordmark.svg', ['brand/wordmark.svg','image/svg+xml']],
  ['/brand/favicon.svg', ['brand/favicon.svg','image/svg+xml']],
  ['/brand/field.webp', ['brand/field.webp','image/webp']],
  ['/brand/field-mobile.webp', ['brand/field-mobile.webp','image/webp']]
]);
const routes = new Map([
  ['/v1/check_token', 'check_token'], ['/v1/gate_swap', 'gate_swap']
]);
const headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
// Hosted MCP is meant for agents on other origins: read-only, no cookies, so open CORS is safe here.
const mcpCors = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, accept, mcp-protocol-version, mcp-session-id',
  'Access-Control-Max-Age': '600', 'Cross-Origin-Resource-Policy': 'cross-origin'
};
async function readJson(req, limit) {
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > limit) return null;
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return null; }
}
// Hosted deploys: exact hostnames only (PUBLIC_HOSTS, comma-separated, plus Vercel system URLs).
function publicHosts() {
  const list = [process.env.PUBLIC_HOSTS, process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]
    .filter(Boolean).join(',').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return new Set(list);
}
/** Per-client fixed-window limiter for the calls that spend upstream quota (best effort per serverless instance). */
export function createRateLimiter({ limit = Number(process.env.RATE_LIMIT_PER_MIN) || 60, windowMs = 60_000, now = Date.now } = {}) {
  const hits = new Map();
  const take = function take(client, cost = 1) {
    const t = now();
    let w = hits.get(client);
    if (!w || w.reset <= t) { w = { count: 0, reset: t + windowMs }; hits.delete(client); if (hits.size >= 5000) hits.delete(hits.keys().next().value); hits.set(client, w); }
    w.count += cost;
    return { ok: w.count <= limit, limit, remaining: Math.max(0, limit - w.count), resetSeconds: Math.max(1, Math.ceil((w.reset - t) / 1000)) };
  };
  take.limit = limit;
  return take;
}
const clientOf = req => String(req.headers['x-real-ip'] ?? req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'local').split(',')[0].trim();

const loadPools = () => {
  try { return JSON.parse(readFileSync(new URL('./devnet-pools.json', import.meta.url), 'utf8')).pools ?? []; } catch { return []; }
};

export function createHttp(service = fromEnv(), { devnet, devnetSwap, rateLimit, redis = redisFromEnv() } = {}) {
  const mcp = createMcpHandler(service);
  const limiter = createRateLimiter(rateLimit);
  const take = redis ? createSharedRateLimiter({ redis, local: limiter, limit: limiter.limit }) : async (client, cost) => ({ ...limiter(client, cost), scope: 'instance' });
  const limited = async (send, cost) => {
    const r = await take(clientOf(send.req), cost);
    const h = { 'RateLimit-Limit': String(r.limit), 'RateLimit-Remaining': String(r.remaining), 'RateLimit-Reset': String(r.resetSeconds), 'X-RateLimit-Scope': r.scope };
    for (const [k, v] of Object.entries(h)) send.res.setHeader(k, v);
    if (r.ok) return false;
    const where = r.scope === 'shared' ? 'across all server instances' : 'on this server instance (the shared store is not reachable, so this limit is per instance)';
    send(429, { error: 'Rate limit: ' + r.limit + ' checks per minute per client ' + where + '. Retry in ' + r.resetSeconds + ' s.' }, 'application/json; charset=utf-8', { ...h, 'Retry-After': String(r.resetSeconds) });
    return true;
  };
  const proof = devnet ?? createDevnet({ verifyReceipt: token => service.verifyReceipt(token) });
  const swapVenue = devnetSwap ?? createDevnetSwap({ allowed: proof.allowed, pools: loadPools(), claim: redis ? createClaimer({ redis }) : null });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const isMcp = url.pathname === '/mcp';
    function send(status, data, type = 'application/json; charset=utf-8', extra = {}) {
      res.writeHead(status, { ...headers, ...(isMcp ? mcpCors : {}), 'Content-Type': type, ...extra });
      res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
    }
    send.req = req; send.res = res;
    const authority = (req.headers.host ?? '').toLowerCase();
    const local = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(authority);
    const hosted = !local && publicHosts().has(authority);
    const expectedOrigin = (hosted ? 'https://' : 'http://') + authority;
    if ((!local && !hosted) || (!isMcp && req.headers.origin && req.headers.origin !== expectedOrigin)) {
      return send(403, { error: 'Same-origin requests to an allowed host only.' });
    }
    const jsonBody = async limit => {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) return { status: 415, error: 'Use Content-Type: application/json.' };
      if (Number(req.headers['content-length'] ?? 0) > limit) return { status: 413, error: 'Request too large.' };
      const data = await readJson(req, limit);
      return data === null ? { status: 400, error: 'Send valid JSON (max ' + Math.round(limit / 1024) + ' KiB).' } : { data };
    };
    try {
      if (isMcp) {
        if (req.method === 'OPTIONS') return send(204, '', 'text/plain; charset=utf-8');
        if (req.method === 'GET') {
          return send(405, {
            error: 'This MCP endpoint is stateless JSON-RPC over HTTP POST (no SSE stream).',
            server: SERVER_INFO, transport: 'streamable-http (JSON responses)', tools: TOOLS.map(t => t.name),
            example: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_token', arguments: { mint: LIVE_ALLOWLIST[0].mint, policy: 'normal' } } }
          }, 'application/json; charset=utf-8', { Allow: 'POST, OPTIONS' });
        }
        if (req.method !== 'POST') return send(405, { error: 'Use POST.' }, 'application/json; charset=utf-8', { Allow: 'POST, OPTIONS' });
        const body = await jsonBody(65_536);
        if (body.error) return send(body.status, { jsonrpc: '2.0', id: null, error: { code: body.status === 400 ? -32700 : -32600, message: body.error } });
        const batch = Array.isArray(body.data);
        if (batch && (body.data.length === 0 || body.data.length > 10)) return send(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch must hold 1-10 messages.' } });
        const toolCalls = (batch ? body.data : [body.data]).filter(m => m && m.method === 'tools/call').length;
        if (toolCalls && await limited(send, toolCalls)) return;
        const results = (await Promise.all((batch ? body.data : [body.data]).map(m => mcp(m)))).filter(Boolean);
        if (!results.length) return send(202, '', 'text/plain; charset=utf-8');
        return send(200, batch ? results : results[0]);
      }
      if (req.method === 'GET') {
        if (files.has(url.pathname)) {
          const [name, type] = files.get(url.pathname);
          return send(200, await readFile(new URL('../public/' + name, import.meta.url)), type);
        }
        if (url.pathname === '/v1/config') {
          return send(200, {
            mode: service.mode,
            fixture: service.mode === 'fixture' ? FIXTURE : null,
            liveAllowlist: service.mode === 'live' ? LIVE_ALLOWLIST : null,
            coingeckoBaseUrl: service.mode === 'live'
              ? (process.env.COINGECKO_BASE_URL || DEFAULT_COINGECKO_BASE_URL).replace(/\/$/, '')
              : null,
            hasCoinGeckoKey: service.mode === 'live' ? Boolean(process.env.COINGECKO_API_KEY) : false,
            mcpEndpoint: '/mcp', receipts: 'stateless HMAC-SHA256 tokens', devnetProof: 'unlocked only by an allow receipt'
          });
        }
        const match = /^\/v1\/receipts\/([^/]+)$/.exec(url.pathname);
        if (match) {
          const ref = decodeURIComponent(match[1]);
          const input = RECEIPT_TOKEN_PATTERN.test(ref) ? { token: ref } : /^[a-f0-9-]{36}$/.test(ref) ? { id: ref } : null;
          if (!input) return send(404, { error: 'Unknown receipt reference.' });
          const result = await service.call('get_receipt', input);
          return url.searchParams.get('format') === 'md'
            ? send(200, result.markdown, 'text/markdown; charset=utf-8')
            : send(200, { ...result.receipt, verification: result.verification });
        }
      }
      if (req.method === 'POST' && routes.has(url.pathname)) {
        const body = await jsonBody(8192);
        if (body.error) return send(body.status, { error: body.error });
        if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) return send(400, { error: 'Send a valid JSON object (max 8 KiB).' });
        if (await limited(send, 1)) return;
        return send(200, await service.call(routes.get(url.pathname), body.data));
      }
      if (req.method === 'GET' && url.pathname === '/v1/devnet/venues') {
        try { return send(200, { cluster: 'devnet', venues: await swapVenue.venues() }); } catch { return send(502, { error: 'Devnet RPC unavailable.' }); }
      }
      if (req.method === 'POST' && (url.pathname === '/v1/devnet/swap/prepare' || url.pathname === '/v1/devnet/swap/submit')) {
        const body = await jsonBody(32_768);
        if (body.error) return send(body.status, { error: body.error });
        if (await limited(send, 1)) return;
        try {
          return send(200, url.pathname.endsWith('/prepare') ? await swapVenue.prepare(body.data ?? {}) : await swapVenue.submit(body.data ?? {}));
        } catch (err) {
          if (err instanceof GateLockedError) return send(403, { error: err.message, locked: true });
          return send(err?.rpc ? 502 : 400, { error: String(err?.message ?? 'Devnet swap failed.').slice(0, 300) });
        }
      }
      if (req.method === 'POST' && (url.pathname === '/v1/devnet/prepare' || url.pathname === '/v1/devnet/submit' || url.pathname === '/v1/devnet/verify_message')) {
        const body = await jsonBody(32_768);
        if (body.error) return send(body.status, { error: body.error });
        const d = body.data ?? {};
        try {
          if (url.pathname === '/v1/devnet/prepare') return send(200, await proof.prepare(d));
          if (url.pathname === '/v1/devnet/submit') return send(200, await proof.submit(d));
          return send(200, await proof.verifyMessage(d));
        } catch (err) {
          if (err instanceof GateLockedError) return send(403, { error: err.message, locked: true });
          return send(err?.rpc ? 502 : 400, { error: String(err?.message ?? 'Devnet proof failed.').slice(0, 300) });
        }
      }
      return send(404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof InputError) return send(url.pathname.startsWith('/v1/receipts/') ? 404 : 400, { error: err.message });
      return send(500, { error: 'Unable to evaluate. Do not proceed.' });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 15_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 4202);
  createHttp().listen(port, '127.0.0.1', () => console.log('Gateprint: http://127.0.0.1:' + port));
}
