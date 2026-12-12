import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { InputError } from './model.mjs';
import { FIXTURE, LIVE_ALLOWLIST, DEFAULT_COINGECKO_BASE_URL } from './research.mjs';
import { fromEnv } from './service.mjs';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/adapter.js', ['adapter.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']]
]);
const routes = new Map([
  ['/v1/check_token', 'check_token'], ['/v1/gate_swap', 'gate_swap']
]);
const headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
async function readJson(req) {
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > 8192) return null;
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
export function createHttp(service = fromEnv()) {
  const server = createServer(async (req, res) => {
    function send(status, data, type = 'application/json; charset=utf-8') {
      res.writeHead(status, { ...headers, 'Content-Type': type });
      res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
    }
    const authority = (req.headers.host ?? '').toLowerCase();
    const local = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(authority);
    const hosted = !local && publicHosts().has(authority);
    const expectedOrigin = (hosted ? 'https://' : 'http://') + authority;
    if ((!local && !hosted) || (req.headers.origin && req.headers.origin !== expectedOrigin)) {
      return send(403, { error: 'Same-origin requests to an allowed host only.' });
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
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
            hasCoinGeckoKey: service.mode === 'live' ? Boolean(process.env.COINGECKO_API_KEY) : false
          });
        }
        const matches = /^\/v1\/receipts\/([a-f0-9-]{36})$/.exec(url.pathname);
        if (matches) {
          const result = await service.call('get_receipt', { id: matches[1] });
          return url.searchParams.get('format') === 'md' ? send(200, result.markdown, 'text/markdown; charset=utf-8') : send(200, result.receipt);
        }
      }
      if (req.method === 'POST' && routes.has(url.pathname)) {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
          return send(415, { error: 'Use Content-Type: application/json.' });
        }
        const n = Number(req.headers['content-length'] ?? 0);
        if (n > 8192) return send(413, { error: 'Request too large.' });
        const data = await readJson(req);
        if (!data) return send(400, { error: 'Send a valid JSON object (max 8 KiB).' });
        return send(200, await service.call(routes.get(url.pathname), data));
      }
      return send(404, { error: 'Not found.' });
    } catch (err) {
      if (err instanceof InputError) return send(url.pathname.startsWith('/v1/receipts/') ? 404 : 400, { error: err.message });
      return send(500, { error: 'Unable to evaluate. Do not proceed.' });
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 4202);
  createHttp().listen(port, '127.0.0.1', () => console.log('Mint Sentinel: http://127.0.0.1:' + port));
}
