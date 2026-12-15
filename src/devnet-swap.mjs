import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { isMint } from './model.mjs';
import { memoFor, GateLockedError, SOLANA_DEVNET_RPC } from './devnet.mjs';
import {
  NATIVE_MINT, associatedTokenAddress, base58Decode, base58Encode, compileMessage, createAtaIdempotent, memoInstruction,
  systemTransfer, tokenCloseAccount, tokenSwapSwap, tokenSyncNative, unsignedTransaction
} from './solana-tx.mjs';

// Post-allow Devnet EXECUTION: a real token swap, not just a receipt memo.
// Jupiter has no Devnet deployment, so the venue is a Gateprint-seeded constant-product pool on the SPL Token-Swap program
// (deployed on Devnet) that pairs wrapped SOL with a Devnet mirror of the mainnet token the receipt judged.
// The gate: a fresh, correctly signed ALLOW receipt for a SOL -> <mirrored token> swap unlocks exactly one transaction shape,
// built and re-verified by the server: wrap SOL, swap, unwrap, and a memo that ties the swap to the receipt.
export const MAX_DEVNET_INPUT_LAMPORTS = 10_000_000n; // 0.01 SOL of Devnet SOL, whatever the mainnet proposal was
export const RECEIPT_MAX_AGE_MS = 10 * 60_000; // a stale ALLOW does not unlock execution: markets move
export const SLIPPAGE_BPS = 200n;

const ceilDiv = (a, b) => (a + b - 1n) / b;
export function quoteConstantProduct({ reserveIn, reserveOut, amountIn, feeNum, feeDen }) {
  const fee = amountIn === 0n ? 0n : ceilDiv(amountIn * feeNum, feeDen);
  const net = amountIn - fee;
  const out = (reserveOut * net) / (reserveIn + net);
  return { fee, net, out };
}

export function createDevnetSwap({ fetcher = fetch, rpc = SOLANA_DEVNET_RPC, allowed, pools = [], now = Date.now, claim = null }) {
  async function call(method, params) {
    const response = await fetcher(rpc, {
      method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'gateprint-devnet-swap', method, params }), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw Object.assign(new Error('Devnet RPC HTTP ' + response.status), { rpc: true });
    const reply = await response.json();
    if (reply.error) throw Object.assign(new Error(String(reply.error.message ?? 'Devnet RPC error').slice(0, 300)), { rpc: true });
    return reply.result;
  }
  const amountOf = async address => BigInt((await call('getTokenAccountBalance', [address, { commitment: 'confirmed' }])).value.amount);

  /** Which pool, how much, and what the Devnet venue would pay, for a receipt. Throws GateLockedError unless the gate is open. */
  async function plan(receiptToken) {
    const receipt = allowed(receiptToken);
    if (receipt.tool !== 'gate_swap') throw new GateLockedError('Execution gate locked: only a gate_swap ALLOW receipt unlocks a swap (this one is ' + String(receipt.tool) + ').');
    const age = now() - Date.parse(receipt.checkedAt);
    if (!Number.isFinite(age) || age < -60_000 || age > RECEIPT_MAX_AGE_MS) {
      throw new GateLockedError('Execution gate locked: this ALLOW receipt is older than ' + RECEIPT_MAX_AGE_MS / 60_000 + ' minutes. Run a fresh check.');
    }
    const req = receipt.request ?? {};
    if (req.mintIn !== NATIVE_MINT) throw new GateLockedError('Devnet venue only executes SOL -> token swaps.');
    const pool = pools.find(p => p.mainnetMint === req.mintOut);
    if (!pool) throw new GateLockedError('No Devnet venue for this pair yet. Mirrored tokens: ' + pools.map(p => p.symbol).join(', ') + '.');
    if (!/^[0-9]{1,18}$/.test(String(req.amount))) throw new GateLockedError('Receipt has no usable input amount.');
    const requested = BigInt(req.amount);
    const [reserveIn, reserveOut] = await Promise.all([amountOf(pool.vaultSol), amountOf(pool.vaultToken)]);
    let amountIn = requested < MAX_DEVNET_INPUT_LAMPORTS ? requested : MAX_DEVNET_INPUT_LAMPORTS;
    if (amountIn > reserveIn / 50n) amountIn = reserveIn / 50n;
    if (amountIn <= 0n) throw new Error('Devnet pool has no liquidity.');
    const { out } = quoteConstantProduct({ reserveIn, reserveOut, amountIn, feeNum: BigInt(pool.feeNum), feeDen: BigInt(pool.feeDen) });
    const minOut = out - (out * SLIPPAGE_BPS) / 10_000n;
    return { receipt, pool, amountIn, expectedOut: out, minOut, reserveIn, reserveOut, requested };
  }

  function instructionsFor({ receipt, receiptToken, pool, payer, amountIn, minOut }) {
    const wsol = associatedTokenAddress(payer, NATIVE_MINT);
    const out = associatedTokenAddress(payer, pool.devnetMint);
    return [
      createAtaIdempotent(payer, payer, NATIVE_MINT),
      createAtaIdempotent(payer, payer, pool.devnetMint),
      systemTransfer(payer, wsol, amountIn),
      tokenSyncNative(wsol),
      tokenSwapSwap({
        swap: pool.swap, authority: pool.authority, userAuthority: payer, source: wsol, swapSource: pool.vaultSol, swapDestination: pool.vaultToken,
        destination: out, poolMint: pool.poolMint, feeAccount: pool.feeAccount, amountIn, minimumAmountOut: minOut
      }),
      tokenCloseAccount(wsol, payer, payer),
      memoInstruction(payer, memoFor(receipt, receiptToken))
    ];
  }

  async function prepare({ receiptToken, payer }) {
    if (!isMint(payer)) throw new Error('Connect a wallet with a valid Solana public key.');
    const p = await plan(receiptToken);
    const { value: { blockhash, lastValidBlockHeight } } = await call('getLatestBlockhash', [{ commitment: 'confirmed' }]);
    const message = compileMessage({ feePayer: payer, blockhash, instructions: instructionsFor({ ...p, receiptToken, payer }) });
    const balance = await call('getBalance', [payer, { commitment: 'confirmed' }]).then(r => r.value).catch(() => null);
    return {
      cluster: 'devnet', kind: 'gated-swap', payer, blockhash, lastValidBlockHeight, payerBalanceLamports: balance,
      swap: {
        venue: 'Gateprint Devnet pool (SPL Token-Swap, constant product)', pool: p.pool.swap, pair: 'SOL -> ' + p.pool.symbol + ' (Devnet mirror of ' + p.pool.mainnetSymbol + ')',
        amountInLamports: p.amountIn.toString(), expectedOut: p.expectedOut.toString(), minimumOut: p.minOut.toString(), outDecimals: p.pool.decimals,
        proposedOnMainnetLamports: p.requested.toString(), cappedForDevnet: p.amountIn < p.requested
      },
      memo: memoFor(p.receipt, receiptToken),
      transaction: unsignedTransaction(message).toString('base64'),
      note: 'Unsigned Devnet transaction: wrap ' + (Number(p.amountIn) / 1e9) + ' Devnet SOL, swap it in the Gateprint pool, unwrap, and anchor the receipt in a memo. Mainnet is never touched.'
    };
  }

  async function submit({ receiptToken, payer, signedTransaction, minimumOut }) {
    if (!isMint(payer)) throw new Error('Connect a wallet with a valid Solana public key.');
    if (typeof signedTransaction !== 'string' || signedTransaction.length > 4000) throw new Error('Signed transaction missing.');
    const p = await plan(receiptToken);
    const bytes = Buffer.from(signedTransaction, 'base64');
    if (bytes.length < 1 + 64 + 4 || bytes[0] !== 1) throw new Error('Expected exactly one signature.');
    const signature = bytes.subarray(1, 65), message = bytes.subarray(65);
    const nKeys = message[3];
    if (nKeys > 127) throw new Error('Unexpected message layout.');
    const blockhash = base58Encode(message.subarray(4 + nKeys * 32, 4 + nKeys * 32 + 32));
    // The server rebuilds the only transaction the gate allows and requires byte equality: nothing extra can ride along.
    let minOut = p.minOut;
    if (typeof minimumOut === 'string' && /^[0-9]{1,18}$/.test(minimumOut)) {
      const asked = BigInt(minimumOut);
      if (asked > 0n && asked <= p.expectedOut) minOut = asked;
    }
    const expected = compileMessage({ feePayer: payer, blockhash, instructions: instructionsFor({ ...p, receiptToken, payer, minOut }) });
    if (!expected.equals(message)) throw new Error('Transaction does not match the swap this receipt unlocks.');
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: base58Decode(payer).toString('base64url') }, format: 'jwk' });
    if (!verifySignature(null, message, key, signature)) throw new Error('Wallet signature does not verify.');
    if (claim && !(await claim(p.receipt.id, payer))) throw new GateLockedError('This receipt has already been used for a Devnet swap. Run a fresh check.');
    const sig = base58Encode(signature);
    try {
      const sent = await call('sendTransaction', [bytes.toString('base64'), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
      let status = null;
      for (let i = 0; i < 8 && !status; i++) {
        await new Promise(r => setTimeout(r, 1000));
        const { value } = await call('getSignatureStatuses', [[sent]]);
        if (value[0]) status = value[0];
      }
      return {
        cluster: 'devnet', kind: 'gated-swap', broadcast: true, signature: sent, confirmationStatus: status?.confirmationStatus ?? 'processed', failed: Boolean(status?.err),
        explorer: 'https://explorer.solana.com/tx/' + sent + '?cluster=devnet', amountInLamports: p.amountIn.toString(), pool: p.pool.swap, symbol: p.pool.symbol, memo: memoFor(p.receipt, receiptToken)
      };
    } catch (err) {
      return { cluster: 'devnet', kind: 'gated-swap', broadcast: false, signature: sig, error: String(err?.message ?? 'Devnet broadcast failed.').slice(0, 300) };
    }
  }

  async function venues() {
    return Promise.all(pools.map(async p => {
      const [sol, token] = await Promise.all([amountOf(p.vaultSol).catch(() => null), amountOf(p.vaultToken).catch(() => null)]);
      return { symbol: p.symbol, mirrorOf: p.mainnetSymbol, devnetMint: p.devnetMint, pool: p.swap, reserveSolLamports: sol?.toString() ?? null, reserveToken: token?.toString() ?? null, decimals: p.decimals };
    }));
  }
  return { prepare, submit, venues, plan };
}
