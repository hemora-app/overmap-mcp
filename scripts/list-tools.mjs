// Inspect the local CLI without passing a key or calling any data tools.
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'overmap-discovery', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../cli.js', import.meta.url))],
  env: { OVERMAP_API_KEY: '' }
});

try {
  await client.connect(transport, { timeout: 5000 });
  const { tools, nextCursor } = await client.listTools({}, { timeout: 5000 });
  if (nextCursor != null) throw new Error('Incomplete tool list. Check server pagination.');
  const catalog = tools.map(({ name, inputSchema }) => {
    const required = inputSchema.required ?? [];
    const optional = Object.keys(inputSchema.properties).filter(key => !required.includes(key));
    return { name, required, optional };
  });
  console.log(JSON.stringify({ mode: 'local-stdio', tools: catalog }, null, 2));
} finally {
  await client.close();
}
