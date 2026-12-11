import { createMintReader } from './src/solana-rpc.mjs';

// Public mainnet Circle USDC mint, documented by the Solana Foundation.
// One finalized account read; no key, transaction or CoinGecko request.
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const result = await createMintReader({ endpoint: process.env.SOLANA_RPC_URL })(usdc);
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.error ? 1 : 0;
