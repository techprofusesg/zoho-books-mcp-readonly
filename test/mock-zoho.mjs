// Local mock of the Zoho Books v3 API and the Zoho accounts token endpoint. Test use only.
import http from "node:http";


export async function startMock() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const query = Object.fromEntries(url.searchParams.entries());
    calls.push({ method: req.method ?? "", path: url.pathname, query, auth: req.headers.authorization });
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === "/oauth/v2/token") {
      if (query.refresh_token === "good-refresh") return send(200, { access_token: "fresh-token", expires_in: 3600 });
      return send(400, { error: "invalid_code" });
    }

    const auth = req.headers.authorization ?? "";
    const valid = auth === "Zoho-oauthtoken valid-token" || auth === "Zoho-oauthtoken fresh-token";
    if (!valid) return send(401, { code: 57, message: "You are not authorized to perform this operation" });
    if (query.organization_id !== "123456") return send(400, { code: 6041, message: "This user is not associated with the CompanyID/CompanyName:x." });

    switch (url.pathname) {
      case "/books/v3/invoices":
        return send(200, {
          code: 0, message: "success",
          invoices: [
            { invoice_id: "9001", invoice_number: "INV-0001", customer_name: "Example Customer", status: query.status ?? "overdue", total: 100, balance: 100, currency_code: "SGD", billing_address: { address: "hidden" } },
          ],
          page_context: { page: 1, per_page: 200, has_more_page: false },
        });
      case "/books/v3/invoices/9001":
        return send(200, { code: 0, invoice: { invoice_id: "9001", invoice_number: "INV-0001", total: 100, line_items: [{ item_id: "1", name: "Service", quantity: 1, rate: 100, item_total: 100, internal_field: "x" }] } });
      case "/books/v3/contacts":
        return send(200, { code: 0, contacts: [{ contact_id: "5001", contact_name: "Example Customer", contact_type: query.contact_type ?? "customer" }] });
      case "/books/v3/contacts/5001":
        return send(200, { code: 0, contact: { contact_id: "5001", contact_name: "Example Customer", contact_persons: [{ contact_person_id: "7", first_name: "Pat", email: "pat@example.com" }] } });
      case "/books/v3/items":
        return send(200, { code: 0, items: [{ item_id: "1", name: "Service", rate: 100, status: "active" }] });
      default:
        return send(404, { code: 5, message: "Invalid URL Passed" });
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address()).port;
  return { base: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => server.close(() => r())) };
}
