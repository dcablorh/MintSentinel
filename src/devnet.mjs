import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { isMint } from './model.mjs';
import { tokenDigest } from './receipt-token.mjs';

// Post-allow Devnet proof: an unsigned memo transaction that a connected wallet signs on Solana Devnet.
// Strictly gated: only a verified receipt whose decision is "allow" can produce or relay a proof transaction.
export const SOLANA_DEVNET_RPC = 'https://api.devnet.solana.com';
export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Decode(text) {
  let n = 0n;
  for (const ch of text) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid base58.');
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  const zeros = text.match(/^1*/)[0].length;
  return Buffer.from([...new Array(zeros).fill(0), ...bytes]);
}
export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}
const compactU16 = n => {
  const out = [];
  let v = n;
  for (;;) {
    let byte = v & 0x7f;
    v >>= 7;
    if (v === 0) { out.push(byte); return out; }
    out.push(byte | 0x80);
  }
};
export class GateLockedError extends Error {}

export function memoFor(receipt, token) {
  return 'Mint Sentinel receipt ' + receipt.id + ' decision=' + receipt.decision + ' mode=' + receipt.mode
    + ' tool=' + receipt.tool + ' sha256=' + tokenDigest(token).slice(0, 32);
}

/** Legacy transaction message: payer (signer, writable) + Memo program (readonly), one memo instruction, no other accounts. */
export function buildMemoMessage({ payer, memo, blockhash }) {
  const payerKey = base58Decode(payer), program = base58Decode(MEMO_PROGRAM_ID), hash = base58Decode(blockhash);
  if (payerKey.length !== 32 || hash.length !== 32) throw new Error('Invalid payer or blockhash.');
  const data = Buffer.from(memo, 'utf8');
  return Buffer.from([
    1, 0, 1,
    ...compactU16(2), ...payerKey, ...program,
    ...hash,
    ...compactU16(1), 1, ...compactU16(0), ...compactU16(data.length), ...data
  ]);
}
export function unsignedTransaction(message) {
  return Buffer.concat([Buffer.from(compactU16(1)), Buffer.alloc(64), message]);
}
export function verifySignedMemoTransaction(bytes, { payer, memo }) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 + 64 + 3 || bytes[0] !== 1) return { ok: false, reason: 'Expected exactly one signature.' };
  const signature = bytes.subarray(1, 65);
  const message = bytes.subarray(65);
  const payerKey = base58Decode(payer);
  if (message[0] !== 1 || message[1] !== 0 || message[2] !== 1 || message[3] !== 2) return { ok: false, reason: 'Unexpected message header.' };
  if (!message.subarray(4, 36).equals(payerKey)) return { ok: false, reason: 'Fee payer does not match the connected wallet.' };
  if (!message.subarray(36, 68).equals(base58Decode(MEMO_PROGRAM_ID))) return { ok: false, reason: 'Unexpected program.' };
  if (message.indexOf(Buffer.from(memo, 'utf8')) < 0) return { ok: false, reason: 'Memo does not match this receipt.' };
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: payerKey.toString('base64url') }, format: 'jwk' });
  if (!verifySignature(null, message, key, signature)) return { ok: false, reason: 'Wallet signature does not verify.' };
  return { ok: true, signature: base58Encode(signature) };
}

export function createDevnet({ fetcher = fetch, rpc = SOLANA_DEVNET_RPC, verifyReceipt }) {
  async function call(method, params) {
    const response = await fetcher(rpc, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'mint-sentinel-devnet', method, params }), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Devnet RPC HTTP ' + response.status);
    const reply = await response.json();
    if (reply.error) throw Object.assign(new Error(String(reply.error.message ?? 'Devnet RPC error').slice(0, 300)), { rpc: true });
    return reply.result;
  }
  function allowed(token) {
    const receipt = verifyReceipt(token);
    if (!receipt) throw new GateLockedError('Receipt signature is invalid. Devnet proof stays locked.');
    if (receipt.decision !== 'allow') throw new GateLockedError('Execution gate locked: receipt decision is ' + String(receipt.decision).toUpperCase() + '. Only ALLOW unlocks the Devnet proof.');
    return receipt;
  }
  async function prepare({ receiptToken, payer }) {
    if (!isMint(payer)) throw new Error('Connect a wallet with a valid Solana public key.');
    const receipt = allowed(receiptToken);
    const memo = memoFor(receipt, receiptToken);
    const [{ value: { blockhash, lastValidBlockHeight } }, balance] = await Promise.all([
      call('getLatestBlockhash', [{ commitment: 'confirmed' }]),
      call('getBalance', [payer, { commitment: 'confirmed' }]).then(r => r.value).catch(() => null)
    ]);
    const message = buildMemoMessage({ payer, memo, blockhash });
    return {
      cluster: 'devnet', rpc, payer, memo, blockhash, lastValidBlockHeight, payerBalanceLamports: balance,
      transaction: unsignedTransaction(message).toString('base64'), message: message.toString('base64'),
      note: 'Unsigned Solana Devnet memo transaction. It moves no funds; the fee payer needs a little Devnet SOL to land it.'
    };
  }
  async function submit({ receiptToken, payer, signedTransaction }) {
    if (!isMint(payer)) throw new Error('Connect a wallet with a valid Solana public key.');
    const receipt = allowed(receiptToken);
    if (typeof signedTransaction !== 'string' || signedTransaction.length > 4000) throw new Error('Signed transaction missing.');
    const bytes = Buffer.from(signedTransaction, 'base64');
    const memo = memoFor(receipt, receiptToken);
    const checked = verifySignedMemoTransaction(bytes, { payer, memo });
    if (!checked.ok) throw new Error(checked.reason);
    try {
      const signature = await call('sendTransaction', [bytes.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
      return { cluster: 'devnet', broadcast: true, signature, explorer: 'https://explorer.solana.com/tx/' + signature + '?cluster=devnet', memo, signatureVerified: true };
    } catch (err) {
      return { cluster: 'devnet', broadcast: false, signature: checked.signature, memo, signatureVerified: true, error: String(err?.message ?? 'Devnet broadcast failed.').slice(0, 300) };
    }
  }
  /** Fallback for wallets without signTransaction: an ed25519 signMessage over the exact receipt memo. */
  async function verifyMessage({ receiptToken, payer, signature }) {
    if (!isMint(payer)) throw new Error('Connect a wallet with a valid Solana public key.');
    const receipt = allowed(receiptToken);
    const memo = memoFor(receipt, receiptToken);
    const sig = typeof signature === 'string' ? Buffer.from(signature, 'base64') : Buffer.alloc(0);
    if (sig.length !== 64) throw new Error('Expected a 64-byte ed25519 signature.');
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: base58Decode(payer).toString('base64url') }, format: 'jwk' });
    if (!verifySignature(null, Buffer.from(memo, 'utf8'), key, sig)) throw new Error('Wallet signature does not verify.');
    return { verified: true, payer, memo, signature: base58Encode(sig), note: 'Off-chain signed attestation of an ALLOW receipt. Nothing was broadcast.' };
  }
  return { prepare, submit, verifyMessage, allowed };
}
