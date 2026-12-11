import { isMint, source } from './model.mjs';

export const SOLANA_MAINNET_RPC = 'https://api.mainnet.solana.com';
const allowed = new Set([SOLANA_MAINNET_RPC, 'https://api.mainnet-beta.solana.com']);
const programs = new Map([
  ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'spl-token'],
  ['TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'spl-token-2022']
]);
const requestId = 'mint-sentinel-read';

function enabled(value) {
  if (value === null) return false;
  return isMint(value) ? true : null;
}

/** A single finalized mainnet account read. Never signs, simulates, or submits. */
export function createMintReader({ endpoint = SOLANA_MAINNET_RPC, fetcher = fetch, now = Date.now } = {}) {
  if (typeof endpoint !== 'string' || !allowed.has(endpoint.replace(/\/$/, ''))) {
    throw new Error('SOLANA_RPC_URL must be an allowlisted official Solana mainnet RPC URL.');
  }
  const rpc = endpoint.replace(/\/$/, '');
  return async function readMint(mint) {
    const cite = (extra = {}) => ({
      ...source('Solana RPC', rpc, new Date(now()).toISOString()),
      method: 'getAccountInfo', commitment: 'finalized', account: mint, ...extra
    });
    if (!isMint(mint)) return { error: 'invalid_mint', citation: cite() };
    try {
      const response = await fetcher(rpc, {
        method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: requestId, method: 'getAccountInfo',
          params: [mint, { encoding: 'jsonParsed', commitment: 'finalized' }]
        }),
        signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) return { error: 'http_' + response.status, citation: cite() };
      const reply = await response.json();
      if (reply?.jsonrpc !== '2.0' || reply.id !== requestId || reply.error) {
        return { error: 'rpc_failure', citation: cite() };
      }
      const slot = reply.result?.context?.slot;
      if (!Number.isSafeInteger(slot) || slot < 1) return { error: 'invalid_context_slot', citation: cite() };
      const value = reply.result.value;
      const evidence = cite({ slot });
      if (value === null) return { error: 'mint_not_found', citation: evidence };
      const program = programs.get(value?.owner);
      const parsed = value?.data?.parsed;
      if (!program || value.executable !== false || value.data?.program !== program || parsed?.type !== 'mint' || parsed?.info?.isInitialized !== true) {
        return { error: 'not_a_supported_mint_account', citation: evidence };
      }
      const { decimals, mintAuthority, freezeAuthority } = parsed.info;
      const mintEnabled = enabled(mintAuthority);
      const freezeEnabled = enabled(freezeAuthority);
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255 || mintEnabled === null || freezeEnabled === null) {
        return { error: 'unverifiable_mint_fields', citation: evidence };
      }
      return {
        values: { mintAuthority: mintEnabled, freezeAuthority: freezeEnabled, decimals },
        citation: { ...evidence, program, owner: value.owner }
      };
    } catch {
      return { error: 'rpc_unavailable', citation: cite() };
    }
  };
}
