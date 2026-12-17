import { createInterface } from "node:readline";
import { AmazonBusinessClient, requestLwaToken } from "./client.js";
import { loadConfig } from "./config.js";
import { KeyringSecretStore, readCredentials, SECRET_NAMES } from "./secrets.js";

/** Lit une ligne au clavier sans l'afficher (saisie masquée). */
function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const write = (rl as any)._writeToOutput?.bind(rl);
      (rl as any)._writeToOutput = (s: string) => {
        if (s.includes(question)) write?.(s);
        else write?.("*".repeat(Math.min(s.length, 1)));
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

function sandboxFlag(args: string[]): boolean {
  return args.includes("--sandbox") || loadConfig().sandbox;
}

export async function setupCommand(args: string[]): Promise<void> {
  const sandbox = sandboxFlag(args);
  const store = new KeyringSecretStore(sandbox);
  console.log(`\nEnregistrement des identifiants Amazon Business ${sandbox ? "SANDBOX" : "PRODUCTION"} dans le coffre sécurisé du système.`);
  console.log("Ces valeurs viennent du Solution Provider Portal (SPP). Ne les collez jamais dans une conversation.\n");

  const clientId = await ask("Client ID (LWA) : ");
  const clientSecret = await ask("Client secret (LWA, saisie masquée) : ", true);
  const mode = await ask("Avez-vous (1) un refresh token, ou (2) un code d'autorisation OAuth à échanger ? [1/2] : ");

  let refreshToken: string;
  if (mode === "2") {
    const code = await ask("Code d'autorisation (spapi_oauth_code / code, valable 5 minutes, masqué) : ", true);
    const redirectUri = await ask("Redirect URI exactement comme déclaré dans le SPP : ");
    const token = await requestLwaToken({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    });
    if (!token.refresh_token) throw new Error("Amazon n'a pas renvoyé de refresh token.");
    refreshToken = token.refresh_token;
  } else {
    refreshToken = await ask("Refresh token (saisie masquée) : ", true);
  }

  if (!clientId || !clientSecret || !refreshToken) throw new Error("Une des valeurs est vide : rien n'a été enregistré.");

  // Vérifie les identifiants avant de les ranger.
  await requestLwaToken({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });

  store.set("client_id", clientId);
  store.set("client_secret", clientSecret);
  store.set("refresh_token", refreshToken);
  console.log("\n✔ Identifiants vérifiés auprès de Login with Amazon et enregistrés dans le coffre sécurisé.");
  console.log("  Lancez maintenant : npx amazon-business-mcp check" + (sandbox ? " --sandbox" : ""));
}

export async function checkCommand(args: string[]): Promise<void> {
  const sandbox = sandboxFlag(args);
  const cfg = { ...loadConfig(), sandbox };
  if (sandbox && !process.env.AB_BASE_URL) cfg.baseUrl = "https://sandbox.eu.business-api.amazon.com";
  const store = new KeyringSecretStore(sandbox);
  const client = new AmazonBusinessClient(cfg, () => readCredentials(store));

  console.log(`Mode : ${sandbox ? "sandbox" : "production"} · boutique ${cfg.store} · ${cfg.baseUrl}`);
  await client.getAccessToken();
  console.log("✔ Authentification Login with Amazon : OK");

  if (!cfg.userEmail) {
    console.log("⚠ AB_USER_EMAIL n'est pas défini : les tests de recherche produit sont ignorés.");
    return;
  }
  const probes: [string, () => Promise<unknown>][] = [
    [
      "Product Search (recherche « papier A4 »)",
      () =>
        client.request("GET", "/products/2020-08-26/products", {
          withUserEmail: true,
          query: { productRegion: cfg.store, locale: cfg.locale, keywords: "papier A4", facets: "OFFERS", pageSize: 1 },
        }),
    ],
    [
      "Reporting (commandes des 7 derniers jours)",
      () =>
        client.request("GET", "/reports/2025-06-09/orderReports", {
          query: {
            orderStartDate: new Date(Date.now() - 7 * 864e5).toISOString().replace(/\.\d{3}Z$/, "Z"),
            orderEndDate: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
            region: cfg.store,
          },
        }),
    ],
    ["Cart (liste des paniers)", () => client.request("GET", "/cart/2025-04-30/carts", { withUserEmail: true, query: { region: cfg.store } })],
  ];
  for (const [name, probe] of probes) {
    try {
      await probe();
      console.log(`✔ ${name} : OK`);
    } catch (err: any) {
      console.log(`✘ ${name} : ${err.message}`);
    }
  }
  if (sandbox) console.log("\nNote : le sandbox ne répond qu'aux valeurs d'exemple de la documentation Amazon ; une erreur 400 y est normale.");
}

export function forgetCommand(args: string[]): void {
  const store = new KeyringSecretStore(sandboxFlag(args));
  for (const name of SECRET_NAMES) store.delete(name);
  console.log("Identifiants supprimés du coffre sécurisé.");
}
