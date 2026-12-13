import './examples/pump-history.test.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createServer } from './server.js';
import { readFileSync } from 'node:fs';
import { compare } from './examples/odk/compare.mjs';
import './examples/odk/compare.test.mjs';
const [project,asset,submission,rev,answer] = [1,2,3,4,5].map(i=>'00000000-0000-4000-a000-00000000000'+i);
const key='synthetic-local-test';
const json=(results,next=null)=>Response.json({results,next});
const call=(c,name,args={})=>c.callTool({name,arguments:args});
const parsed=async (...args)=>{const r=await call(...args);assert.ok(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text)};
async function connect(t,fn){
 const c=new Client({name:'offline-tests',version:'1.0.0'});
 if(fn){
   const [a,b]=InMemoryTransport.createLinkedPair();
   const server=createServer(key,fn);
   await server.connect(b);
   await c.connect(a);
 }else await c.connect(new StdioClientTransport({command:process.execPath,args:['cli.js'],env:{OVERMAP_API_KEY:''}}));
 t.after(()=>c.close());
 return c;
}
test('stdio handshake, metadata and no-key response',async t=>{
 const c=await connect(t);
 const {tools}=await c.listTools();
 assert.equal(tools.length,4);
 assert.ok(tools.every(tool=>tool.annotations.readOnlyHint));
 assert.match((await call(c,'list_projects')).content[0].text,/OVERMAP_API_KEY/);
});
test('keyless local tool catalog matches the README and detects stale arguments', async () => {
  const { execFileSync } = await import('node:child_process');
  const output = execFileSync(process.execPath, ['scripts/list-tools.mjs'], {
    encoding: 'utf8', timeout: 15000, env: {}
  });
  const catalog = JSON.parse(output);
  const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  function checkTable(markdown) {
    const lines = markdown.split(/\r?\n/);
    const header = lines.indexOf('| Tool | Required arguments | Result |');
    assert.notEqual(header, -1, 'Missing README tool table');
    const tools = [];
    for (const line of lines.slice(header + 2)) {
      if (!line.startsWith('|')) break;
      const [, name, args] = line.split('|').map(cell => cell.trim());
      const required = args === 'none' ? [] : args.split(',').map(arg => arg.trim());
      tools.push({ name, required, optional: ['cursor'] });
    }
    assert.ok(tools.length > 0);
    assert.deepEqual(catalog, { mode: 'local-stdio', tools });
  }
  checkTable(readme);
  assert.throws(() => checkTable(readme.replace('| list_assets |', '| old_tool |')), assert.AssertionError);
  assert.throws(() => checkTable(readme.replace('| project, asset |', '| project |')), assert.AssertionError);
});

test('walk inspection from project, retain scope and discard drafts',async t=>{
 const requests=[];
 const field='00000000-0000-4000-a000-000000000006';
 const drafts=Array.from({length:25},(_,i)=>({
   uuid:'00000000-0000-4000-9000-'+String(i+1).padStart(12,'0'),
   form_submission:submission, published_at:null, values:{[field]:900}
 }));
 const c=await connect(t,(url,opts)=>{
   requests.push([url,opts]);
   switch(url.pathname){
    case '/projects/':return json([{uuid:project,name:'River',private_data:'secret'}]);
    case '/assets/':return json([{uuid:asset,project,label:'Pump'}]);
    case '/form-submissions/':return json([{uuid:submission,project,asset,form_revision:rev}]);
    case '/form-submission-field-values/':return url.searchParams.has('cursor') ? json([{uuid:answer,form_submission:submission,published_at:'2026-09-12T00:01:00Z',values:{[field]:420}}]):json(drafts,'https://api.overmap.ai/form-submission-field-values/?cursor=abc%3D');
   }
 });
 assert.deepEqual((await parsed(c,'list_projects')).results,[{uuid:project,name:'River'}]);
 assert.equal((await parsed(c,'list_assets',{project})).results[0].label,'Pump');
 assert.equal((await parsed(c,'list_inspections',{project,asset})).results[0].form_revision,rev);
 const first=await parsed(c,'read_published_answers',{project,submission});
 assert.deepEqual(first,{results:[],nextCursor:'abc='});
 const last=await parsed(c,'read_published_answers',{project,submission,cursor:first.nextCursor});
 assert.equal(last.results.length,1);
 assert.equal(last.results[0].values[field],420);
 assert.equal(requests[4][0].searchParams.get('cursor'),'abc=');
 assert.equal(requests.length,5);
 for(const [u,o] of requests){
   assert.equal(u.origin,'https://api.overmap.ai');
   assert.equal(o.method,'GET');
   assert.equal(o.redirect,'error');
   assert.equal(o.headers.Authorization,'Bearer '+key);
   assert.equal(u.searchParams.get('limit'),'25');
   assert.equal(u.searchParams.get('paginate'),'true');
   assert.ok(!u.href.includes(key));
 }
 assert.equal(requests[2][0].searchParams.get('asset'),asset);
 assert.equal(requests[4][0].searchParams.get('form_submission__project'),project);
 assert.equal(requests[4][0].searchParams.get('form_submission'),submission);
});
test('invalid project and URLs never reach fetch',async t=>{
 let n=0;
 const c=await connect(t,()=>{n++;});
 for(const args of [{project:'https://invalid.test'},{project,url:'https://invalid.test'}]){
  assert.ok((await call(c,'list_assets',args)).isError);
 }
 assert.equal(n,0);
});
for(const [name,response] of Object.entries({
 'different project':()=>json([{uuid:asset,project:rev,label:'private'}]),
 'foreign next URL':()=>json([],'https://invalid.test/?cursor=abc'),
 'access denied':()=>new Response(key,{status:403}),
 'failed request':()=>{throw Error(key)},
 'oversize':()=>new Response('x'.repeat(2000001))
}))test(name,async t=>{
 const c=await connect(t,response);
 const r=await call(c,'list_assets',{project});
 assert.ok(r.isError);
 assert.doesNotMatch(JSON.stringify(r),/synthetic-local-test|private|invalid.test/);
});
test('the source checkout advertises only the verified MCPB install', async ()=>{
 const {readFile}=await import('node:fs/promises');
 const registry=JSON.parse(await readFile('server.json'));
 const pkg=JSON.parse(await readFile('package.json'));
 const bundle=JSON.parse(await readFile('bundle/server.json'));
 const manifest=JSON.parse(await readFile('bundle/manifest.json'));
 assert.deepEqual(registry,bundle);
 assert.equal(registry.version,pkg.version);
 assert.equal(registry.name,pkg.mcpName);
 assert.equal(manifest.version,pkg.version);
 assert.equal(registry.packages.length,1);
 const [install]=registry.packages;
 assert.equal(install.registryType,'mcpb');
 assert.equal(install.identifier,
   `https://github.com/hemora-app/overmap-mcp/releases/download/v${pkg.version}/overmap-inspections-${pkg.version}.mcpb`);
 assert.match(install.fileSha256,/^[0-9a-f]{64}$/);
 assert.equal(install.transport.type,'stdio');
 assert.equal(manifest.user_config.api_key.sensitive,true);
 assert.equal(manifest.user_config.api_key.required,true);
 assert.deepEqual(manifest.server.mcp_config.env,{OVERMAP_API_KEY:'${user_config.api_key}'});
});

test('offline pump walkthrough runs without a key and excludes the draft', async () => {
  const { execFileSync } = await import('node:child_process');
  const output = execFileSync(process.execPath, ['examples/pump.mjs'], {
    encoding: 'utf8', timeout: 10000, env: { OVERMAP_API_KEY: '' }
  });
  assert.match(output, /Training station .*Pump 02/);
  assert.match(output, /Discharge pressure: 420 kPa/);
  assert.match(output, /Published: 2026-01-10T15:00:00Z/);
  assert.doesNotMatch(output, /900/);
});

test('ODK comparison uses the asset and answer IDs returned by the MCP tools', async t => {
  const load = name => JSON.parse(readFileSync(new URL('./examples/odk/sample/' + name + '.json', import.meta.url), 'utf8'));
  const mapping = load('mapping');
  const record = load('submission');
  const answers = load('answers');
  const client = await connect(t, url => {
    if (url.pathname === '/form-submissions/') return json([record]);
    assert.equal(url.pathname, '/form-submission-field-values/');
    return json(answers);
  });
  const { project, asset } = mapping;
  const [inspection] = (await parsed(client, 'list_inspections', { project, asset })).results;
  const [answer] = (await parsed(client, 'read_published_answers', { project, submission: inspection.uuid })).results;
  const result = compare(mapping, load('odk'), inspection, answers);
  assert.equal(result.overmap.submission_id, answer.submission);
  assert.equal(result.overmap.answer_id, answer.uuid);
  assert.equal(result.overmap.pressure_kpa, answer.values[mapping.pressureKpaField]);
});
