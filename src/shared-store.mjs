// Optional shared store (Upstash Redis over its REST API, as installed by the Vercel Marketplace) so rate limits and
// single-use receipt claims hold across serverless instances. With no store configured, everything falls back to the
// per-instance behavior and says so in the response.
export function redisFromEnv(env = process.env, fetcher = fetch) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token || !/^https:\/\//.test(url)) return null;
  return createRedis({ url, token, fetcher });
}

export function createRedis({ url, token, fetcher = fetch, timeoutMs = 1500 }) {
  const base = url.replace(/\/$/, '');
  async function pipeline(commands) {
    const response = await fetcher(base + '/pipeline', {
      method: 'POST', redirect: 'error', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(commands), signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) throw new Error('Shared store HTTP ' + response.status);
    const rows = await response.json();
    return rows.map(row => { if (row.error) throw new Error('Shared store: ' + String(row.error).slice(0, 80)); return row.result; });
  }
  return { pipeline, command: async args => (await pipeline([args]))[0] };
}

/**
 * Fixed-window limiter backed by Redis (INCRBY + EXPIRE). Falls back to local when the store is unreachable,
 * so an outage degrades to the per-instance limit instead of opening or closing the gate.
 */
export function createSharedRateLimiter({ redis, local, limit = Number(process.env.RATE_LIMIT_PER_MIN) || 60, windowMs = 60_000, now = Date.now, prefix = 'gateprint:rl:' }) {
  return async function take(client, cost = 1) {
    const t = now();
    const bucket = Math.floor(t / windowMs);
    const key = prefix + bucket + ':' + client;
    try {
      const [count] = await redis.pipeline([['INCRBY', key, String(cost)], ['EXPIRE', key, String(Math.ceil(windowMs / 1000) + 5)]]);
      const n = Number(count);
      if (!Number.isFinite(n)) throw new Error('Unexpected store reply.');
      const resetSeconds = Math.max(1, Math.ceil(((bucket + 1) * windowMs - t) / 1000));
      return { ok: n <= limit, limit, remaining: Math.max(0, limit - n), resetSeconds, scope: 'shared' };
    } catch {
      return { ...local(client, cost), scope: 'instance' };
    }
  };
}

/** One-use claim, e.g. a receipt that already unlocked a swap. Returns true when this call won the claim. */
export function createClaimer({ redis, ttlSeconds = 1800, prefix = 'gateprint:used:' }) {
  return async function claim(id) {
    try { return (await redis.command(['SET', prefix + id, '1', 'NX', 'EX', String(ttlSeconds)])) === 'OK'; } catch { return true; }
  };
}
