# Connecteur MCP Amazon Business (France)

Serveur MCP qui permet à Claude (Claude Cowork / Claude Desktop) de travailler avec un compte **Amazon Business** (acheteur professionnel, business.amazon.fr) via les **API officielles Amazon Business**. Pas de scraping, pas de cookies, pas de mot de passe : l'authentification passe par Login with Amazon (OAuth) et les identifiants sont rangés dans le coffre sécurisé du système.

> ⚠️ Rien ne fonctionne sur le vrai compte tant qu'Amazon n'a pas validé l'accès API et accordé les rôles (voir « Prérequis côté Amazon »).

## Ce que Claude peut faire

| Outil | Rôle | API officielle | Rôle Amazon requis |
|---|---|---|---|
| `etat_connexion` | Vérifie la configuration et l'authentification | Login with Amazon | aucun |
| `rechercher_produits` | Recherche avec vos prix pro (TTC et HT) | Product Search | Business Product Catalog |
| `details_produit` | Caractéristiques complètes d'un produit | Product Search | Business Product Catalog |
| `comparer_offres` | Toutes les offres d'un produit, triées par prix, tarifs dégressifs | Product Search | Business Product Catalog |
| `comparer_produits` | Jusqu'à 30 produits côte à côte | Product Search | Business Product Catalog |
| `lister_commandes` | Historique des commandes (366 jours max par requête) | Reporting v2025-06-09 | Amazon Business Analytics |
| `details_commande` | Articles d'une commande | Reporting v2025-06-09 | Amazon Business Analytics |
| `analyser_depenses` | Totaux par mois, catégorie, vendeur, marque ou produit | Reporting v2025-06-09 | Amazon Business Analytics |
| `lister_transactions` | Paiements et remboursements | Reconciliation | Business Purchase Reconciliation |
| `telecharger_facture` | Facture ou avoir PDF enregistré sur l'ordinateur | Document (GET_AB_INVOICE_PDF) | Business Purchase Reconciliation |
| `lister_paniers`, `voir_panier` | Consulter les paniers (synchronisés avec le site) | Cart | Order Placement + Product Catalog |
| `ajouter_au_panier`, `modifier_panier`, `estimer_total_panier` | Préparer un panier | Cart | Order Placement + Product Catalog |
| `vider_panier` | Vider un panier (sur demande explicite) | Cart | Order Placement + Product Catalog |
| `preparer_commande` | **Simulation** officielle (TrialMode) : prix, stock, taxes, livraison, sans commander | Ordering | Order Placement |
| `passer_commande` | Achat réel, **désactivé par défaut** | Ordering | Order Placement |

### Garde-fous sur les achats

1. Par défaut (`AB_ALLOW_ORDERS=false`), l'outil `passer_commande` **n'existe pas** : Claude peut seulement remplir un panier et simuler une commande. Vous validez vous-même sur business.amazon.fr.
2. Si vous activez `AB_ALLOW_ORDERS=true`, une commande réelle exige :
   - une simulation `preparer_commande` acceptée par Amazon il y a moins de 15 minutes (jeton à usage unique) ;
   - que vous écriviez vous-même **« JE CONFIRME LA COMMANDE »** ;
   - l'outil est marqué « destructif », donc Claude Cowork vous demande aussi l'autorisation avant de l'exécuter.
3. Le prix unitaire vu lors de la simulation peut être imposé (`prixUnitaireAttendu`) : Amazon refuse la ligne si le prix a changé.
4. Vous pouvez aussi ne pas demander le rôle « Order Placement » à Amazon : passer commande devient alors techniquement impossible (mais les paniers aussi).

## Prérequis côté Amazon (à faire par vous)

1. Remplir le questionnaire **Amazon Business API Onboarding** (10–15 min) depuis https://docs.business.amazon.com/docs/onboarding-overview. Décrire : intégration privée pour votre propre entreprise, région EU / France, besoins = recherche produits, rapports de commandes, rapprochement et factures, paniers, (éventuellement) commandes.
2. Après validation : créer le compte **Solution Provider Portal (SPP)** et soumettre le profil développeur (pièce d'identité, justificatif de domicile, appel vidéo ; la personne doit pouvoir engager l'entreprise).
3. Dans le SPP, créer une **application** (« app client ») et noter son **client ID** et **client secret** LWA.
4. Autoriser l'application sur votre compte Amazon Business avec un **compte administrateur** et récupérer le **refresh token** (ou un code d'autorisation, que `setup` sait échanger).
5. En attendant la validation, une application de type **Sandbox** permet de tester avec des données fictives (`--sandbox`).

## Installation rapide (recommandée)

1. Installez [Node.js](https://nodejs.org) LTS (20 ou plus récent) si ce n'est pas déjà fait.
2. Téléchargez ce dossier (sur GitHub : bouton **Code → Download ZIP**, puis décompressez).
3. Lancez l'installateur dans le dossier `amazon-business-mcp` :
   - **Mac** : double-cliquez sur `installer-mac.command` (si macOS bloque : clic droit → Ouvrir) ;
   - **Windows** : double-cliquez sur `installer-windows.bat`.
4. Il installe tout, ajoute le connecteur à Claude Desktop / Cowork (avec une sauvegarde de votre configuration), puis enregistre vos identifiants Amazon si vous les avez déjà.

Pour la demande d'accès chez Amazon, les réponses prêtes à copier sont dans [DEMANDE-ACCES-AMAZON.md](DEMANDE-ACCES-AMAZON.md).

## Installation manuelle

Prérequis : [Node.js](https://nodejs.org) 20 ou plus récent.

```bash
git clone https://github.com/monsieurinformatiquesav-cell/devispc-prix.git
cd devispc-prix/amazon-business-mcp
npm install
npm run build
```

### Enregistrer les identifiants (jamais dans le chat, jamais en clair)

```bash
node dist/index.js setup            # identifiants de production
node dist/index.js setup --sandbox  # identifiants sandbox
```

La commande demande client ID, client secret et refresh token (saisie masquée), les vérifie auprès de Login with Amazon puis les range dans le **Trousseau macOS** / **Gestionnaire d'identification Windows** / Secret Service (Linux), sous le service `amazon-business-mcp`. Aucun fichier ne contient ces secrets. Pour les effacer : `node dist/index.js forget`.

### Tester la connexion

```bash
AB_USER_EMAIL=votre-email@entreprise.fr node dist/index.js check
```

(sous Windows PowerShell : `$env:AB_USER_EMAIL="votre-email@entreprise.fr"; node dist/index.js check`)

La commande teste l'authentification puis Product Search, Reporting et Cart, et affiche OK ou l'erreur (un 403 signale un rôle non accordé par Amazon).

## Configuration dans Claude Cowork / Claude Desktop

Ouvrez le fichier de configuration de Claude Desktop (Réglages → Développeur → Modifier la configuration), ou directement :

- macOS : `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows : `%APPDATA%\Claude\claude_desktop_config.json`

et ajoutez (en adaptant le chemin) :

```json
{
  "mcpServers": {
    "amazon-business": {
      "command": "node",
      "args": ["/chemin/vers/devispc-prix/amazon-business-mcp/dist/index.js"],
      "env": {
        "AB_USER_EMAIL": "votre-email@entreprise.fr",
        "AB_STORE": "FR",
        "AB_SANDBOX": "false",
        "AB_ALLOW_ORDERS": "false"
      }
    }
  }
}
```

Redémarrez Claude Desktop. Les serveurs locaux déclarés ici sont proposés aux sessions Cowork. Vérifiez la présence du connecteur « amazon-business » dans la liste des outils, puis demandez à Claude : « Vérifie l'état de la connexion Amazon Business ».

Sous Windows, si `node` n'est pas trouvé, indiquez le chemin complet, par exemple `"command": "C:\\Program Files\\nodejs\\node.exe"`.

### Variables de configuration (aucune n'est secrète)

| Variable | Défaut | Rôle |
|---|---|---|
| `AB_USER_EMAIL` | — | E-mail de l'utilisateur Amazon Business (obligatoire pour recherche, paniers, commandes) |
| `AB_STORE` | `FR` | Boutique : FR, DE, ES, IT, UK |
| `AB_SANDBOX` | `false` | `true` = environnement sandbox (données fictives) et identifiants sandbox |
| `AB_ALLOW_ORDERS` | `false` | `true` = expose l'outil d'achat réel `passer_commande` |
| `AB_POSTAL_CODE` | — | Code postal de livraison pour des prix et délais exacts |
| `AB_GROUP_TAG` | — | Groupe d'achat, si votre compte en a plusieurs |
| `AB_INVOICE_DIR` | `~/Documents/Factures Amazon Business` | Dossier où sont enregistrées les factures PDF |

## Exemples de demandes à Claude

- « Cherche des cartouches HP 305 et compare les offres pour 10 unités. »
- « Montre-moi mes commandes de novembre. »
- « Analyse mes dépenses Amazon Business de 2026 par catégorie. »
- « Télécharge la facture de la commande 403-1234567-1234567. »
- « Prépare un panier avec 5 ramettes de papier A4 et 2 souris sans fil, puis simule la commande livrée à la mairie. »

## Limites connues

- L'accès dépend de la validation d'Amazon et des rôles accordés ; Amazon peut refuser certains rôles.
- La documentation ne précise pas encore si la Cart API est ouverte sur la France (elle accepte la valeur `FR`, mais les exemples sont aux US).
- Le sandbox ne répond qu'aux valeurs d'exemple de la documentation Amazon ; une erreur 400 y est normale avec d'autres valeurs.
- Ce code a été testé avec des réponses simulées reproduisant la documentation Amazon (`npm test`), pas encore contre le vrai service : le premier test réel se fera avec vos identifiants.

## Développement

```bash
npm test   # compile et lance les tests (réponses Amazon simulées)
```

Documentation officielle : https://docs.business.amazon.com
