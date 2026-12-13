import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createFieldServer } from './server.mjs';

const [project, asset, submission, form, revision, other] =
  [1, 2, 3, 4, 5, 6].map(n => '10000000-0000-4000-8000-00000000000' + n);
const visit = { uuid: submission, project, asset, form, form_revision: revision };
const measure = { id: 'q', label: 'Pressure (kPa)', type: 'number', description: 'hidden-text' };
const choice = { id: 'c', type: 'radio', label: 'Condition',
  options: [{ value: 'x', label: 'Check', internal: 'hidden-text' }] };
const section = { id: 's', type: 'section', label: 'hidden-text',
  fields: [measure, choice, { id: 'omit', type: 'string', label: 'hidden-text' }] };
const definition = { uuid: revision, form, fields: [section], author: 'hidden-text' };
const key = 'test-fixture-key';
const args = { project, asset, submission, field_ids: ['c', 'q'] };
const page = (...results) => Response.json({ results, next: null });
const describe = (client, input = args) => client.callTool({ name: 'describe_inspection_fields', arguments: input });

async function check(t, request) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  const server = createFieldServer(key, request);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b);
  await client.connect(a);
  return client;
}

test('field lookup binds both queries to the inspection and limits projection', async t => {
  const requests = [];
  const client = await check(t, (url, opts) => {
    requests.push([url, opts]);
    return url.pathname === '/form-submissions/' ? page(visit) : page(definition);
  });
  const plain = await describe(client);
  const info = JSON.parse(plain.content[0].text);
  assert.deepEqual(info, { submission, form_revision: revision, fields: [
    { id: 'c', section_id: 's', type: 'radio', unit: null },
    { id: 'q', section_id: 's', type: 'number', unit: null },
  ] });
  assert.deepEqual(requests.map(([u]) => [u.pathname, Object.fromEntries(u.searchParams)]), [
    ['/form-submissions/', { project, asset, uuid: submission, paginate: 'true', limit: '2' }],
    ['/form-revisions/', { form, uuid: revision, paginate: 'true', limit: '2' }],
  ]);
  for (const [url, opts] of requests) {
    assert.equal(url.origin, 'https://api.overmap.ai');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer ' + key);
    assert.ok(!url.href.includes(key));
  }
  const labels = await describe(client, { ...args, include_labels: true });
  const { fields } = JSON.parse(labels.content[0].text);
  assert.deepEqual(fields[0].options, [{ value: 'x', label: 'Check' }]);
  assert.equal(fields[1].label, measure.label);
  assert.equal(fields[1].unit, null);
  assert.doesNotMatch(labels.content[0].text, /hidden-text|test-fixture-key|omit/);
});

test('invalid input and caller-supplied revision IDs never reach the API', async t => {
  let calls = 0;
  const client = await check(t, () => { calls++; });
  for (const override of [{ project: 'invalid' }, { field_ids: [] }, { field_ids: ['x','x'] },
    { field_ids: Array.from({ length: 21 }, (_, n) => String(n)) }, { form_revision: other }]) {
    assert.ok((await describe(client, { ...args, ...override })).isError);
  }
  assert.equal(calls, 0);
});

for (const [name, visitResponse] of Object.entries({
  'wrong submission': () => page({ ...visit, uuid: other }),
  'wrong asset': () => page({ ...visit, asset: other }),
  'wrong project': () => page({ ...visit, project: other }),
  'missing form': () => page({ ...visit, form: null }),
  'no access': () => new Response(key, { status: 403 }),
  'unavailable visit': () => page(),
  'second page': () => Response.json({ results: [visit], next: 'hidden-text' }),
  'prior page': () => Response.json({ results: [visit], next: null, previous: 'hidden-text' }),
})) test('no revision request after ' + name, async t => {
  let calls = 0;
  const client = await check(t, () => { calls++; return visitResponse(); });
  const reply = await describe(client);
  assert.ok(reply.isError);
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(reply), /hidden-text|test-fixture-key/);
});

for (const [name, response] of Object.entries({
  'newer revision': () => page({ ...definition, uuid: other }),
  'unrelated form': () => page({ ...definition, form: other }),
  'ambiguous revision': () => page(definition, definition),
  'empty result': () => page(),
  'missing field': () => page({ ...definition, fields: [{ ...section, fields: [choice] }] }),
  'reused field': () => page({ ...definition, fields: [section, { ...section, id: 's2' }] }),
  'unknown format': () => page({ ...definition, fields: {} }),
  'unknown type': () => page({ ...definition, fields: [{ ...section,
    fields: [{ ...measure, type: 'hidden-text' }, choice] }] }),
  'duplicate option': () => page({ ...definition, fields: [{ ...section,
    fields: [measure, { ...choice, options: [...choice.options, ...choice.options] }] }] }),
  'oversized response': () => new Response('x'.repeat(2_000_001)),
  'request error': () => { throw Error(key); },
})) test('reject ' + name + ' without leaking records', async t => {
  const client = await check(t, url => url.pathname === '/form-submissions/' ? page(visit) : response());
  const reply = await describe(client, { ...args, include_labels: true });
  assert.ok(reply.isError);
  assert.doesNotMatch(JSON.stringify(reply), /hidden-text|test-fixture-key|Pressure|Condition/);
});

test('source command adds a read-only tool and requires a local key', async t => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['fields/cli.mjs'], env: { OVERMAP_API_KEY: '' },
  }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, 5);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
  assert.ok((await describe(client)).isError);
});

test('historical field labels, false and zero survive the walkthrough', () => {
  const output = execFileSync(process.execPath, ['fields/demo.mjs'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(output.trim(), 'Discharge pressure (kPa): 0\nValve open: false\nCondition: Review needed');
});
