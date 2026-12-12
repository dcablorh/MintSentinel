// Minimal Wallet Standard discovery (Phantom, Solflare, Backpack...) with a legacy injected-provider fallback.
// No keys or secrets ever touch this page; the wallet signs a Devnet memo built by the server.
const wallets = new Set();
function register(...list) {
  for (const w of list) {
    if (w && w.features && w.features['standard:connect'] && Array.isArray(w.chains) && w.chains.some(c => String(c).startsWith('solana:'))) wallets.add(w);
  }
  return () => { for (const w of list) wallets.delete(w); };
}
window.addEventListener('wallet-standard:register-wallet', event => {
  try { event.detail({ register }); } catch { /* ignore broken wallets */ }
});
try { window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register } })); } catch { /* ignore */ }

export const toBase64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
export const fromBase64 = text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0));

/** Returns { name, address, signTransaction?(bytes), signMessage?(bytes) } or null when no Solana wallet is present. */
export async function connectWallet() {
  const standard = [...wallets][0];
  if (standard) {
    const result = await standard.features['standard:connect'].connect();
    const account = (result && result.accounts && result.accounts[0]) || standard.accounts[0];
    if (!account) throw new Error('The wallet did not share an account.');
    const tx = standard.features['solana:signTransaction'];
    const msg = standard.features['solana:signMessage'];
    return {
      name: standard.name, address: account.address,
      signTransaction: tx ? async bytes => (await tx.signTransaction({ account, transaction: bytes, chain: 'solana:devnet' }))[0].signedTransaction : null,
      signMessage: msg ? async bytes => (await msg.signMessage({ account, message: bytes }))[0].signature : null
    };
  }
  const legacy = (window.phantom && window.phantom.solana) || window.solflare || window.solana;
  if (legacy && typeof legacy.connect === 'function') {
    await legacy.connect();
    const address = legacy.publicKey && legacy.publicKey.toString();
    if (!address) throw new Error('The wallet did not share an account.');
    return {
      name: legacy.isPhantom ? 'Phantom' : legacy.isSolflare ? 'Solflare' : 'Injected wallet', address, signTransaction: null,
      signMessage: typeof legacy.signMessage === 'function' ? async bytes => { const out = await legacy.signMessage(bytes, 'utf8'); return out.signature || out; } : null
    };
  }
  return null;
}
