// Vercel serverless adapter: routes every request into the existing node:http handler.
// Secrets stay server-side in Vercel env vars (never NEXT_PUBLIC_*).
import { createHttp } from '../src/http.mjs';
import { fromEnv } from '../src/service.mjs';

const server = createHttp(fromEnv({ mode: 'live' }));
export default function handler(req, res) {
  server.emit('request', req, res);
}
