# n8n-nodes-any2mcp

An n8n community node that connects to **any MCP server** or **OpenAPI spec** and exposes its tools as n8n operations. Works as a standalone node and as an AI tool.

## Install

In your n8n instance go to **Settings > Community Nodes** and install:

```
n8n-nodes-any2mcp
```

## Connection Types

| Type | Description |
|------|-------------|
| **MCP (Streamable HTTP)** | Connects to an MCP server via JSON-RPC over HTTP POST |
| **MCP (SSE)** | Connects to an MCP server via Server-Sent Events endpoint |
| **OpenAPI Spec** | Connects to any REST API by fetching its OpenAPI/Swagger JSON spec |

## Usage

1. Add the **Any2MCP** node to your workflow
2. (Optional) Create **MCP / OpenAPI Credentials** — supports Bearer Token or Custom Header auth
3. Select a **Connection Type**
4. Enter the **Server URL** (MCP) or **Spec URL** (OpenAPI)
5. The **Tool** dropdown auto-populates with discovered tools/operations
6. Pass parameters as a **JSON object**

### MCP Example

- Connection Type: `MCP (Streamable HTTP)`
- Server URL: `https://your-mcp-server.com/mcp`
- Tool: *(auto-discovered from server)*
- Parameters: `{"query": "hello"}`

### OpenAPI Example

- Connection Type: `OpenAPI Spec`
- Spec URL: `https://petstore3.swagger.io/api/v3/openapi.json`
- Base URL: `https://petstore3.swagger.io/api/v3` *(optional, auto-detected from spec)*
- Tool: `GET /pet/{petId} - Find pet by ID`
- Parameters: `{"petId": 1}`

## AI Tool Use

The node has `usableAsTool` enabled. Add it to an **AI Agent** workflow and the agent can discover and call MCP/OpenAPI tools automatically.

## Credentials

| Field | Description |
|-------|-------------|
| Authentication Type | None, Bearer Token, or Custom Header |
| Token | Bearer token value |
| Header Name / Value | Custom auth header (e.g. `X-API-Key`) |

## Development

```bash
pnpm install
pnpm run build
```

## License

MIT
