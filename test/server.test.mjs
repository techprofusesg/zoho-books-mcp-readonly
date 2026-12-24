import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startMock } from "./mock-zoho.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, "..", "dist", "index.js");

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

async function connect(env) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [serverJs], env: { ...env }, stderr: "pipe" });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

function text(result) {
  const r = result;
  return r.content[0].text;
}

test("lists the five read-only tools, all marked readOnlyHint", async () => {
  const client = await connect({ ZOHO_ORG_ID: "123456", ZOHO_ACCESS_TOKEN: "valid-token", ZOHO_API_BASE: mock.base, ZOHO_ACCOUNTS_BASE: mock.base });
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["get_contact", "get_invoice", "list_contacts", "list_invoices", "list_items"]);
  for (const t of tools) assert.equal(t.annotations?.readOnlyHint, true, t.name);
  await client.close();
});

test("list_invoices passes filters and returns trimmed invoice fields", async () => {
  const client = await connect({ ZOHO_ORG_ID: "123456", ZOHO_ACCESS_TOKEN: "valid-token", ZOHO_API_BASE: mock.base, ZOHO_ACCOUNTS_BASE: mock.base });
  const res = await client.callTool({ name: "list_invoices", arguments: { status: "overdue", per_page: 10 } });
  const data = JSON.parse(text(res));
  assert.equal(data.invoices[0].invoice_number, "INV-0001");
  assert.equal(data.invoices[0].billing_address, undefined);
  const call = mock.calls.find((c) => c.path === "/books/v3/invoices" && c.query.status === "overdue");
  assert.ok(call, "expected a GET /invoices call with status=overdue");
  assert.equal(call.method, "GET");
  assert.equal(call.query.organization_id, "123456");
  assert.equal(call.query.per_page, "10");
  await client.close();
});

test("get_invoice, list_contacts, get_contact and list_items work", async () => {
  const client = await connect({ ZOHO_ORG_ID: "123456", ZOHO_ACCESS_TOKEN: "valid-token", ZOHO_API_BASE: mock.base, ZOHO_ACCOUNTS_BASE: mock.base });
  const inv = JSON.parse(text(await client.callTool({ name: "get_invoice", arguments: { invoice_id: "9001" } })));
  assert.equal(inv.line_items[0].name, "Service");
  assert.equal(inv.line_items[0].internal_field, undefined);

  const contacts = JSON.parse(text(await client.callTool({ name: "list_contacts", arguments: { contact_type: "vendor" } })));
  assert.equal(contacts.contacts[0].contact_id, "5001");

  const contact = JSON.parse(text(await client.callTool({ name: "get_contact", arguments: { contact_id: "5001" } })));
  assert.equal(contact.contact_persons[0].first_name, "Pat");

  const items = JSON.parse(text(await client.callTool({ name: "list_items", arguments: {} })));
  assert.equal(items.items[0].name, "Service");

  for (const c of mock.calls) if (c.path.startsWith("/books/")) assert.equal(c.method, "GET", c.path);
  await client.close();
});

test("invalid invoice id is rejected before any request", async () => {
  const client = await connect({ ZOHO_ORG_ID: "123456", ZOHO_ACCESS_TOKEN: "valid-token", ZOHO_API_BASE: mock.base, ZOHO_ACCOUNTS_BASE: mock.base });
  const before = mock.calls.length;
  const res = await client.callTool({ name: "get_invoice", arguments: { invoice_id: "../contacts" } });
  assert.equal(res.isError, true);
  assert.equal(mock.calls.length, before);
  await client.close();
});

test("expired token without refresh returns a clear error", async () => {
  const client = await connect({ ZOHO_ORG_ID: "123456", ZOHO_ACCESS_TOKEN: "expired", ZOHO_API_BASE: mock.base, ZOHO_ACCOUNTS_BASE: mock.base });
  const res = await client.callTool({ name: "list_items", arguments: {} });
  assert.equal(res.isError, true);
  assert.match(text(res), /expired/);
  await client.close();
});

test("refresh-token mode gets a new access token automatically", async () => {
  const client = await connect({
    ZOHO_ORG_ID: "123456", ZOHO_REFRESH_TOKEN: "good-refresh", ZOHO_CLIENT_ID: "cid", ZOHO_CLIENT_SECRET: "csecret",
    ZOHO_API_BASE: mock.base, ZOHO_ACCOUNTS_BASE: mock.base,
  });
  const res = await client.callTool({ name: "list_invoices", arguments: {} });
  const data = JSON.parse(text(res));
  assert.equal(data.invoices.length, 1);
  assert.ok(mock.calls.some((c) => c.path === "/oauth/v2/token" && c.method === "POST"));
  await client.close();
});
