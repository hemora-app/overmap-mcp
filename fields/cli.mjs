import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFieldServer } from './server.mjs';

await createFieldServer(process.env.OVERMAP_API_KEY).connect(new StdioServerTransport());
