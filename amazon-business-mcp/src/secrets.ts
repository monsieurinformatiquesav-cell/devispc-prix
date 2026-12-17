import { Entry } from "@napi-rs/keyring";

/**
 * Les identifiants API sont rangés dans le coffre sécurisé du système
 * (Trousseau macOS, Gestionnaire d'identification Windows, Secret Service sous Linux).
 * Ils ne sont jamais écrits en clair dans un fichier de configuration.
 */
export const KEYRING_SERVICE = "amazon-business-mcp";

export type SecretName = "client_id" | "client_secret" | "refresh_token";
export const SECRET_NAMES: SecretName[] = ["client_id", "client_secret", "refresh_token"];

export interface Credentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface SecretStore {
  get(name: SecretName): string | undefined;
  set(name: SecretName, value: string): void;
  delete(name: SecretName): void;
}

/** Les identifiants sandbox et production sont rangés séparément. */
function account(name: SecretName, sandbox: boolean): string {
  return sandbox ? `sandbox:${name}` : name;
}

export class KeyringSecretStore implements SecretStore {
  constructor(private readonly sandbox: boolean) {}

  get(name: SecretName): string | undefined {
    const value = new Entry(KEYRING_SERVICE, account(name, this.sandbox)).getPassword();
    return value ?? undefined;
  }

  set(name: SecretName, value: string): void {
    new Entry(KEYRING_SERVICE, account(name, this.sandbox)).setPassword(value);
  }

  delete(name: SecretName): void {
    try {
      new Entry(KEYRING_SERVICE, account(name, this.sandbox)).deletePassword();
    } catch {
      // déjà absent
    }
  }
}

export function readCredentials(store: SecretStore): Credentials {
  const clientId = store.get("client_id");
  const clientSecret = store.get("client_secret");
  const refreshToken = store.get("refresh_token");
  const missing = [
    !clientId && "client_id",
    !clientSecret && "client_secret",
    !refreshToken && "refresh_token",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `Identifiants Amazon Business absents du coffre sécurisé (${missing.join(", ")}). ` +
        "Lancez `npx amazon-business-mcp setup` dans un terminal pour les enregistrer.",
    );
  }
  return { clientId: clientId!, clientSecret: clientSecret!, refreshToken: refreshToken! };
}
