# Zoho Books MCP Server (read-only)

A small, read-only [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for [Zoho Books](https://www.zoho.com/books/api/v3/). It lets Claude Desktop, Claude Code and other MCP clients answer questions about your Zoho Books invoices, customers, vendors and items, without being able to change anything.

Built and maintained by [TechProfuse](https://tp.io/partners/claude/), which helps teams connect Claude to the business systems they already use.

## What it does

| Tool | What it returns | Zoho Books API call |
|---|---|---|
| `list_invoices` | Invoices, optionally filtered by status (for example `overdue`), customer, date range or search text | `GET /invoices` |
| `get_invoice` | One invoice with its line items | `GET /invoices/{invoice_id}` |
| `list_contacts` | Customers and vendors, optionally filtered by type, status or search text | `GET /contacts` |
| `get_contact` | One customer or vendor with its contact persons | `GET /contacts/{contact_id}` |
| `list_items` | Products and services with rates | `GET /items` |

Example questions:

- "Which invoices are overdue, and what is the total outstanding?"
- "Show me invoice INV-000123 and its line items."
- "List our vendors in Zoho Books."

## Read-only by design

- Every Zoho Books request is an HTTP `GET`. The server has no tool that creates, edits, sends, approves or deletes anything.
- All five tools are marked with the MCP `readOnlyHint` annotation.
- For extra safety, create the Zoho OAuth token with **read-only scopes** (see below). Zoho will then refuse any write even if a token were misused.
- Credentials are read only from environment variables. Nothing is stored or logged by the server, and tokens are never written to output.
- Responses are trimmed to the useful fields.

## Requirements

- Node.js 20 or newer
- A Zoho Books organisation and a Zoho API client (created in the [Zoho API Console](https://api-console.zoho.com/))

## Installation

```bash
git clone https://github.com/techprofusesg/zoho-books-mcp-readonly.git
cd zoho-books-mcp-readonly
npm install
npm run build
```

## Getting credentials

1. In the [Zoho API Console](https://api-console.zoho.com/), create a **Self Client**.
2. Generate a code with these read-only scopes:
   `ZohoBooks.invoices.READ,ZohoBooks.contacts.READ,ZohoBooks.settings.READ`
   (Items are covered by the settings scope.)
3. Exchange the code for tokens as described in the [Zoho Books OAuth documentation](https://www.zoho.com/books/api/v3/oauth/). Access tokens last about one hour. A refresh token does not expire until revoked, so the refresh-token setup below is recommended for daily use.
4. Find your organisation ID in Zoho Books under **Settings > Organization Profile**, or call `GET /organizations`.

## Configuration

| Variable | Required | Description |
|---|---|---|
| `ZOHO_ORG_ID` | Yes | Numeric Zoho Books organisation ID. |
| `ZOHO_ACCESS_TOKEN` | Yes, unless refresh settings are given | A Zoho OAuth access token. |
| `ZOHO_REFRESH_TOKEN` | Optional | Refresh token. Used with `ZOHO_CLIENT_ID` and `ZOHO_CLIENT_SECRET` to get new access tokens automatically. |
| `ZOHO_CLIENT_ID` | With refresh token | Self Client ID. |
| `ZOHO_CLIENT_SECRET` | With refresh token | Self Client secret. |
| `ZOHO_DATA_CENTER` | No | `us` (default), `eu`, `in`, `au`, `jp`, `ca`, `sa` or `ae`. Use the data centre shown in your Zoho Books web address, for example `books.zoho.in` means `in`. |

## Claude Desktop setup

Add this to `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`; Windows: `%APPDATA%\Claude\claude_desktop_config.json`), then restart Claude Desktop.

```json
{
  "mcpServers": {
    "zoho-books": {
      "command": "node",
      "args": ["/absolute/path/to/zoho-books-mcp-readonly/dist/index.js"],
      "env": {
        "ZOHO_ORG_ID": "your-organisation-id",
        "ZOHO_REFRESH_TOKEN": "your-refresh-token",
        "ZOHO_CLIENT_ID": "your-client-id",
        "ZOHO_CLIENT_SECRET": "your-client-secret",
        "ZOHO_DATA_CENTER": "in"
      }
    }
  }
}
```

For a quick test you can use `"ZOHO_ACCESS_TOKEN": "your-access-token"` instead of the three refresh-token values.

The same file is saved as [`claude_desktop_config.example.json`](claude_desktop_config.example.json).

## Claude Code setup

```bash
claude mcp add zoho-books \
  -e ZOHO_ORG_ID=your-organisation-id \
  -e ZOHO_REFRESH_TOKEN=your-refresh-token \
  -e ZOHO_CLIENT_ID=your-client-id \
  -e ZOHO_CLIENT_SECRET=your-client-secret \
  -e ZOHO_DATA_CENTER=in \
  -- node /absolute/path/to/zoho-books-mcp-readonly/dist/index.js
```

## Development and tests

```bash
npm run build   # compile TypeScript
npm test        # build, then run the test suite against a local mock of the Zoho Books API
```

The tests start the server over stdio with the MCP client SDK and check that only the five read tools are offered, that every Zoho Books call is a `GET`, that bad IDs are rejected, and that token refresh works. They use made-up data and never contact Zoho.

## Data and privacy

Invoice and contact data can include personal data. Before connecting an MCP server to accounting data, check your organisation's data rules and the terms of the AI service you use. Giving the server a read-only token and limiting who can run it are simple first steps.

## About

Built and maintained by TechProfuse. For help connecting Claude to Zoho Books, Google Workspace, Microsoft 365 and other business systems, see [Claude implementation by TechProfuse](https://tp.io/partners/claude/).

This project is not affiliated with or endorsed by Zoho Corporation or Anthropic. Zoho and Zoho Books are trademarks of Zoho Corporation. Claude is a trademark of Anthropic.

## Licence

[MIT](LICENSE)
