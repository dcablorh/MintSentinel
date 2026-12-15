import { check, configuration, markdown, post, mcp, mcpTool } from './adapter.js';
import { connectWallet, toBase64, fromBase64 } from './wallet.js';

const $ = id => document.getElementById(id);
const labels = {
  mintAuthority:'Mint authority',freezeAuthority:'Freeze authority',decimals:'Decimals',
  liquidityUsd:'Largest observed pool reserve',top10Pct:'Top ten holders',
  poolHours:'Largest observed pool age',priceUsd:'Indicative token price'
};
const states = {
  idle:['◇','Awaiting input'], busy:['◈','Checking evidence'], error:['×','Check not completed'],
  allow:['✓','ALLOW'], warn:['!','WARN'], block:['×','BLOCK']
};
const decisions = {
  allow:'The supplied evidence passes this policy. No execution is authorized.',
  warn:'Review the flagged evidence before making a decision.',
  block:'This proposal did not pass. Review the blocking evidence.'
};
const nf = new Intl.NumberFormat(undefined,{maximumFractionDigits:3});
const money = new Intl.NumberFormat(undefined,{style:'currency',currency:'USD',maximumFractionDigits:2});
const form = $('gate'), tool = $('tool'), submit = $('submit');
let activeCheck = null, receipt = null, config = null, agentRunning = false;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function state(name, message, retryable = false) {
  $('state-card').dataset.state = name;
  $('state-icon').textContent = states[name][0];
  $('state-label').textContent = states[name][1];
  const announcesDecision = ['allow','warn','block'].includes(name);
  $('status').textContent = announcesDecision ? states[name][1] + ' · ' + message : message;
  $('activity').hidden = name !== 'busy';
  $('retry').hidden = !retryable;
  $('jump-result').hidden = !announcesDecision && name !== 'error';
  if (name === 'busy') submit.setAttribute('aria-disabled','true');
  else submit.removeAttribute('aria-disabled');
  $('submit-text').textContent = name === 'busy' ? 'Checking…' : 'Run check';
}
function syncSwap() {
  const swap = tool.value === 'gate_swap';
  $('swap').hidden = !swap;
  for (const id of ['mintOut','amount']) $(id).required = swap;
  document.querySelector('label[for="mint"]').textContent = swap ? 'Input mint address' : 'Solana mint address';
}
function hideReceipt() {
  receipt = null;
  gate(null);
  $('exec-gate').open = false;
  $('receipt').hidden = true;
  $('receipt-attribution').hidden = true;
  $('export-status').textContent = '';
}
function discardPrevious(message = 'Inputs changed. Run a new policy check.') {
  activeCheck?.abort();
  activeCheck = null;
  hideReceipt();
  state('idle', message);
}
tool.addEventListener('change',syncSwap);
form.addEventListener('input',() => discardPrevious());
form.addEventListener('reset',event => {
  event.preventDefault();
  for (const input of form.querySelectorAll('input')) input.value = input.defaultValue;
  tool.value = 'check_token';
  $('policy').value = 'strict';
  syncSwap();
  discardPrevious('Enter a mint and run a check. Evidence and a receipt will appear here.');
});
function format(key,value) {
  if (value === null || value === undefined) return 'Unavailable';
  if (typeof value === 'boolean') return value ? 'Active' : 'Not active';
  if (key === 'liquidityUsd') return money.format(value);
  if (key === 'priceUsd') return '$' + value.toPrecision(6);
  return nf.format(value) + (key === 'poolHours' ? ' hours' : key === 'top10Pct' ? '%' : '');
}
function evidence(result) {
  const groups = [];
  for (const snapshot of result.snapshots) {
    const group = el('section',undefined,'dataset');
    group.append(el('h4',snapshot.name ?? 'Mint evidence'),el('p',snapshot.mint,'address'));
    if (snapshot.error) group.append(el('p',snapshot.error,'muted'));
    const list = el('dl');
    for (const [key,field] of Object.entries(snapshot.metrics)) {
      const row = el('div',undefined,'metric');
      const val = el('dd',format(key,field.value));
      const info = el('details');
      info.append(el('summary','Show source'),el('p',field.citation.provider + ' · ' + field.citation.endpoint),
        el('p','Retrieved: ' + field.citation.retrievedAt));
      if (field.citation.dataAsOf) {
        info.append(el('p',(key === 'priceUsd' ? 'Latest observed trade: ' : 'Data as of: ') + field.citation.dataAsOf));
      }
      if (field.citation.slot !== undefined) {
        info.append(el('p','Context slot: ' + field.citation.slot + ' · ' + field.citation.method + ' / ' + field.citation.commitment));
      }
      if (field.corroboration) {
        const c = field.corroboration;
        info.append(el('p','Cross-check: ' + c.state + ' · ' + format(key,c.value)),
          el('p',c.citation.provider + ' · ' + c.citation.endpoint),el('p','Retrieved: ' + c.citation.retrievedAt));
      }
      val.append(info);
      row.append(el('dt',labels[key] ?? key),val);
      list.append(row);
    }
    if (snapshot.metrics && Object.keys(snapshot.metrics).length) group.append(list);
    groups.push(group);
  }
  return groups;
}
const pct = x => (x >= 0 ? '+' : '') + nf.format(x) + '%';
function quoteLines(q, live) {
  const v = q.independentValuation, rc = q.routeCheck;
  const valuation = live ? 'CoinGecko' : 'synthetic';
  const lines = [el('p','Independent quote verification','caps'),
    el('p',(live ? 'CoinGecko' : 'Synthetic') + ' valuation: ' + (v ? v.expectedOutRaw + ' raw out expected for ' + money.format(q.inputUsd) + ' in' : money.format(q.inputUsd) + ' in') + '.'),
    el('p','Proposed by ' + q.proposedBy + ': ' + q.outputAmountRaw + ' raw (' + money.format(q.outputUsd) + ', ' + pct(q.signedDifferencePct ?? q.differencePct) + ' vs ' + valuation + '; policy max ' + q.policyMaxGapPct + '%).')];
  if (rc && rc.available) {
    lines.push(el('p',(live ? 'Live Jupiter route: ' : 'Simulated route: ') + rc.outAmountRaw + ' raw (' + pct(rc.routeVsCoinGeckoPct) + ' vs ' + valuation + (rc.priceImpactPct === null ? '' : ', impact ' + nf.format(rc.priceImpactPct) + '%') + (rc.routeLabels.length ? ', via ' + rc.routeLabels.join(' → ') : '') + ').'));
    if (q.proposedBy === 'caller') lines.push(el('p','Caller vs route: ' + pct(rc.proposedVsRoutePct) + '.'));
  } else if (rc) lines.push(el('p',live ? 'Jupiter route quote: unavailable (' + rc.reason + ').' : 'No live Jupiter route was requested for this synthetic example.'));
  lines.push(el('p',q.quoteSource,'muted'));
  return lines;
}
function gate(result) {
  const open = Boolean(result && result.decision === 'allow' && result.receiptToken);
  $('exec-gate').dataset.state = open ? 'unlocked' : 'locked';
  $('gate-badge').textContent = open ? 'Unlocked · allow' : 'Locked';
  $('wallet-sign').disabled = !open;
  $('swap-exec').disabled = !(open && result.tool === 'gate_swap');
  $('swap-status').textContent = '';
  $('wallet-status').textContent = '';
  $('gate-status').textContent = !result ? 'Only an ALLOW decision unlocks the Devnet proof. WARN and BLOCK keep it locked.'
    : open ? 'ALLOW receipt verified. ' + (result.tool === 'gate_swap' ? 'Connect a Solana wallet (set to Devnet, with a little Devnet SOL) to execute the gated swap, or just anchor the receipt in a memo.' : 'Connect a Solana wallet (set to Devnet) to sign a memo that anchors this receipt on Devnet. A swap needs a gate_swap receipt.')
    : 'Locked: this receipt is ' + result.decision.toUpperCase() + '. Only ALLOW unlocks the Devnet proof, and the server enforces the same rule.';
}
function show(result) {
  receipt = result;
  state(result.decision,decisions[result.decision]);
  $('notice').textContent = result.notice;
  $('reasons').replaceChildren(...result.reasons.map(reason => el('li',reason.message)));
  $('reason-block').hidden = !result.reasons.length;
  $('quote').hidden = !result.quoteAssessment;
  if (result.quoteAssessment) $('quote').replaceChildren(...quoteLines(result.quoteAssessment, result.mode === 'live'));
  $('permalink').href = result.permalink ? '.' + result.permalink + '?format=md' : '#';
  $('permalink').hidden = !result.permalink;
  gate(result);
  $('evidence').replaceChildren(...evidence(result));
  $('receipt-attribution').hidden = result.mode !== 'live';
  $('receipt').hidden = false;
}
async function run() {
  if (activeCheck) return;
  hideReceipt();
  const action = tool.value, mint = $('mint').value.trim(), policy = $('policy').value;
  const data = action === 'gate_swap' ? {
    mintIn:mint,mintOut:$('mintOut').value.trim(),amount:$('amount').value.trim(),
    ...($('outAmount').value.trim() ? { quote:{outAmount:$('outAmount').value.trim()} } : {}),policy
  } : { mint,policy };
  const controller = new AbortController();
  activeCheck = controller;
  state('busy','Checking the available sources. No transaction is being created.');
  try {
    const result = await check(action,data,controller.signal);
    if (activeCheck === controller) show(result);
  } catch (error) {
    if (activeCheck === controller) {
      state('error',error.message || 'Could not complete the policy check.',error.retryable ?? !(error instanceof TypeError));
    }
  } finally {
    if (activeCheck === controller) activeCheck = null;
  }
}
form.addEventListener('submit',event => {
  event.preventDefault();
  void run();
});
$('retry').addEventListener('click',() => {
  submit.focus();
  if (form.reportValidity()) void run();
});
$('swap-exec').addEventListener('click',async () => {
  const current = receipt;
  if (!current || current.decision !== 'allow' || current.tool !== 'gate_swap' || $('swap-exec').disabled) return;
  const status = msg => { if (receipt === current) $('swap-status').textContent = msg; };
  $('swap-exec').disabled = true;
  try {
    status('Looking for a Solana wallet…');
    const wallet = await connectWallet();
    if (!wallet) { status('No Solana wallet found in this browser. Install Phantom or Solflare, switch it to Devnet, then reload.'); return; }
    if (!wallet.signTransaction) { status(wallet.name + ' cannot sign transactions here. Use a wallet with transaction signing, or anchor the receipt with a memo.'); return; }
    status('Connected ' + wallet.name + ' · ' + wallet.address.slice(0,4) + '…' + wallet.address.slice(-4) + '. Building the gated swap…');
    const prepared = await post('./v1/devnet/swap/prepare',{ receiptToken: current.receiptToken, payer: wallet.address });
    const s = prepared.swap;
    status('Approve in ' + wallet.name + ': swap ' + nf.format(Number(s.amountInLamports) / 1e9) + ' Devnet SOL for about ' + nf.format(Number(s.expectedOut) / 10 ** s.outDecimals) + ' ' + s.pair.split(' ')[2] + '.');
    const signedTx = await wallet.signTransaction(fromBase64(prepared.transaction));
    status('Sending the signed swap to Devnet…');
    const sent = await post('./v1/devnet/swap/submit',{ receiptToken: current.receiptToken, payer: wallet.address, signedTransaction: toBase64(signedTx), minimumOut: s.minimumOut });
    if (receipt !== current) return;
    if (sent.broadcast && !sent.failed) {
      const link = el('a','View the swap on Solana Explorer (Devnet)');
      link.href = sent.explorer; link.target = '_blank'; link.rel = 'noopener';
      $('swap-status').replaceChildren('Swap ' + sent.confirmationStatus + ' on Devnet: ' + sent.signature.slice(0,10) + '… ', link);
    } else status('The swap was verified but Devnet did not complete it: ' + String(sent.error || 'transaction failed').replace(/\.?$/, '.') + ' Check the wallet has Devnet SOL (faucet.solana.com) and retry.');
  } catch (error) {
    status('Swap not completed: ' + (error && error.message ? error.message : 'wallet request was cancelled.'));
  } finally {
    if (receipt === current) $('swap-exec').disabled = false;
  }
});
$('wallet-sign').addEventListener('click',async () => {
  const current = receipt;
  if (!current || current.decision !== 'allow' || $('wallet-sign').disabled) return;
  const status = msg => { if (receipt === current) $('wallet-status').textContent = msg; };
  $('wallet-sign').disabled = true;
  try {
    status('Looking for a Solana wallet…');
    const wallet = await connectWallet();
    if (!wallet) { status('No Solana wallet found in this browser. Install Phantom or Solflare, switch it to Devnet, then reload.'); return; }
    status('Connected ' + wallet.name + ' · ' + wallet.address.slice(0,4) + '…' + wallet.address.slice(-4) + '. Preparing a Devnet memo transaction…');
    const prepared = await post('./v1/devnet/prepare',{ receiptToken: current.receiptToken, payer: wallet.address });
    if (wallet.signTransaction) {
      status('Approve the Devnet memo in ' + wallet.name + '. Memo: ' + prepared.memo);
      const signedTx = await wallet.signTransaction(fromBase64(prepared.transaction));
      const sent = await post('./v1/devnet/submit',{ receiptToken: current.receiptToken, payer: wallet.address, signedTransaction: toBase64(signedTx) });
      if (receipt !== current) return;
      if (sent.broadcast) {
        const link = el('a','View on Solana Explorer (Devnet)');
        link.href = sent.explorer; link.target = '_blank'; link.rel = 'noopener';
        $('wallet-status').replaceChildren('Signature verified and sent to Devnet: ' + sent.signature.slice(0,10) + '… ', link);
      } else {
        status('Signature verified server-side, but Devnet did not accept the broadcast: ' + sent.error.replace(/\.?$/, '.') + ' Fund this wallet with Devnet SOL (faucet.solana.com) and retry.');
      }
    } else if (wallet.signMessage) {
      status('Approve the receipt message in ' + wallet.name + '.');
      const signature = await wallet.signMessage(new TextEncoder().encode(prepared.memo));
      const verified = await post('./v1/devnet/verify_message',{ receiptToken: current.receiptToken, payer: wallet.address, signature: toBase64(signature) });
      status('Signed attestation verified for ' + verified.payer.slice(0,4) + '…' + verified.payer.slice(-4) + '. ' + verified.note);
    } else status(wallet.name + ' cannot sign transactions or messages here.');
  } catch (error) {
    status('Devnet proof not completed: ' + (error && error.message ? error.message : 'wallet request was cancelled.'));
  } finally {
    if (receipt === current) $('wallet-sign').disabled = false;
  }
});

function step(title, detail = 'Waiting…') {
  const li = el('li');
  const body = el('div');
  const h = el('h4',title), p = el('p',detail), badge = el('span','Queued','step-state');
  body.append(h,p);
  li.append(body,badge);
  li.dataset.state = 'queued';
  $('agent-steps').append(li);
  return {
    run(msg) { li.dataset.state = 'running'; badge.textContent = 'Running'; if (msg) p.textContent = msg; },
    done(msg, verdict) { li.dataset.state = 'done'; badge.textContent = verdict ? verdict.toUpperCase() : 'Done'; if (verdict) li.dataset.verdict = verdict; p.textContent = msg; },
    fail(msg) { li.dataset.state = 'failed'; badge.textContent = 'Failed'; p.textContent = msg; }
  };
}
const codes = r => r.reasons.length ? r.reasons.map(x => x.code + ' (' + x.severity + ')').join(', ') : 'no policy findings';
async function agentDemo() {
  if (agentRunning) return;
  agentRunning = true;
  $('agent-demo').setAttribute('aria-disabled','true');
  $('agent-demo-text').textContent = 'Agent running…';
  $('agent-steps').replaceChildren();
  document.getElementById('agent').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  if (!config) {
    agentRunning = false;
    $('agent-demo').removeAttribute('aria-disabled');
    $('agent-demo-text').textContent = 'Run agent walkthrough';
    step('Agent intent').fail('Service configuration is unavailable. Reload and try again.');
    return;
  }
  const live = config.mode === 'live';
  const allow = config.liveAllowlist ?? [];
  const input = allow.find(({ symbol }) => symbol === 'WSOL');
  const output = allow.find(({ mint }) => mint === $('agent-token').value);
  if (live && (!input || !output || input.mint === output.mint)) {
    step('Agent intent').fail('Select an output token for the live walkthrough.');
    agentRunning = false;
    $('agent-demo').removeAttribute('aria-disabled');
    $('agent-demo-text').textContent = 'Run agent walkthrough';
    return;
  }
  const plan = live
    ? { label: 'Swap 0.05 SOL for ' + output.symbol, mintIn: input.mint, mintOut: output.mint, amount: '50000000', policy: 'normal', outName: output.symbol }
    : { label: 'Swap 100 Reference tokens for the Liquid example (synthetic)', mintIn: config.fixture.reference, mintOut: config.fixture.liquid, amount: '100000000', quote: '9970000', policy: 'strict', outName: 'Liquid example' };
  const steps = [
    step('Agent intent'), step('Connect to hosted MCP'), step('check_token · output mint'),
    step('gate_swap · server re-values the quote'), step('Adversarial probe · tampered quote'),
    step(live ? 'CoinGecko-cited decision receipt' : 'Synthetic decision receipt'), step('Execution gate')
  ];
  let i = 0;
  try {
    steps[0].done('"' + plan.label + ' under the ' + plan.policy + ' policy." The agent must pass Gateprint before it may sign.');
    i = 1; steps[1].run('POST ' + location.origin + '/mcp · initialize, tools/list');
    const init = await mcp('initialize',{ protocolVersion:'2025-11-25', capabilities:{}, clientInfo:{ name:'browser-agent-demo', version:'1.0' } });
    const listed = await mcp('tools/list',{});
    steps[1].done(init.serverInfo.name + ' ' + init.serverInfo.version + ' · tools: ' + listed.tools.map(t => t.name).join(', '));
    i = 2; steps[2].run('tools/call check_token { mint: ' + plan.outName + ', policy: ' + plan.policy + ' }');
    const token = await mcpTool('check_token',{ mint: plan.mintOut, policy: plan.policy });
    steps[2].done(plan.outName + ': ' + codes(token) + '. ' + (live ? 'Evidence: CoinGecko and Solana RPC.' : 'Evidence: simulated fixture data only.'), token.decision);
    i = 3; steps[3].run(live ? 'tools/call gate_swap with no quote: the server fetches a Jupiter route and values it with CoinGecko prices.' : 'tools/call gate_swap with the agent quote ' + plan.quote + '.');
    const args = { mintIn: plan.mintIn, mintOut: plan.mintOut, amount: plan.amount, policy: plan.policy, ...(plan.quote ? { quote:{ outAmount: plan.quote } } : {}) };
    const swap = await mcpTool('gate_swap',args);
    const q = swap.quoteAssessment;
    steps[3].done(q ? (live ? 'CoinGecko expects ' : 'Synthetic comparison expects ') + q.independentValuation.expectedOutRaw + ' raw; proposed ' + q.outputAmountRaw + ' (' + pct(q.signedDifferencePct) + ')'
      + (q.routeCheck.available ? '; Jupiter route ' + pct(q.routeCheck.routeVsCoinGeckoPct) + (live ? ' vs CoinGecko' : ' vs synthetic valuation') : '; no route quote') + '. ' + codes(swap) + '.' : codes(swap) + '.', swap.decision);
    i = 4;
    if (q) {
      const tampered = (BigInt(q.outputAmountRaw) * 85n / 100n).toString();
      steps[4].run('A compromised agent submits quote.outAmount ' + tampered + ' (15% worse than the route).');
      const bad = await mcpTool('gate_swap',{ ...args, quote:{ outAmount: tampered } });
      steps[4].done('Gateprint re-checked it instead of trusting it: ' + codes(bad) + '.', bad.decision);
    } else steps[4].done('Skipped: no priced quote to tamper with.');
    i = 5; steps[5].run('Rendering the signed receipt…');
    activeCheck?.abort(); activeCheck = null;
    tool.value = 'gate_swap'; $('mint').value = plan.mintIn; $('mintOut').value = plan.mintOut;
    $('amount').value = plan.amount; $('outAmount').value = plan.quote || ''; $('policy').value = plan.policy;
    syncSwap();
    show(swap);
    steps[5].done('Receipt ' + swap.id.slice(0,8) + '… is an HMAC-signed token. ' + (live ? 'Figures cite the available providers. Data by CoinGecko API.' : 'The evidence is synthetic; no live market lookup ran.'));
    i = 6;
    steps[6].done((swap.decision === 'allow' ? 'UNLOCKED: an ALLOW receipt opens a real, capped swap on Solana Devnet in the receipt panel.' : 'LOCKED: ' + swap.decision.toUpperCase() + ' keeps signing disabled. The agent must not execute.')
      + (live && swap.decision !== 'allow' ? ' This verdict comes from live data right now (see the reasons above). For an ALLOW path, pick JUP; USDC shows WARN from its active authorities.' : ''), swap.decision === 'allow' ? 'allow' : 'block');
  } catch (error) {
    steps[i].fail(error && error.message ? error.message : 'Step failed. Do not proceed.');
    for (const s of steps.slice(i + 1)) s.fail('Not run: an earlier step failed (fail closed).');
  } finally {
    agentRunning = false;
    $('agent-demo').removeAttribute('aria-disabled');
    $('agent-demo-text').textContent = 'Run agent walkthrough again';
  }
}
$('agent-demo').addEventListener('click',() => void agentDemo());

function save(data,mime,filename) {
  const url = URL.createObjectURL(new Blob([data],{type:mime}));
  const a = el('a');
  a.href = url; a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url),45_000);
}
const json = value => JSON.stringify(value,null,2) + '\n';
$('copy').addEventListener('click',async () => {
  const current = receipt;
  if (!current) return;
  try {
    if (!navigator.clipboard) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(json(current));
    if (receipt === current) $('export-status').textContent = 'JSON receipt copied.';
  } catch {
    if (receipt === current) $('export-status').textContent = 'Clipboard access was unavailable. Download JSON instead.';
  }
});
$('json').addEventListener('click',() => {
  if (!receipt) return;
  save(json(receipt),'application/json','gateprint-receipt.json');
  $('export-status').textContent = 'JSON download started.';
});
$('md').addEventListener('click',async () => {
  const current = receipt;
  if (!current || $('md').getAttribute('aria-disabled') === 'true') return;
  $('md').setAttribute('aria-disabled','true');
  $('export-status').textContent = 'Preparing Markdown…';
  try {
    const body = await markdown(current);
    if (receipt === current) {
      save(body,'text/markdown','gateprint-receipt.md');
      $('export-status').textContent = 'Markdown download started.';
    }
  } catch {
    if (receipt === current) $('export-status').textContent = 'Could not prepare Markdown. Try again or use Download JSON.';
  } finally {
    $('md').removeAttribute('aria-disabled');
  }
});

$('mcp-url').textContent = location.origin + '/mcp';
$('mcp-example').textContent = "curl -s " + location.origin + "/mcp -H 'content-type: application/json' -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"check_token\",\"arguments\":{\"mint\":\"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263\",\"policy\":\"normal\"}}}'";
try {
  config = await configuration();
  $('environment-text').textContent = config.mode === 'fixture' ? 'Synthetic demo' : 'Live · read-only';
  $('foot-mode').textContent = config.mode === 'fixture'
    ? 'Synthetic examples · no live market lookup'
    : 'Data by CoinGecko API · live mode (server-side key only)';
  if (config.policySourceRevision) {
    const pin = $('source-revision');
    pin.textContent = 'Policy source ' + config.policySourceRevision;
    pin.hidden = false;
  }
  const liveTokens = config.liveAllowlist ?? [];
  if (config.mode === 'live' && liveTokens.length) {
    for (const { mint, symbol } of liveTokens) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'example';
      button.textContent = symbol;
      button.addEventListener('click', () => {
        $('mint').value = mint;
        discardPrevious('Mint loaded. Run a policy check when ready.');
        $('mint').focus();
      });
      $('live-mint-options').append(button);
      if (symbol !== 'WSOL') $('agent-token').add(new Option(symbol, mint));
    }
    $('live-mints').hidden = false;
    $('agent-token-field').hidden = !$('agent-token').options.length;
    const hintFor = () => {
      const t = liveTokens.find(({ mint }) => mint === $('agent-token').value);
      $('agent-token-hint').textContent = (t && t.hint ? t.hint + ' ' : '') + 'Verdicts depend on live CoinGecko and Solana data at the moment you run it, so they can differ from the demo video.';
    };
    $('agent-token').addEventListener('change', hintFor);
    hintFor();
  }
  const examples = config.fixture;
  if (examples) {
    $('fixtures').hidden = false;
    $('unavailable').hidden = !examples.unavailable;
    for (const id of ['risky','liquid','quote-example','unavailable']) {
      $(id).addEventListener('click',() => {
        const swap = id === 'quote-example' || id === 'unavailable';
        tool.value = swap ? 'gate_swap' : 'check_token';
        $('mint').value = swap ? examples.reference : examples[id];
        if (swap) {
          $('mintOut').value = id === 'unavailable' ? examples.unavailable : examples.liquid;
          $('amount').value = '100000000';
          $('outAmount').value = '9970000';
        }
        syncSwap();
        discardPrevious('Example loaded. Run a policy check when ready.');
        $('mint').focus();
      });
    }
  }
} catch {
  $('environment-text').textContent = 'Mode unavailable';
}
