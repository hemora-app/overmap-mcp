import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createSetupServer, review } from './server.mjs';

const sample = JSON.parse(readFileSync(new URL('./sample.json', import.meta.url)));
const {plan,digest} = review(sample);
const key = 'offline-test-key';
const enabled = {key, project:sample.project, approved:digest};
const tool = (client, name, args = {}) => client.callTool({name, arguments:args});
const apply = c => tool(c,'apply_setup',{digest});

function schema() {
  const object = keys => ({required:keys, properties:Object.fromEntries(keys.map(k=>[k,{}]))});
  const bulk = object(['assets','submitted_at']);
  bulk.properties.assets.items = object(['uuid','geometry','status','project','asset_type']);
  const post = s => ({post:{
    responses:{201:{}}, requestBody:{content:{'application/json':{schema:s}}}
  }});
  return {paths:{
    '/assets/bulk/':post(bulk),
    '/forms/':post(object(['uuid','organization','name','abbr','submitted_at'])),
    '/form-revisions/':post(object(['uuid','form','fields','submitted_at']))
  }};
}

function fixture() {
  const rows = {
    projects:[{uuid:sample.project,organization:sample.organization}],
    'asset-types':[{uuid:sample.asset_type,organization:sample.organization}],
    'asset-type-statuses':[{uuid:sample.status,asset_type:sample.asset_type,type:1}],
    assets:[], forms:[], 'form-revisions':[]
  };
  const writes = [], calls = [], contract = schema();
  function request(url, opts) {
    calls.push(url.pathname);
    assert.equal(url.origin,'https://api.overmap.ai');
    assert.equal(opts.redirect,'error');
    if (url.pathname === '/docs/openapi.json') {
      assert.equal(opts.headers.Authorization,undefined);
      return Response.json(contract);
    }
    assert.equal(opts.headers.Authorization,'Bearer ' + key);
    const [,resource,id] = url.pathname.split('/');
    const data = rows[resource];
    if (opts.method === 'POST') {
      const obj = JSON.parse(opts.body);
      assert.ok(Number.isFinite(Date.parse(obj.submitted_at)));
      writes.push(url.pathname);
      data.push(...(obj.assets || [obj]));
      return Response.json({}, {status:201});
    }
    assert.equal(opts.method,'GET');
    if (id) return Response.json(data.find(row=>row.uuid===id));
    const filters = [...url.searchParams].filter(([k])=>!['paginate','limit'].includes(k));
    return Response.json({results:data.filter(r=>filters.every(([k,v])=>r[k]===v)),next:null});
  }
  return {rows,writes,calls,contract,request};
}

async function connect(t, request, config = enabled) {
  const client = new Client({name:'setup-offline',version:'1.0.0'});
  const [a,b] = InMemoryTransport.createLinkedPair();
  const server = createSetupServer(sample,config,request);
  await server.connect(b);
  await client.connect(a);
  t.after(()=>client.close());
  return client;
}

test('review rejects changed scope, hidden data, duplicate identities, invalid positions and oversized plans',()=>{
  for (const bad of [
    {...sample,host:'invalid'}, {...sample,project:sample.status},
    {...sample,assets:[...sample.assets,...sample.assets]},
    {...sample,assets:[{...sample.assets[0],latitude:92}]},
    {...sample,assets:[{...sample.assets[0],label:'hidden\u200b'}]},
    {...sample,assets:Array(11).fill(sample.assets[0])}
  ]) assert.throws(()=>review(bad));
  assert.notEqual(review({...sample,form:{...sample.form,name:'Changed'}}).digest,digest);
});

test('no key, stale approval or wrong project exposes only the offline preview',async t=>{
  const f = fixture();
  for (const config of [{},{...enabled,key:''},{...enabled,project:sample.status},{...enabled,approved:'old'}]) {
    const c = await connect(t,f.request,config);
    assert.deepEqual((await c.listTools()).tools.map(x=>x.name),['preview_setup']);
    const output = await tool(c,'preview_setup');
    assert.deepEqual(JSON.parse(output.content[0].text),{plan,digest,enabled:false});
    assert.ok(!JSON.stringify(output).includes(key));
  }
  assert.deepEqual(f.calls,[]);
});

test('apply only accepts the reviewed digest and no model-provided write data',async t=>{
  const f = fixture();
  const c = await connect(t,f.request);
  assert.ok((await tool(c,'apply_setup',{digest:'a'.repeat(64)})).isError);
  assert.ok((await tool(c,'apply_setup',{digest,project:sample.status})).isError);
  assert.deepEqual(f.calls,[]);
});

test('incomplete public contract stops before sending credentials',async t=>{
  const f = fixture();
  delete f.contract.paths['/forms/'].post.requestBody.content['application/json'].schema.properties.organization;
  const reply = await apply(await connect(t,f.request));
  assert.ok(reply.isError);
  assert.deepEqual(f.calls,['/docs/openapi.json']);
});

test('asset, form and first revision verified by independent reads, then replay without POST',async t=>{
  const f = fixture();
  const c = await connect(t,f.request);
  for (let i=0;i<2;i++) {
    const reply = await apply(c);
    assert.ok(!reply.isError,reply.content[0].text);
    assert.deepEqual(JSON.parse(reply.content[0].text),{
      project:sample.project,verifiedAssets:[sample.assets[0].uuid],form:sample.form.uuid,revision:sample.form.revision
    });
    assert.deepEqual(f.writes,['/assets/bulk/','/forms/','/form-revisions/']);
  }
  assert.deepEqual(f.rows.assets,plan.assets);
});

test('mismatched ownership, changed geometry, orphan form and additional revisions stop before POST',async t=>{
  for (const mutate of [
    r=>r.projects[0].organization=sample.status,
    r=>r['asset-type-statuses'][0].asset_type=sample.status,
    r=>r.assets.push({...plan.assets[0],geometry:{}}),
    r=>r.forms.push(plan.form),
    r=>{r.forms.push(plan.form); r['form-revisions'].push(plan.revision,plan.revision)}
  ]) {
    const f = fixture(); mutate(f.rows);
    assert.ok((await apply(await connect(t,f.request))).isError);
    assert.deepEqual(f.writes,[]);
  }
});

test('ambiguous pagination fails closed',async t=>{
  const f = fixture();
  const c = await connect(t,(url,opts)=>url.pathname==='/assets/'
    ? Response.json({results:[],next:'more'}) : f.request(url,opts));
  assert.ok((await apply(c)).isError);
  assert.deepEqual(f.writes,[]);
});

test('lost response after asset creation stops and replay verifies before continuing',async t=>{
  const f = fixture();
  const c = await connect(t,(url,opts)=>{
    const res = f.request(url,opts);
    if (url.pathname==='/assets/bulk/') throw new Error(key);
    return res;
  });
  const failed = await apply(c);
  assert.ok(failed.isError);
  assert.ok(!JSON.stringify(failed).includes(key));
  assert.deepEqual(f.writes,['/assets/bulk/']);
  assert.ok(!(await apply(c)).isError);
  assert.deepEqual(f.writes,['/assets/bulk/','/forms/','/form-revisions/']);
});

test('reject simultaneous applies and a wrong read-back after POST',async t=>{
  const f = fixture();
  let unblock;
  const pause = new Promise(resolve=>{unblock=resolve});
  let started;
  const entered = new Promise(resolve=>{started=resolve});
  const c = await connect(t,async (url,opts)=>{
    if (url.pathname === '/docs/openapi.json') {started(); await pause}
    if (url.pathname === '/assets/'+plan.assets[0].uuid+'/') {
      return Response.json({...plan.assets[0], project:sample.status});
    }
    return f.request(url,opts);
  });
  const first = apply(c);
  await entered;
  const second = await apply(c);
  unblock();
  assert.match(second.content[0].text,/already running/);
  assert.match((await first).content[0].text,/asset verification/);
  assert.deepEqual(f.writes,['/assets/bulk/']);
});

test('source stdio starts in preview only with the reader key',async t=>{
  const {StdioClientTransport} = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const {fileURLToPath} = await import('node:url');
  const file = name=>fileURLToPath(new URL(name,import.meta.url));
  const client = new Client({name:'offline-stdio',version:'1.0.0'});
  await client.connect(new StdioClientTransport({
    command:process.execPath,
    args:[file('./cli.mjs'),file('./sample.json'),'--stdio'],
    env:{OVERMAP_API_KEY:key,OVERMAP_SETUP_PROJECT:sample.project,OVERMAP_SETUP_APPROVED_SHA256:digest}
  }));
  t.after(()=>client.close());
  assert.deepEqual((await client.listTools()).tools.map(t=>t.name),['preview_setup']);
  assert.equal(JSON.parse((await tool(client,'preview_setup')).content[0].text).digest,digest);
});

test('accept only tiny numeric round-off on an existing two-dimensional point',async t=>{
  const [lng, lat] = plan.assets[0].geometry.coordinates;
  for (const [coordinates,valid] of [
    [[lng + 1e-14,lat],true], [[lng,lat + 1e-8],false], [[String(lng),lat],false], [[lng,lat,0],false]
  ]) {
    const f = fixture();
    f.rows.assets.push({...plan.assets[0], geometry:{type:'Point', coordinates}});
    const result = await apply(await connect(t,f.request));
    assert.equal(!result.isError,valid);
    assert.deepEqual(f.writes,valid ? ['/forms/','/form-revisions/'] : []);
  }
});
