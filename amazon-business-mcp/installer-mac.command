#!/bin/bash
# Installation du connecteur Amazon Business pour Claude (macOS / Linux).
# Double-cliquez sur ce fichier (macOS) ou lancez : bash installer-mac.command
set -e
cd "$(dirname "$0")"
echo "=== Installation du connecteur Amazon Business pour Claude ==="

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js n'est pas installé. Téléchargez la version LTS sur https://nodejs.org puis relancez ce fichier."
  (command -v open >/dev/null && open "https://nodejs.org/fr/download") || true
  read -r -p "Appuyez sur Entrée pour fermer." _
  exit 1
fi

echo "1/4 Installation des dépendances…"
npm install --no-fund --no-audit --loglevel=error
echo "2/4 Compilation…"
npm run build --silent

echo
read -r -p "3/4 E-mail de votre compte Amazon Business : " EMAIL
node scripts/configure-claude.mjs "$EMAIL"

echo
echo "4/4 Identifiants API Amazon (client ID, client secret, refresh token du Solution Provider Portal)."
read -r -p "Les avez-vous déjà ? [o/N] " HAS_KEYS
if [[ "$HAS_KEYS" =~ ^[oOyY] ]]; then
  node dist/index.js setup
  AB_USER_EMAIL="$EMAIL" node dist/index.js check || true
else
  echo "Pas de problème. Quand Amazon vous les aura donnés, relancez ce fichier ou tapez :"
  echo "  cd \"$(pwd)\" && node dist/index.js setup"
fi

echo
echo "Terminé. Redémarrez Claude Desktop, puis demandez à Claude : « Vérifie l'état de la connexion Amazon Business »."
read -r -p "Appuyez sur Entrée pour fermer." _
