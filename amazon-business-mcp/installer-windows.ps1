# Installation du connecteur Amazon Business pour Claude (Windows).
# Clic droit sur ce fichier > « Exécuter avec PowerShell », ou double-cliquez sur installer-windows.bat
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot
Write-Host "=== Installation du connecteur Amazon Business pour Claude ==="

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js n'est pas installé. Téléchargez la version LTS sur https://nodejs.org puis relancez ce fichier."
  Start-Process "https://nodejs.org/fr/download"
  Read-Host "Appuyez sur Entrée pour fermer"
  exit 1
}

Write-Host "1/4 Installation des dépendances..."
npm install --no-fund --no-audit --loglevel=error
if ($LASTEXITCODE -ne 0) { throw "npm install a échoué" }
Write-Host "2/4 Compilation..."
npm run build --silent
if ($LASTEXITCODE -ne 0) { throw "La compilation a échoué" }

$email = Read-Host "3/4 E-mail de votre compte Amazon Business"
node scripts/configure-claude.mjs $email
if ($LASTEXITCODE -ne 0) { throw "La configuration de Claude a échoué" }

Write-Host ""
Write-Host "4/4 Identifiants API Amazon (client ID, client secret, refresh token du Solution Provider Portal)."
$hasKeys = Read-Host "Les avez-vous déjà ? [o/N]"
if ($hasKeys -match '^[oOyY]') {
  node dist/index.js setup
  $env:AB_USER_EMAIL = $email
  node dist/index.js check
} else {
  Write-Host "Pas de problème. Quand Amazon vous les aura donnés, relancez ce fichier ou tapez :"
  Write-Host "  cd `"$PSScriptRoot`"; node dist/index.js setup"
}

Write-Host ""
Write-Host "Terminé. Redémarrez Claude Desktop, puis demandez à Claude : « Vérifie l'état de la connexion Amazon Business »."
Read-Host "Appuyez sur Entrée pour fermer"
