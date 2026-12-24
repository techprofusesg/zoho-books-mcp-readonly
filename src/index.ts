#!/usr/bin/env node
/**
 * zoho-books-mcp-readonly
 * A read-only Model Context Protocol (MCP) server for Zoho Books.
 * Built and maintained by TechProfuse: https://tp.io/partners/claude/
 *
 * Exposes only read tools (GET requests to the Zoho Books v3 API):
 *   list_invoices, get_invoice, list_contacts, get_contact, list_items
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig, ZohoBooksClient, ZohoApiError, type QueryValue } from "./zoho.js";

const VERSION = "0.1.0";

let client: ZohoBooksClient;
try {
  client = new ZohoBooksClient(loadConfig());
} catch (err) {
  // Never print secrets; only the configuration message.
  console.error(`[zoho-books-mcp-readonly] ${(err as Error).message}`);
  process.exit(1);
}

const server = new McpServer({ name: "zoho-books-mcp-readonly", version: VERSION });

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown): ToolResult {
  const msg = err instanceof ZohoApiError || err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
}

function pick<T extends Record<string, unknown>>(obj: T, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

function asArray(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
}

const pageFields = {
  page: z.number().int().min(1).optional().describe("Page number, starting at 1."),
  per_page: z.number().int().min(1).max(200).optional().describe("Records per page (max 200)."),
};

const numericId = (label: string) =>
  z.string().regex(/^\d+$/, `${label} must be numeric.`).describe(label);

// ---------- Invoices ----------

const INVOICE_LIST_FIELDS = [
  "invoice_id", "invoice_number", "customer_id", "customer_name", "status", "date", "due_date",
  "currency_code", "total", "balance", "reference_number",
];

server.registerTool(
  "list_invoices",
  {
    title: "List invoices",
    description:
      "List invoices in the Zoho Books organisation (read-only). Filter by status, customer, date range or search text.",
    inputSchema: {
      status: z
        .enum(["sent", "draft", "overdue", "paid", "void", "unpaid", "partially_paid", "viewed"])
        .optional()
        .describe("Filter by invoice status."),
      customer_id: numericId("Zoho Books customer (contact) ID").optional(),
      customer_name: z.string().max(100).optional().describe("Filter by customer name."),
      search_text: z.string().max(100).optional().describe("Search invoice number, purchase order or customer name."),
      date_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Start date, YYYY-MM-DD."),
      date_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("End date, YYYY-MM-DD."),
      sort_column: z
        .enum(["customer_name", "invoice_number", "date", "due_date", "total", "balance", "created_time"])
        .optional(),
      ...pageFields,
    },
    annotations: READ_ONLY,
  },
  async (args): Promise<ToolResult> => {
    try {
      const body = await client.get("/invoices", args as Record<string, QueryValue>);
      return ok({
        invoices: asArray(body.invoices).map((inv) => pick(inv, INVOICE_LIST_FIELDS)),
        page_context: body.page_context,
      });
    } catch (err) {
      return fail(err);
    }
  },
);

const INVOICE_FIELDS = [
  ...INVOICE_LIST_FIELDS, "due_days", "payment_terms_label", "sub_total", "tax_total", "discount",
  "currency_symbol", "notes", "terms", "salesperson_name", "created_time", "last_modified_time",
];

server.registerTool(
  "get_invoice",
  {
    title: "Get invoice",
    description: "Get one invoice with its line items from Zoho Books by invoice ID (read-only).",
    inputSchema: { invoice_id: numericId("Zoho Books invoice ID") },
    annotations: READ_ONLY,
  },
  async ({ invoice_id }): Promise<ToolResult> => {
    try {
      const body = await client.get(`/invoices/${invoice_id}`);
      const inv = (body.invoice ?? {}) as Record<string, unknown>;
      const out = pick(inv, INVOICE_FIELDS);
      out.line_items = asArray(inv.line_items).map((li) =>
        pick(li, ["item_id", "name", "description", "quantity", "rate", "discount", "tax_name", "tax_percentage", "item_total"]),
      );
      return ok(out);
    } catch (err) {
      return fail(err);
    }
  },
);

// ---------- Contacts ----------

const CONTACT_LIST_FIELDS = [
  "contact_id", "contact_name", "company_name", "contact_type", "status", "email", "phone",
  "currency_code", "outstanding_receivable_amount", "outstanding_payable_amount",
];

server.registerTool(
  "list_contacts",
  {
    title: "List contacts",
    description: "List customers and vendors (contacts) in Zoho Books (read-only).",
    inputSchema: {
      contact_type: z.enum(["customer", "vendor"]).optional().describe("Show only customers or only vendors."),
      status: z.enum(["active", "inactive", "duplicate", "crm"]).optional().describe("Filter contacts by status."),
      search_text: z.string().max(100).optional().describe("Search contact name, company or email."),
      ...pageFields,
    },
    annotations: READ_ONLY,
  },
  async ({ status, ...rest }): Promise<ToolResult> => {
    try {
      // Zoho Books filters contacts by status through the filter_by parameter, e.g. "Status.Active".
      const filter_by = status ? `Status.${status[0].toUpperCase()}${status.slice(1)}` : undefined;
      const body = await client.get("/contacts", { ...rest, filter_by } as Record<string, QueryValue>);
      return ok({
        contacts: asArray(body.contacts).map((c) => pick(c, CONTACT_LIST_FIELDS)),
        page_context: body.page_context,
      });
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "get_contact",
  {
    title: "Get contact",
    description: "Get one customer or vendor from Zoho Books by contact ID (read-only).",
    inputSchema: { contact_id: numericId("Zoho Books contact ID") },
    annotations: READ_ONLY,
  },
  async ({ contact_id }): Promise<ToolResult> => {
    try {
      const body = await client.get(`/contacts/${contact_id}`);
      const c = (body.contact ?? {}) as Record<string, unknown>;
      const out = pick(c, [
        ...CONTACT_LIST_FIELDS, "first_name", "last_name", "website", "payment_terms_label",
        "billing_address", "shipping_address", "notes", "created_time", "last_modified_time",
      ]);
      out.contact_persons = asArray(c.contact_persons).map((p) =>
        pick(p, ["contact_person_id", "first_name", "last_name", "email", "phone", "mobile", "is_primary_contact"]),
      );
      return ok(out);
    } catch (err) {
      return fail(err);
    }
  },
);

// ---------- Items ----------

server.registerTool(
  "list_items",
  {
    title: "List items",
    description: "List products and services (items) in Zoho Books with rates (read-only).",
    inputSchema: {
      filter_by: z.enum(["Status.All", "Status.Active", "Status.Inactive"]).optional(),
      search_text: z.string().max(100).optional().describe("Search item name or description."),
      ...pageFields,
    },
    annotations: READ_ONLY,
  },
  async (args): Promise<ToolResult> => {
    try {
      const body = await client.get("/items", args as Record<string, QueryValue>);
      return ok({
        items: asArray(body.items).map((it) =>
          pick(it, [
            "item_id", "name", "description", "sku", "status", "item_type", "product_type",
            "rate", "purchase_rate", "unit", "tax_name", "tax_percentage",
          ]),
        ),
        page_context: body.page_context,
      });
    } catch (err) {
      return fail(err);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[zoho-books-mcp-readonly] v${VERSION} ready (read-only).`);
