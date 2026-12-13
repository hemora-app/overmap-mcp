// Synthetic HTTP fixtures. The client and all tool calls use the real SDK.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createFieldServer } from './server.mjs';

const [project, asset, submission, form, previous, current, answer] =
  [1, 2, 3, 4, 5, 6, 7].map(n => '00000000-0000-4000-8000-00000000000' + n);
const page = results => Response.json({ results, next: null });
function revision(uuid, label) {
  return { uuid, form, fields: [{ id: 'test', type: 'section', fields: [
    { id: 'p17', label, type: 'number' },
    { id: 'v12', label: 'Valve open', type: 'boolean' },
    { id: 'c44', label: 'Condition', type: 'radio', options: [
      { value: 'R', label: 'Review needed' }, { value: 'C', label: 'Clear' },
    ] },
  ] }] };
}
const revisions = [revision(current, 'Discharge pressure (psi)'), revision(previous, 'Discharge pressure (kPa)')];
function fixture(url, options) {
  assert.equal(options.method, 'GET');
  const query = url.searchParams;
  switch (url.pathname) {
    case '/form-submissions/':
      assert.equal(query.get('project'), project);
      assert.equal(query.get('asset'), asset);
      return page([{ uuid: submission, project, asset, form, form_revision: previous }]);
    case '/form-submission-field-values/':
      assert.equal(query.get('form_submission'), submission);
      return page([{ uuid: answer, form_submission: submission,
        published_at: '2026-01-10T15:00:00Z', values: { p17: 0, v12: false, c44: 'R' } }]);
    case '/form-revisions/':
      return page(revisions.filter(r => r.uuid === query.get('uuid') && r.form === query.get('form')));
    default:
      throw Error('Unexpected request');
  }
}

const client = new Client({ name: 'revision-demo', version: '1.0.0' });
const server = createFieldServer('synthetic-only', fixture);
const [local, remote] = InMemoryTransport.createLinkedPair();
async function call(name, args) {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(!reply.isError, reply.content[0].text);
  return JSON.parse(reply.content[0].text);
}

try {
  await server.connect(remote);
  await client.connect(local);
  const visits = await call('list_inspections', { project, asset });
  const visit = visits.results[0];
  const answers = await call('read_published_answers', { project, submission: visit.uuid });
  assert.equal(visits.nextCursor, null);
  assert.equal(answers.nextCursor, null);
  assert.equal(answers.results.length, 1);
  const reading = answers.results[0];
  const info = await call('describe_inspection_fields', {
    project, asset, submission: visit.uuid, field_ids: Object.keys(reading.values), include_labels: true,
  });
  assert.equal(info.form_revision, visit.form_revision);
  assert.equal(info.submission, reading.submission);
  for (const field of info.fields) {
    const raw = reading.values[field.id];
    const display = field.options ? field.options.find(o => o.value === raw)?.label : raw;
    assert.notEqual(display, undefined);
    console.log(field.label + ': ' + display);
  }
} finally {
  await client.close();
  await server.close();
}
