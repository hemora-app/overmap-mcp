import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({name:'bundle-smoke-test',version:'1.0.0'});
await client.connect(new StdioClientTransport({
  command:process.execPath, args:[process.argv[2]], env:{OVERMAP_API_KEY:''}
}));
try {
  const {tools} = await client.listTools();
  assert.deepEqual(tools.map(t=>t.name).sort(),
    ['list_assets','list_inspections','list_projects','read_published_answers']);
  assert.ok(tools.every(t=>t.annotations.readOnlyHint));
  const result = await client.callTool({name:'list_projects',arguments:{}});
  assert.ok(result.isError);
  assert.match(result.content[0].text,/OVERMAP_API_KEY/);
  console.log('Bundled server handshake, four read-only tools and credential guard passed.');
} finally {
  await client.close();
}
