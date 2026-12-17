import { homedir } from "node:os";
import { join } from "node:path";

/** Boutiques Amazon Business prises en charge par ce serveur (région EU). */
export const STORES = {
  FR: { locale: "fr_FR", marketplaceId: "A13V1IB3VIYZZH", currency: "EUR", country: "FR" },
  DE: { locale: "de_DE", marketplaceId: "A1PA6795UKMFR9", currency: "EUR", country: "DE" },
  ES: { locale: "es_ES", marketplaceId: "A1RKKUPIHCS9HS", currency: "EUR", country: "ES" },
  IT: { locale: "it_IT", marketplaceId: "APJ6JRA9NG5V4", currency: "EUR", country: "IT" },
  UK: { locale: "en_GB", marketplaceId: "A1F83G8C2ARO7P", currency: "GBP", country: "GB" },
} as const;

export type StoreCode = keyof typeof STORES;

export const ENDPOINTS = {
  production: "https://eu.business-api.amazon.com",
  sandbox: "https://sandbox.eu.business-api.amazon.com",
} as const;

export const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";

export interface Config {
  /** Adresse e-mail de l'utilisateur Amazon Business au nom duquel les appels sont faits. */
  userEmail: string;
  store: StoreCode;
  locale: string;
  marketplaceId: string;
  currency: string;
  sandbox: boolean;
  baseUrl: string;
  /** Si false (par défaut), l'outil de passage de commande réelle n'est même pas exposé. */
  allowOrders: boolean;
  postalCode?: string;
  groupTag?: string;
  invoiceDir: string;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "oui", "on"].includes(value.trim().toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const store = (env.AB_STORE ?? "FR").toUpperCase();
  if (!(store in STORES)) {
    throw new Error(`AB_STORE="${store}" n'est pas pris en charge. Valeurs possibles : ${Object.keys(STORES).join(", ")}.`);
  }
  const info = STORES[store as StoreCode];
  const sandbox = bool(env.AB_SANDBOX, false);
  return {
    userEmail: (env.AB_USER_EMAIL ?? "").trim(),
    store: store as StoreCode,
    locale: info.locale,
    marketplaceId: info.marketplaceId,
    currency: info.currency,
    sandbox,
    baseUrl: env.AB_BASE_URL?.trim() || (sandbox ? ENDPOINTS.sandbox : ENDPOINTS.production),
    allowOrders: bool(env.AB_ALLOW_ORDERS, false),
    postalCode: env.AB_POSTAL_CODE?.trim() || undefined,
    groupTag: env.AB_GROUP_TAG?.trim() || undefined,
    invoiceDir: env.AB_INVOICE_DIR?.trim() || join(homedir(), "Documents", "Factures Amazon Business"),
  };
}
