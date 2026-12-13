// Run from a source checkout with node examples/pump.mjs.
// Only the HTTP responses are simulated. The SDK client calls the real MCP tools.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../server.js';

if (process.argv.length > 2) {
  console.error('This example uses synthetic records only. Run node examples/pump.mjs without arguments.');
  process.exit(2);
}

const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const project = uuid(1), pump = uuid(2), inspection = uuid(3), revision = uuid(4);
const pressure = uuid(5);
const page = (results, next = null) => Response.json({ results, next });

function fixture(url, options) {
  assert.equal(options.method, 'GET');
  const query = url.searchParams;
  switch (url.pathname) {
    case '/projects/':
      return page([{ uuid: project, name: 'Training station' }]);
    case '/assets/':
      assert.equal(query.get('project'), project);
      return page([{ uuid: pump, label: 'Pump 02', project }]);
    case '/form-submissions/':
      assert.equal(query.get('project'), project);
      assert.equal(query.get('asset'), pump);
      return page([{ uuid: inspection, project, asset: pump, form_revision: revision }]);
    case '/form-submission-field-values/': {
      assert.equal(query.get('form_submission'), inspection);
      assert.equal(query.get('form_submission__project'), project);
      const draft = { uuid: uuid(6), form_submission: inspection,
        published_at: null, values: { [pressure]: 900 } };
      const published = { uuid: uuid(7), form_submission: inspection,
        published_at: '2026-01-10T15:00:00Z', values: { [pressure]: 420 } };
      return page([draft, published]);
    }
    default:
      throw Error('Unexpected endpoint');
  }
}

const client = new Client({ name: 'pump-example', version: '1.0.0' });
const server = createServer('offline-example', fixture);
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();

async function one(name, args = {}) {
  const reply = await client.callTool({ name, arguments: args });
  assert.ok(!reply.isError, reply.content[0].text);
  const { results, nextCursor } = JSON.parse(reply.content[0].text);
  // This example has exactly one matching row. Real projects may need pagination.
  assert.equal(nextCursor, null);
  assert.equal(results.length, 1);
  return results[0];
}

try {
  await server.connect(serverSide);
  await client.connect(clientSide);
  const site = await one('list_projects');
  const asset = await one('list_assets', { project: site.uuid });
  const record = await one('list_inspections', { project: site.uuid, asset: asset.uuid });
  const answer = await one('read_published_answers', { project: site.uuid, submission: record.uuid });

  // This synthetic revision defines the pressure field in kPa. Real clients must
  // verify field IDs and units against the form revision used for the submission.
  assert.equal(record.form_revision, revision);
  assert.equal(answer.submission, record.uuid);
  assert.equal(answer.values[pressure], 420);
  console.log('Synthetic inspection | ' + site.name + ' | ' + asset.label);
  console.log('Discharge pressure: ' + answer.values[pressure] + ' kPa');
  console.log('Published: ' + answer.published_at);
} finally {
  await client.close();
  await server.close();
}
