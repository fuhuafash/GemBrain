import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server(
  { name: 'mock-stdio', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'echo',
      description: 'Echo back input text',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
    {
      name: 'add',
      description: 'Add two numbers',
      inputSchema: {
        type: 'object',
        properties: {
          a: { type: 'number' },
          b: { type: 'number' },
        },
        required: ['a', 'b'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const args = req.params.arguments ?? {};
  if (req.params.name === 'echo') {
    return { content: [{ type: 'text', text: `stdio:${String(args.text ?? '')}` }] };
  }
  if (req.params.name === 'add') {
    const sum = Number(args.a ?? 0) + Number(args.b ?? 0);
    return { content: [{ type: 'text', text: String(sum) }] };
  }
  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown tool: ${req.params.name}` }],
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
