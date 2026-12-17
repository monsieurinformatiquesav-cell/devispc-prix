import { platform, release } from "node:os";
import { LWA_TOKEN_URL, type Config } from "./config.js";
import type { Credentials } from "./secrets.js";

export const VERSION = "0.1.0";
const USER_AGENT = `amazon-business-mcp/${VERSION} (Language=Node.js/${process.version};Platform=${platform()}/${release()})`;

export type FetchLike = typeof fetch;

export class AmazonBusinessError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
  }
}

/** Échange un jeton (refresh token ou code d'autorisation) contre un jeton d'accès Login with Amazon. */
export async function requestLwaToken(
  params: Record<string, string>,
  fetchImpl: FetchLike = fetch,
): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const res = await fetchImpl(LWA_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams(params).toString(),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok || !json.access_token) {
    const reason = json.error_description ?? json.error ?? `HTTP ${res.status}`;
    throw new AmazonBusinessError(`Échec de l'authentification Login with Amazon : ${reason}`, res.status, json);
  }
  return json;
}

function amzDate(d = new Date()): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export type Query = Record<string, string | number | boolean | string[] | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Ajoute l'en-tête x-amz-user-email (requis par Product Search, Cart et Ordering). */
  withUserEmail?: boolean;
}

export class AmazonBusinessClient {
  private accessToken?: string;
  private expiresAt = 0;

  constructor(
    readonly config: Config,
    private readonly loadCredentials: () => Credentials,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.expiresAt - 60_000) return this.accessToken;
    const creds = this.loadCredentials();
    const token = await requestLwaToken(
      {
        grant_type: "refresh_token",
        refresh_token: creds.refreshToken,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      },
      this.fetchImpl,
    );
    this.accessToken = token.access_token;
    this.expiresAt = Date.now() + token.expires_in * 1000;
    return this.accessToken;
  }

  buildUrl(path: string, query?: Query): string {
    const url = new URL(path, this.config.baseUrl);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === "") continue;
      url.searchParams.set(key, Array.isArray(value) ? value.join(",") : String(value));
    }
    return url.toString();
  }

  async request<T = any>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = this.buildUrl(path, opts.query);
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = {
        "x-amz-access-token": await this.getAccessToken(),
        "x-amz-date": amzDate(),
        "user-agent": USER_AGENT,
        accept: "application/json",
      };
      if (opts.withUserEmail) {
        if (!this.config.userEmail) {
          throw new Error("AB_USER_EMAIL n'est pas configuré : indiquez l'e-mail de votre compte Amazon Business dans la configuration du connecteur.");
        }
        headers["x-amz-user-email"] = this.config.userEmail;
      }
      if (opts.body !== undefined) headers["content-type"] = "application/json";

      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });

      if ((res.status === 429 || res.status === 503) && attempt < 3) {
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      if (res.status === 401 && attempt === 0) {
        this.accessToken = undefined;
        continue;
      }

      const text = await res.text();
      let json: any = undefined;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = { raw: text };
        }
      }
      if (!res.ok) {
        throw new AmazonBusinessError(describeError(res.status, json), res.status, json);
      }
      return json as T;
    }
  }

  /** Téléchargement brut (URL pré-signée d'un document, sans jeton). */
  async download(url: string): Promise<Uint8Array> {
    const res = await this.fetchImpl(url);
    if (!res.ok) throw new AmazonBusinessError(`Téléchargement impossible (HTTP ${res.status})`, res.status, undefined);
    return new Uint8Array(await res.arrayBuffer());
  }
}

function describeError(status: number, body: any): string {
  const details = Array.isArray(body?.errors)
    ? body.errors.map((e: any) => [e.code, e.message, e.details].filter(Boolean).join(" : ")).join(" | ")
    : body?.raw ?? JSON.stringify(body ?? {});
  const hint =
    status === 403
      ? " (accès refusé : le rôle API correspondant n'a peut-être pas été accordé par Amazon à votre application)"
      : status === 429
        ? " (trop de requêtes : réessayez dans quelques secondes)"
        : "";
  return `Amazon Business a répondu HTTP ${status}${hint} : ${details}`;
}
