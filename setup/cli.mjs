import { readFileSync, statSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createSetupServer, review } from './server.mjs';

try {
  const [path, mode, ...extra] = process.argv.slice(2);
  if (!path || extra.length || !['--review','--stdio'].includes(mode) ||
      !statSync(path).isFile() || statSync(path).size > 32768) throw new Error();
  const input = JSON.parse(readFileSync(path, 'utf8'));
  if (mode === '--review') {
    console.log(JSON.stringify(review(input),null,2));
  } else {
    const server = createSetupServer(input, {
      key: process.env.OVERMAP_SETUP_KEY, project: process.env.OVERMAP_SETUP_PROJECT,
      approved: process.env.OVERMAP_SETUP_APPROVED_SHA256
    });
    await server.connect(new StdioServerTransport());
  }
} catch {
  console.error('Check plan format and arguments: node setup/cli.mjs PLAN.json --review | --stdio');
  process.exitCode = 1;
}
