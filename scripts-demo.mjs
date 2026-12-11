import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { FIXTURE } from './src/research.mjs';
const request = (id,method,params) => ({jsonrpc:'2.0',id,method,params});
const calls = [
  request(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'local-demo',version:'0.1.0'}}),
  {jsonrpc:'2.0',method:'notifications/initialized'},
  request(2,'tools/list',{}),
  request(3,'tools/call',{name:'check_token',arguments:{mint:FIXTURE.risky,policy:'strict'}}),
  request(4,'tools/call',{name:'gate_swap',arguments:{mintIn:FIXTURE.reference,mintOut:FIXTURE.liquid,amount:'100000000',quote:{outAmount:'9970000'},policy:'strict'}})
];
const server = spawnSync(process.execPath,['src/mcp.mjs'],{
  cwd:new URL('.',import.meta.url),encoding:'utf8',timeout:5000,
  env:{...process.env,GATE_MODE:'fixture'},input:calls.map(JSON.stringify).join('\n')+'\n'
});
assert.equal(server.status,0,server.stderr);
const results = server.stdout.trim().split('\n').map(JSON.parse);
console.log('MCP tools:',results[1].result.tools.map(x => x.name).join(', '));
for (const msg of results.slice(2)) {
  const { decision, reasons, quoteAssessment, executionAuthorized, id, mode } = msg.result.structuredContent;
  assert.equal(mode,'fixture');
  assert.equal(executionAuthorized,false);
  assert.equal(decision,msg.id === 3 ? 'block' : 'allow');
  console.log('\n' + decision.toUpperCase() + '  [' + id + '] · synthetic · no execution');
  for (const reason of reasons) console.log(' - ' + reason.message);
  if (quoteAssessment) console.log(' - Quote comparison: ' + quoteAssessment.differencePct.toFixed(2) + '% deviation');
}
