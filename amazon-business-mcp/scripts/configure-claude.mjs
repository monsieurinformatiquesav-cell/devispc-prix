#!/usr/bin/env node
// Ajoute (ou met à jour) le connecteur « amazon-business » dans la configuration de Claude Desktop / Cowork.
// Usage : node scripts/configure-claude.mjs <email-amazon-business> [--sandbox] [--config <chemin>]
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const configFlag = args.indexOf("--config");
const sandbox = args.includes("--sandbox");
const email = args.find((a, i) => !a.startsWith("--") && !(configFlag >= 0 && i === configFlag + 1));

if (!email || !email.includes("@")) {
  console.error("Indiquez l'e-mail de votre compte Amazon Business : node scripts/configure-claude.mjs vous@entreprise.fr");
  process.exit(1);
}

function defaultConfigPath() {
  if (platform() === "darwin") return join(homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
  if (platform() === "win32") return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  return join(homedir(), ".config", "Claude", "claude_desktop_config.json");
}

const configPath = configFlag >= 0 ? resolve(args[configFlag + 1]) : defaultConfigPath();
const serverPath = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js");
if (!existsSync(serverPath)) {
  console.error(`Serveur introuvable (${serverPath}). Lancez d'abord : npm run build`);
  process.exit(1);
}

let config = {};
if (existsSync(configPath)) {
  const raw = readFileSync(configPath, "utf8").trim();
  if (raw) {
    try {
      config = JSON.parse(raw);
    } catch {
      console.error(`Le fichier ${configPath} n'est pas un JSON valide : corrigez-le ou supprimez-le, puis relancez.`);
      process.exit(1);
    }
  }
  copyFileSync(configPath, `${configPath}.sauvegarde`);
} else {
  mkdirSync(dirname(configPath), { recursive: true });
}

config.mcpServers ??= {};
config.mcpServers["amazon-business"] = {
  command: process.execPath,
  args: [serverPath],
  env: {
    AB_USER_EMAIL: email,
    AB_STORE: "FR",
    AB_SANDBOX: sandbox ? "true" : "false",
    AB_ALLOW_ORDERS: "false",
  },
};
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
console.log(`✔ Connecteur « amazon-business » ajouté dans ${configPath}`);
console.log("  Redémarrez Claude Desktop pour qu'il apparaisse dans Cowork.");
