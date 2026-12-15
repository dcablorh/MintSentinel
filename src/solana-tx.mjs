// Dependency-free Solana helpers: base58, PDA derivation, legacy message compilation, and the handful of
// System / SPL Token / Associated Token / SPL Token-Swap / Memo instructions the Gateprint Devnet swap needs.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as edSign } from 'node:crypto';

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

export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const TOKEN_SWAP_PROGRAM = 'SwaPpA9LAaLfeLi3a68M4DjnLqgtticKg6CnyNwgAC8';
export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const NATIVE_MINT = 'So11111111111111111111111111111111111111112';

const P = 2n ** 255n - 19n;
const mod = a => ((a % P) + P) % P;
function powmod(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; }
const D = mod(-121665n * powmod(121666n, P - 2n));
/** True when the 32 bytes decode to a point on the ed25519 curve (so they cannot be a program-derived address). */
export function isOnCurve(bytes) {
  const b = Buffer.from(bytes);
  b[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i]);
  if (y >= P) return false;
  const y2 = mod(y * y), u = mod(y2 - 1n), v = mod(D * y2 + 1n);
  if (u === 0n) return true;
  return powmod(mod(u * powmod(v, P - 2n)), (P - 1n) / 2n) === 1n;
}
export function findProgramAddress(seeds, programId) {
  const program = base58Decode(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash('sha256').update(Buffer.concat([...seeds.map(s => Buffer.from(s)), Buffer.from([bump]), program, Buffer.from('ProgramDerivedAddress')])).digest();
    if (!isOnCurve(hash)) return { address: base58Encode(hash), bump };
  }
  throw new Error('No viable program address.');
}
export const associatedTokenAddress = (owner, mint) =>
  findProgramAddress([base58Decode(owner), base58Decode(TOKEN_PROGRAM), base58Decode(mint)], ATA_PROGRAM).address;

export const compactU16 = n => {
  const out = [];
  let v = n;
  for (;;) {
    const byte = v & 0x7f;
    v >>= 7;
    if (v === 0) { out.push(byte); return out; }
    out.push(byte | 0x80);
  }
};
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });

/** Compile a legacy (v0-less) message: fee payer first, then signers/writables in the canonical order. */
export function compileMessage({ feePayer, blockhash, instructions }) {
  const keys = new Map();
  const add = (pubkey, isSigner, isWritable) => {
    const k = keys.get(pubkey);
    if (k) { k.isSigner ||= isSigner; k.isWritable ||= isWritable; } else keys.set(pubkey, { pubkey, isSigner, isWritable });
  };
  add(feePayer, true, true);
  for (const ix of instructions) for (const a of ix.accounts) add(a.pubkey, a.isSigner, a.isWritable);
  for (const ix of instructions) add(ix.programId, false, false);
  const all = [...keys.values()];
  const rank = k => (k.isSigner ? (k.isWritable ? 0 : 1) : (k.isWritable ? 2 : 3));
  const ordered = [all[0], ...all.slice(1).sort((a, b) => rank(a) - rank(b))];
  const index = new Map(ordered.map((k, i) => [k.pubkey, i]));
  const header = [
    ordered.filter(k => k.isSigner).length,
    ordered.filter(k => k.isSigner && !k.isWritable).length,
    ordered.filter(k => !k.isSigner && !k.isWritable).length
  ];
  const hash = base58Decode(blockhash);
  if (hash.length !== 32) throw new Error('Invalid blockhash.');
  const parts = [Buffer.from(header), Buffer.from(compactU16(ordered.length)), ...ordered.map(k => base58Decode(k.pubkey)), hash, Buffer.from(compactU16(instructions.length))];
  for (const ix of instructions) {
    parts.push(Buffer.from([index.get(ix.programId)]), Buffer.from(compactU16(ix.accounts.length)), Buffer.from(ix.accounts.map(a => index.get(a.pubkey))),
      Buffer.from(compactU16(ix.data.length)), Buffer.from(ix.data));
  }
  return Buffer.concat(parts);
}
export const unsignedTransaction = (message, signers = 1) => Buffer.concat([Buffer.from(compactU16(signers)), Buffer.alloc(64 * signers), message]);

// --- instructions --------------------------------------------------------------------------------------------
export const systemTransfer = (from, to, lamports) => ({ programId: SYSTEM_PROGRAM, accounts: [meta(from, true, true), meta(to, false, true)], data: Buffer.concat([u32(2), u64(lamports)]) });
export const systemCreateAccount = (from, account, lamports, space, owner) => ({
  programId: SYSTEM_PROGRAM, accounts: [meta(from, true, true), meta(account, true, true)],
  data: Buffer.concat([u32(0), u64(lamports), u64(space), base58Decode(owner)])
});
export const createAtaIdempotent = (payer, owner, mint) => ({
  programId: ATA_PROGRAM,
  accounts: [meta(payer, true, true), meta(associatedTokenAddress(owner, mint), false, true), meta(owner, false, false), meta(mint, false, false), meta(SYSTEM_PROGRAM, false, false), meta(TOKEN_PROGRAM, false, false)],
  data: Buffer.from([1])
});
export const tokenInitializeMint2 = (mint, decimals, authority, freezeAuthority = null) => ({
  programId: TOKEN_PROGRAM, accounts: [meta(mint, false, true)],
  data: Buffer.concat([Buffer.from([20, decimals]), base58Decode(authority), freezeAuthority ? Buffer.concat([Buffer.from([1]), base58Decode(freezeAuthority)]) : Buffer.from([0])])
});
export const tokenInitializeAccount3 = (account, mint, owner) => ({
  programId: TOKEN_PROGRAM, accounts: [meta(account, false, true), meta(mint, false, false)], data: Buffer.concat([Buffer.from([18]), base58Decode(owner)])
});
export const tokenMintTo = (mint, destination, authority, amount) => ({
  programId: TOKEN_PROGRAM, accounts: [meta(mint, false, true), meta(destination, false, true), meta(authority, true, false)], data: Buffer.concat([Buffer.from([7]), u64(amount)])
});
export const tokenTransfer = (source, destination, owner, amount) => ({
  programId: TOKEN_PROGRAM, accounts: [meta(source, false, true), meta(destination, false, true), meta(owner, true, false)], data: Buffer.concat([Buffer.from([3]), u64(amount)])
});
export const tokenSyncNative = account => ({ programId: TOKEN_PROGRAM, accounts: [meta(account, false, true)], data: Buffer.from([17]) });
export const tokenCloseAccount = (account, destination, owner) => ({
  programId: TOKEN_PROGRAM, accounts: [meta(account, false, true), meta(destination, false, true), meta(owner, true, false)], data: Buffer.from([9])
});
export const memoInstruction = (signer, text) => ({ programId: MEMO_PROGRAM, accounts: [meta(signer, true, false)], data: Buffer.from(text, 'utf8') });

/** SPL Token-Swap "Swap" instruction (tag 1): amount_in, minimum_amount_out. */
export const tokenSwapSwap = ({ swap, authority, userAuthority, source, swapSource, swapDestination, destination, poolMint, feeAccount, amountIn, minimumAmountOut }) => ({
  programId: TOKEN_SWAP_PROGRAM,
  accounts: [meta(swap, false, false), meta(authority, false, false), meta(userAuthority, true, false), meta(source, false, true), meta(swapSource, false, true),
    meta(swapDestination, false, true), meta(destination, false, true), meta(poolMint, false, true), meta(feeAccount, false, true), meta(TOKEN_PROGRAM, false, false)],
  data: Buffer.concat([Buffer.from([1]), u64(amountIn), u64(minimumAmountOut)])
});
/** SPL Token-Swap "Initialize" (tag 0, then the PDA bump nonce on the deployed v2 program) for a ConstantProduct curve. fees: [tradeNum, tradeDen, ownerTradeNum, ownerTradeDen, ownerWithdrawNum, ownerWithdrawDen, hostNum, hostDen]. */
export const tokenSwapInitialize = ({ swap, authority, bump, tokenA, tokenB, poolMint, feeAccount, destination, fees }) => ({
  programId: TOKEN_SWAP_PROGRAM,
  accounts: [meta(swap, true, true), meta(authority, false, false), meta(tokenA, false, false), meta(tokenB, false, false), meta(poolMint, false, true), meta(feeAccount, false, false), meta(destination, false, true), meta(TOKEN_PROGRAM, false, false)],
  data: Buffer.concat([Buffer.from(bump === undefined ? [0] : [0, bump]), ...fees.map(u64), Buffer.from([0]), Buffer.alloc(32)])
});

// --- local keys (scripts and tests only; the hosted service never holds a private key) -------------------------
export function generateKeypair() {
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = privateKey.export({ format: 'jwk' });
  const secret = Buffer.from(jwk.d, 'base64url'), pub = Buffer.from(jwk.x, 'base64url');
  return { publicKey: base58Encode(pub), secretKey: Buffer.concat([secret, pub]) };
}
export function keypairFromSecret(bytes) {
  const pub = Buffer.from(bytes).subarray(32, 64);
  return { publicKey: base58Encode(pub), secretKey: Buffer.from(bytes) };
}
export function signMessage(keypair, message) {
  const key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: keypair.secretKey.subarray(0, 32).toString('base64url'), x: keypair.secretKey.subarray(32, 64).toString('base64url') }, format: 'jwk' });
  return edSign(null, message, key);
}
/** Sign with every keypair whose public key is a required signer, in message order. */
export function signTransaction(message, keypairs) {
  const nSigners = message[0];
  // message layout: 3 header bytes, compact-u16 account count (always < 128 here), then the account keys.
  const signers = Array.from({ length: nSigners }, (_, i) => base58Encode(message.subarray(4 + i * 32, 4 + i * 32 + 32)));
  const sigs = signers.map(pk => {
    const kp = keypairs.find(k => k.publicKey === pk);
    if (!kp) throw new Error('Missing signer ' + pk);
    return signMessage(kp, message);
  });
  return Buffer.concat([Buffer.from(compactU16(nSigners)), ...sigs, message]);
}
