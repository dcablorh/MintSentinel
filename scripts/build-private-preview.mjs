import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';

const raw = process.argv[2];
if (!raw) throw new Error('Provide a target directory for the private offline preview.');
const target = resolve(raw);
const read = path => readFile(new URL('../'+path,import.meta.url),'utf8');
const baseline = '3d67162';
function slice(text,startMarker,endMarker) {
  const start=text.indexOf(startMarker),end=text.indexOf(endMarker,start+1);
  if (start<0 || end<=start) throw new Error('Preview module boundary changed. Review the source before building.');
  return text.slice(start,end).trim();
}
const [html,style,app,policy,research,service]=await Promise.all(
  ['public/index.html','public/styles.css','public/app.js','src/model.mjs','src/research.mjs','src/service.mjs'].map(read)
);
if (createHash('sha256').update(policy).digest('hex') !== '61876bb096fbede38e02e8e5f0854a8809332d0cd05f69fa83b4fac4f614f6db') {
  throw new Error('Policy has changed. Verify and refresh the private preview source pin.');
}
const fixtures=slice(research,'export const FIXTURE','const asNumber');
const receipt=slice(service,'export function renderMarkdown','export function createService');
const offlineAdapter = [
  "import {evaluate,isMint,metric,metrics,readInput,source,InputError} from './policy.js';",
  fixtures,
  "export async function configuration(){return {mode:'fixture',fixture:FIXTURE,policySourceRevision:'"+baseline+"'};}",
  "export async function check(action,input,signal){",
  "  signal?.throwIfAborted();",
  "  if (action !== 'check_token' && action !== 'gate_swap') throw new InputError('Unknown tool.');",
  "  let request;",
  "  try { request=readInput(action,input); } catch (error) { error.retryable=false; throw error; }",
  "  const mints=action==='gate_swap'?[request.mintIn,request.mintOut]:[request.mint];",
  "  const snapshots=await Promise.all(mints.map(fixture));",
  "  signal?.throwIfAborted();",
  "  const at=Date.now();",
  "  return {id:globalThis.crypto?.randomUUID?.() ?? 'demo-'+at,checkedAt:new Date(at).toISOString(),tool:action,",
  "    mode:'fixture',policySourceRevision:'"+baseline+"',request,snapshots,...evaluate(action,request,snapshots,at),executionAuthorized:false,",
  "    notice:'Synthetic browser demo. No external data, transaction, signature, or funds movement.'};",
  "}",
  receipt.replace("'- Execution authorized: no', '', r.notice, '',","'- Policy source: ' + r.policySourceRevision, '- Execution authorized: no', '', r.notice, '',"),
  "export async function markdown(current){return renderMarkdown(current);}"
].join('\n\n')+'\n';
const policyHeader='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">';
const output = {
  'index.html':html.replace('<link rel="stylesheet"',policyHeader+'\n  <link rel="stylesheet"'),
  'styles.css':style,'app.js':app,'policy.js':policy,'adapter.js':offlineAdapter
};
await mkdir(target,{recursive:true});
await Promise.all(Object.entries(output).map(([file,contents])=>writeFile(join(target,file),contents,'utf8')));
console.log('Built private fixture preview: '+target);
