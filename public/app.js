import { check, configuration, markdown } from './adapter.js';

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
let activeCheck = null, receipt = null;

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
  for (const id of ['mintOut','amount','outAmount']) $(id).required = swap;
  document.querySelector('label[for="mint"]').textContent = swap ? 'Input mint address' : 'Solana mint address';
}
function hideReceipt() {
  receipt = null;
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
  discardPrevious('No check run yet. Load an example or enter a mint to start.');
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
function show(result) {
  receipt = result;
  state(result.decision,decisions[result.decision]);
  $('notice').textContent = result.notice;
  $('reasons').replaceChildren(...result.reasons.map(reason => el('li',reason.message)));
  $('reason-block').hidden = !result.reasons.length;
  $('quote').hidden = !result.quoteAssessment;
  if (result.quoteAssessment) {
    $('quote').textContent = nf.format(result.quoteAssessment.differencePct) + '% from reference. ' + result.quoteAssessment.quoteSource;
  }
  $('evidence').replaceChildren(...evidence(result));
  $('receipt-attribution').hidden = false;
  $('receipt').hidden = false;
}
async function run() {
  if (activeCheck) return;
  hideReceipt();
  const action = tool.value, mint = $('mint').value.trim(), policy = $('policy').value;
  const data = action === 'gate_swap' ? {
    mintIn:mint,mintOut:$('mintOut').value.trim(),amount:$('amount').value.trim(),
    quote:{outAmount:$('outAmount').value.trim()},policy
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
  save(json(receipt),'application/json','mint-sentinel-receipt.json');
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
      save(body,'text/markdown','mint-sentinel-receipt.md');
      $('export-status').textContent = 'Markdown download started.';
    }
  } catch {
    if (receipt === current) $('export-status').textContent = 'Could not prepare Markdown. Try again or use Download JSON.';
  } finally {
    $('md').removeAttribute('aria-disabled');
  }
});

try {
  const config = await configuration();
  $('environment-text').textContent = config.mode === 'fixture' ? 'Synthetic demo' : 'Live · read-only';
  $('foot-mode').textContent = config.mode === 'fixture'
    ? 'Data by CoinGecko API · this session uses synthetic fixtures (no live query)'
    : 'Data by CoinGecko API · live mode (server-side key only)';
  if (config.policySourceRevision) {
    const pin = $('source-revision');
    pin.textContent = 'Policy source ' + config.policySourceRevision;
    pin.hidden = false;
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
