#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AmazonBusinessApi } from "./api.js";
import { AmazonBusinessClient, VERSION } from "./client.js";
import { loadConfig } from "./config.js";
import { KeyringSecretStore, readCredentials } from "./secrets.js";
import { checkCommand, forgetCommand, setupCommand } from "./setup.js";
import { createServer } from "./tools.js";

const HELP = `amazon-business-mcp ${VERSION}

Usage :
  amazon-business-mcp              Démarre le serveur MCP (stdio), lancé par Claude
  amazon-business-mcp setup        Enregistre client ID, secret et refresh token dans le coffre sécurisé
  amazon-business-mcp check        Teste l'authentification et les API
  amazon-business-mcp forget       Supprime les identifiants du coffre
  Ajoutez --sandbox pour travailler avec les identifiants et l'environnement sandbox.
`;

async function main() {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case "setup":
      return setupCommand(args);
    case "check":
      return checkCommand(args);
    case "forget":
      return forgetCommand(args);
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;
    case undefined:
      break;
    default:
      console.error(`Commande inconnue : ${command}\n\n${HELP}`);
      process.exit(1);
  }

  const config = loadConfig();
  const store = new KeyringSecretStore(config.sandbox);
  const client = new AmazonBusinessClient(config, () => readCredentials(store));
  const server = createServer(new AmazonBusinessApi(client));
  await server.connect(new StdioServerTransport());
  console.error(`amazon-business-mcp ${VERSION} prêt (${config.store}, ${config.sandbox ? "sandbox" : "production"})`);
}

main().catch((err) => {
  console.error(err?.message ?? err);
  process.exit(1);
});
