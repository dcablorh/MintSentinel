const byId = id => document.getElementById(id);
const labels = {
  mintAuthority:'Mint authority',freezeAuthority:'Freeze authority',decimals:'Decimals',
  liquidityUsd:'Largest observed pool reserve',top10Pct:'Top ten holders',poolHours:'Largest observed pool age',priceUsd:'Indicative token price'
};
const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat(undefined, { style:'currency', currency:'USD', maximumFractionDigits: 2 });
const tool = byId('tool'), form = byId('gate'), status = byId('status'), submit = byId('submit');
let revision = 0;
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function say(value, state = '') { status.dataset.state = state; status.textContent = value; }
function syncSwap() {
  const swap = tool.value === 'gate_swap';
  byId('swap').hidden = !swap;
  byId('mintOut').required = swap;
  byId('amount').required = swap;
  byId('outAmount').required = swap;
  document.querySelector('label[for="mint"]').textContent = swap ? 'Input mint' : 'Solana mint address';
}
tool.addEventListener('change', syncSwap);
function discardPrevious() {
  revision += 1;
  byId('receipt').hidden = true;
  say('Run a check for the current inputs.');
}
form.addEventListener('input', discardPrevious);
function format(key, value) {
  if (value === null || value === undefined) return 'Unavailable';
  if (typeof value === 'boolean') return value ? 'Active' : 'Not active';
  if (key === 'liquidityUsd') return money.format(value);
  if (key === 'priceUsd') return '$' + value.toPrecision(6);
  return nf.format(value) + (key === 'poolHours' ? ' hours' : key === 'top10Pct' ? '%' : '');
}
function show(r) {
  const summaries = { allow:'ALLOW · Within the selected policy', warn:'WARN · Review flagged conditions', block:'BLOCK · Do not proceed' };
  say(summaries[r.decision], r.decision);
  byId('notice').textContent = r.notice;
  byId('reasons').replaceChildren(...r.reasons.map(x => el('li', x.message)));
  const quote = byId('quote');
  quote.hidden = !r.quoteAssessment;
  if (r.quoteAssessment) quote.textContent = nf.format(r.quoteAssessment.differencePct) + '% from reference. ' + r.quoteAssessment.quoteSource;
  const groups = [];
  for (const s of r.snapshots) {
    const group = el('section', undefined, 'dataset');
    group.append(el('h3', s.name ?? 'Research'), el('p', s.mint, 'address'));
    if (s.error) group.append(el('p', s.error));
    const list = el('dl');
    for (const [key, field] of Object.entries(s.metrics)) {
      const row = el('div', undefined, 'metric');
      const val = el('dd', format(key, field.value));
      const info = el('details');
      info.append(el('summary', 'Source and timestamp'), el('p', field.citation.provider + ' · ' + field.citation.endpoint),
        el('p', 'Retrieved: ' + field.citation.retrievedAt), ...(field.citation.dataAsOf
          ? [el('p', (key === 'priceUsd' ? 'Latest observed trade: ' : 'Data as of: ') + field.citation.dataAsOf)] : []));
      if (field.citation.slot !== undefined) {
        info.append(el('p', 'Context slot: ' + field.citation.slot + ' · ' + field.citation.method + ' / ' + field.citation.commitment));
      }
      if (field.corroboration) {
        const crossCheck = field.corroboration;
        info.append(el('p', 'Cross-check: ' + crossCheck.state + ' · ' + format(key, crossCheck.value)),
          el('p', crossCheck.citation.provider + ' · ' + crossCheck.citation.endpoint),
          el('p', 'Retrieved: ' + crossCheck.citation.retrievedAt));
      }
      val.append(info);
      row.append(el('dt', labels[key] ?? key), val);
      list.append(row);
    }
    group.append(list);
    groups.push(group);
  }
  byId('evidence').replaceChildren(...groups);
  const href = '/v1/receipts/' + r.id;
  byId('json').href = href;
  byId('md').href = href + '?format=md';
  byId('receipt').hidden = false;
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const current = ++revision;
  const action = tool.value;
  const mint = byId('mint').value.trim();
  const policy = byId('policy').value;
  const data = action === 'gate_swap'
    ? { mintIn: mint, mintOut: byId('mintOut').value.trim(), amount: byId('amount').value.trim(), quote: { outAmount: byId('outAmount').value.trim() }, policy }
    : { mint, policy };
  submit.disabled = true;
  byId('receipt').hidden = true;
  say('Checking policy and evidence…');
  try {
    const response = await fetch('/v1/' + action, { method:'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify(data) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error);
    if (current === revision) show(payload);
  } catch (err) {
    if (current === revision) say(err.message || 'Could not check evidence. Do not proceed.', 'error');
  } finally {
    submit.disabled = false;
  }
});
try {
  const response = await fetch('/v1/config');
  if (!response.ok) throw new Error();
  const result = await response.json();
  byId('environment').textContent = result.mode === 'fixture' ? 'Synthetic demo' : 'Live · read-only';
  if (result.fixture) {
    byId('fixtures').hidden = false;
    for (const id of ['risky','liquid','quote-example']) {
      byId(id).addEventListener('click', () => {
        const swap = id === 'quote-example';
        tool.value = swap ? 'gate_swap' : 'check_token';
        byId('mint').value = swap ? result.fixture.reference : result.fixture[id];
        if (swap) {
          byId('mintOut').value = result.fixture.liquid;
          byId('amount').value = '100000000';
          byId('outAmount').value = '9970000';
        }
        syncSwap();
        discardPrevious();
        byId('mint').focus();
      });
    }
  }
} catch {
  byId('environment').textContent = 'Environment unavailable';
}
