import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

// Stateless receipts: ms1.<base64url(deflate-raw(JSON))>.<base64url(HMAC-SHA256)>.
// Any serverless instance holding the same secret can verify a receipt, so permalinks never depend on process memory.
const PREFIX = 'ms1';
export const RECEIPT_TOKEN_PATTERN = /^ms1\.[A-Za-z0-9_-]{16,16000}\.[A-Za-z0-9_-]{43}$/;
export const RECEIPT_ALG = 'HMAC-SHA256';

/** Signing key: RECEIPT_SIGNING_SECRET, else a one-way derivation of the server-held CoinGecko key, else per-process random. */
export function resolveSigningSecret(env = process.env) {
  const explicit = env.RECEIPT_SIGNING_SECRET;
  if (typeof explicit === 'string' && explicit.length >= 32) return { secret: Buffer.from(explicit, 'utf8'), source: 'env' };
  if (env.COINGECKO_API_KEY) {
    return { secret: createHmac('sha256', 'mint-sentinel/receipt-signing/v1').update(env.COINGECKO_API_KEY).digest(), source: 'derived' };
  }
  return { secret: randomBytes(32), source: 'ephemeral' };
}

export function createReceiptSigner(secret = randomBytes(32)) {
  const key = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : Buffer.from(secret);
  if (key.length < 16) throw new Error('Receipt signing secret is too short.');
  const mac = body => createHmac('sha256', key).update(body).digest('base64url');
  function sign(receipt) {
    const body = PREFIX + '.' + deflateRawSync(Buffer.from(JSON.stringify(receipt), 'utf8')).toString('base64url');
    return body + '.' + mac(body);
  }
  function verify(token) {
    if (typeof token !== 'string' || !RECEIPT_TOKEN_PATTERN.test(token)) return null;
    const cut = token.lastIndexOf('.');
    const body = token.slice(0, cut);
    const given = Buffer.from(token.slice(cut + 1), 'utf8');
    const expected = Buffer.from(mac(body), 'utf8');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    try {
      const json = inflateRawSync(Buffer.from(body.slice(PREFIX.length + 1), 'base64url'), { maxOutputLength: 512 * 1024 });
      const receipt = JSON.parse(json.toString('utf8'));
      return receipt && typeof receipt === 'object' && !Array.isArray(receipt) ? receipt : null;
    } catch { return null; }
  }
  return { sign, verify };
}

export const tokenDigest = token => createHash('sha256').update(String(token)).digest('hex');
