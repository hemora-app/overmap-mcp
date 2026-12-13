// Offline example. Only the HTTP responses are simulated.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../server.js';
import { installations, motorAt, singlePublication, utc } from './motor-history.mjs';

if (process.argv.length > 2) {
  console.error('This example uses synthetic records only. Run node examples/pump-history.mjs without arguments.');
  process.exit(2);
}

const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
// The app saved this mapping when it registered the pump.
const pump = { id: 'P-002', project: uuid(1), asset: uuid(2) };
const first = uuid(3), second = uuid(8);
const revision = uuid(4), pressureKpa = uuid(5), visitTime = uuid(9);
const page = (results, next = null) => Response.json({ results, next });

function fixture(url, options) {
  assert.equal(options.method, 'GET');
  const query = url.searchParams;
  if (url.pathname === '/form-submissions/') {
    assert.equal(query.get('project'), pump.project);
    assert.equal(query.get('asset'), pump.asset);
    return page([second, first].map(uuid => ({
      uuid, project: pump.project, asset: pump.asset, form_revision: revision
    })));
  }

  assert.equal(url.pathname, '/form-submission-field-values/');
  assert.equal(query.get('form_submission__project'), pump.project);
  const submission = query.get('form_submission');
  if (submission === second) {
    return page([{ uuid: uuid(10), form_submission: second, published_at: '2026-01-16T09:05:00Z',
      values: { [visitTime]: '2026-01-16T09:00:00Z', [pressureKpa]: 435 } }]);
  }

  // An empty page after filtering drafts can still have a continuation.
  assert.equal(submission, first);
  const inspectedAt = '2026-01-10T14:55:00Z';
  if (!query.has('cursor')) {
    return page([{ uuid: uuid(6), form_submission: first, published_at: null,
      values: { [visitTime]: inspectedAt, [pressureKpa]: 900 } }], '?cursor=next');
  }
  assert.equal(query.get('cursor'), 'next');
  return page([{ uuid: uuid(7), form_submission: first, published_at: '2026-01-17T14:00:00Z',
    values: { [visitTime]: inspectedAt, [pressureKpa]: 420 } }]);
}

const client = new Client({ name: 'pump-history', version: '1.0.0' });
const server = createServer('offline-example', fixture);
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();

async function* records(name, args) {
  const seen = new Set();
  let cursor;
  do {
    const reply = await client.callTool({ name, arguments: { ...args, cursor } });
    assert.ok(!reply.isError, reply.content[0].text);
    const { results, nextCursor } = JSON.parse(reply.content[0].text);
    yield* results;
    assert.ok(!seen.has(nextCursor), 'Repeated pagination cursor');
    seen.add(nextCursor);
    cursor = nextCursor;
  } while (cursor !== null);
}

try {
  await server.connect(serverSide);
  await client.connect(clientSide);
  const readings = [];
  const seen = new Set();
  const { project, asset } = pump;
  for await (const record of records('list_inspections', { project, asset })) {
    // Only this synthetic form revision defines these two fields and units.
    assert.equal(record.form_revision, revision);
    assert.ok(!seen.has(record.uuid), 'Duplicate inspection across pages');
    seen.add(record.uuid);
    const answers = records('read_published_answers', { project, submission: record.uuid });
    const answer = await singlePublication(answers, record.uuid);
    if (!answer) continue;
    const inspected = answer.values[visitTime];
    const pressure = answer.values[pressureKpa];
    assert.ok(Number.isFinite(pressure));
    readings.push({
      pump_id: pump.id, submission_id: record.uuid, answer_id: answer.uuid,
      inspected_at_utc: inspected, published_at_utc: answer.published_at,
      component_id: motorAt(installations, pump.id, inspected), pressure_kpa: pressure
    });
  }
  readings.sort((a, b) => utc(a.inspected_at_utc).localeCompare(utc(b.inspected_at_utc)));
  console.error('Synthetic motor history. No user data was read.');
  console.log(JSON.stringify(readings, null, 2));
} finally {
  await client.close();
  await server.close();
}
