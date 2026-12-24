/**
 * Minimal read-only client for the Zoho Books v3 REST API.
 * Only HTTP GET requests are ever sent. There are no create, update or delete calls.
 * Credentials come only from environment variables; nothing is hardcoded.
 */

const API_DOMAINS: Record<string, string> = {
  us: "https://www.zohoapis.com",
  com: "https://www.zohoapis.com",
  eu: "https://www.zohoapis.eu",
  in: "https://www.zohoapis.in",
  au: "https://www.zohoapis.com.au",
  jp: "https://www.zohoapis.jp",
  ca: "https://www.zohoapis.ca",
  sa: "https://www.zohoapis.sa",
  ae: "https://www.zohoapis.ae",
};

const ACCOUNTS_DOMAINS: Record<string, string> = {
  us: "https://accounts.zoho.com",
  com: "https://accounts.zoho.com",
  eu: "https://accounts.zoho.eu",
  in: "https://accounts.zoho.in",
  au: "https://accounts.zoho.com.au",
  jp: "https://accounts.zoho.jp",
  ca: "https://accounts.zohocloud.ca",
  sa: "https://accounts.zoho.sa",
  ae: "https://accounts.zoho.ae",
};

export type QueryValue = string | number | boolean | undefined;

export class ZohoApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: number,
  ) {
    super(message);
    this.name = "ZohoApiError";
  }
}

export interface ZohoConfig {
  orgId: string;
  apiBase: string;
  accountsBase: string;
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
}

/** Reads configuration from environment variables and validates it. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ZohoConfig {
  const orgId = (env.ZOHO_ORG_ID ?? "").trim();
  if (!/^\d+$/.test(orgId)) {
    throw new Error("ZOHO_ORG_ID is required and must be numeric.");
  }

  const dc = (env.ZOHO_DATA_CENTER ?? "us").trim().toLowerCase();
  const apiBase = (env.ZOHO_API_BASE ?? API_DOMAINS[dc] ?? "").replace(/\/+$/, "");
  const accountsBase = (env.ZOHO_ACCOUNTS_BASE ?? ACCOUNTS_DOMAINS[dc] ?? "").replace(/\/+$/, "");
  if (!API_DOMAINS[dc] && !env.ZOHO_API_BASE) {
    throw new Error(
      `Unknown ZOHO_DATA_CENTER "${dc}". Use one of: us, eu, in, au, jp, ca, sa, ae (or set ZOHO_API_BASE and ZOHO_ACCOUNTS_BASE).`,
    );
  }
  // HTTPS is required, except plain HTTP to the local machine (used only by the test suite's mock server).
  const okUrl = (u: string) => u.startsWith("https://") || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(u);
  if (!apiBase || !accountsBase || !okUrl(apiBase) || !okUrl(accountsBase)) {
    throw new Error("ZOHO_API_BASE and ZOHO_ACCOUNTS_BASE must be https:// URLs.");
  }

  const accessToken = env.ZOHO_ACCESS_TOKEN?.trim() || undefined;
  const refreshToken = env.ZOHO_REFRESH_TOKEN?.trim() || undefined;
  const clientId = env.ZOHO_CLIENT_ID?.trim() || undefined;
  const clientSecret = env.ZOHO_CLIENT_SECRET?.trim() || undefined;

  const canRefresh = Boolean(refreshToken && clientId && clientSecret);
  if (!accessToken && !canRefresh) {
    throw new Error(
      "Set ZOHO_ACCESS_TOKEN, or set ZOHO_REFRESH_TOKEN together with ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET.",
    );
  }

  return { orgId, apiBase, accountsBase, accessToken, refreshToken, clientId, clientSecret };
}

export class ZohoBooksClient {
  private token?: string;
  private tokenExpiresAt = 0;

  constructor(private readonly cfg: ZohoConfig) {
    this.token = cfg.accessToken;
    // If a static token is supplied, use it until Zoho rejects it.
    this.tokenExpiresAt = cfg.accessToken ? Number.POSITIVE_INFINITY : 0;
  }

  private get canRefresh(): boolean {
    return Boolean(this.cfg.refreshToken && this.cfg.clientId && this.cfg.clientSecret);
  }

  private async refreshAccessToken(): Promise<void> {
    const url = new URL("/oauth/v2/token", this.cfg.accountsBase);
    url.searchParams.set("refresh_token", this.cfg.refreshToken!);
    url.searchParams.set("client_id", this.cfg.clientId!);
    url.searchParams.set("client_secret", this.cfg.clientSecret!);
    url.searchParams.set("grant_type", "refresh_token");

    // The token endpoint is the only non-GET call, and it does not change any Zoho Books data.
    const res = await fetch(url, { method: "POST" });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!res.ok || !body.access_token) {
      throw new ZohoApiError(
        `Could not refresh the Zoho access token (${body.error ?? res.status}). Check ZOHO_REFRESH_TOKEN, ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET and ZOHO_DATA_CENTER.`,
        res.status,
      );
    }
    this.token = body.access_token;
    this.tokenExpiresAt = Date.now() + Math.max(60, (body.expires_in ?? 3600) - 120) * 1000;
  }

  private async getToken(): Promise<string> {
    if ((!this.token || Date.now() >= this.tokenExpiresAt) && this.canRefresh) {
      await this.refreshAccessToken();
    }
    if (!this.token) throw new ZohoApiError("No Zoho access token available.");
    return this.token;
  }

  /**
   * Sends a GET request to a Zoho Books v3 path, e.g. "/invoices".
   * Retries once after refreshing the token if Zoho answers 401.
   */
  async get(path: string, query: Record<string, QueryValue> = {}): Promise<Record<string, unknown>> {
    if (!path.startsWith("/")) throw new Error("Path must start with '/'.");
    let retried = false;

    for (;;) {
      const token = await this.getToken();
      const url = new URL(`${this.cfg.apiBase}/books/v3${path}`);
      url.searchParams.set("organization_id", this.cfg.orgId);
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
      }

      const res = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Zoho-oauthtoken ${token}`, Accept: "application/json" },
      });

      if (res.status === 401 && this.canRefresh && !retried) {
        retried = true;
        await this.refreshAccessToken();
        continue;
      }

      const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & {
        code?: number;
        message?: string;
      };

      if (!res.ok || (typeof body.code === "number" && body.code !== 0)) {
        const hint =
          res.status === 401
            ? " The access token may have expired (Zoho access tokens last about one hour). Use the refresh-token settings for longer sessions."
            : "";
        throw new ZohoApiError(
          `Zoho Books request failed (${res.status}${body.code !== undefined ? `, code ${body.code}` : ""}): ${body.message ?? res.statusText}.${hint}`,
          res.status,
          body.code,
        );
      }
      return body;
    }
  }
}
