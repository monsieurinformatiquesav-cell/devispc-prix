# Demande d'accès aux API Amazon Business : réponses prêtes à copier

C'est la seule étape que personne ne peut faire à votre place : Amazon veut que ce soit le responsable de l'entreprise qui la demande, avec son compte et ses papiers.

## Coût

- Le connecteur est gratuit (code open source, licence Apache-2.0).
- Amazon ne publie aucun tarif pour les API Amazon Business (côté acheteur). Les frais d'API dont on a parlé en 2025-2026 visaient les API **vendeurs** (Selling Partner API), et Amazon les a abandonnés en mai 2026.
- Vous ne payez que vos achats, comme sur le site. Si Amazon annonçait un coût pendant la demande, arrêtez-vous là et prévenez Claude.

## Étape 1 : le questionnaire (10 à 15 minutes)

Lien : https://docs.business.amazon.com/docs/onboarding-overview, puis le bouton du questionnaire « Amazon Business API Onboarding ».

Le formulaire est en anglais. Réponses suggérées (adaptez le nom de l'entreprise) :

| Question (en substance) | Réponse à copier |
|---|---|
| Company name | *Nom de votre entreprise* |
| Company type / business model | Amazon Business customer building a private integration for its own purchasing |
| Who are your customers / who will use the app | Internal use only, for our own company's Amazon Business account. No third-party customers. |
| Regions / marketplaces | EU – France (business.amazon.fr) |
| Describe the experience you want to build | An internal assistant (AI connector) that lets our team search the Amazon Business catalog with our business prices, compare offers, review our order history and spend, download our invoices as PDF, and prepare carts and orders that a person validates before purchase. |
| APIs / capabilities needed | Product Search, Reporting (orders), Reconciliation and Document (invoices), Cart, Ordering (with trial mode for validation) |
| Expected volume | Low: a few hundred calls per day at most |
| Will you store customer data? | Only our own purchase data, on our own computers. Credentials are stored in the operating system's secure keychain. |

Rôles à demander si on vous les propose : **Business Product Catalog**, **Amazon Business Analytics**, **Business Purchase Reconciliation**, **Amazon Business Order Placement**.

## Étape 2 : après la réponse d'Amazon

Amazon envoie un e-mail. Il faudra alors :

1. Créer le compte **Solution Provider Portal** (SPP) avec votre compte Amazon Business.
2. Soumettre le profil développeur : pièce d'identité, justificatif de domicile, court appel vidéo. Choisir « Build applications » (pas « Offer services »).
3. Dans le SPP, créer une application de type **Production**. Pour tester tout de suite avec des données fictives, en créer aussi une de type **Sandbox**.
4. Autoriser l'application avec votre compte **administrateur** Amazon Business. Vous obtenez un **client ID**, un **client secret** et un **refresh token**.

## Étape 3 : brancher le connecteur

Lancez l'installateur (`installer-mac.command` sur Mac, `installer-windows.bat` sur Windows), répondez « o » quand il demande si vous avez les identifiants, et collez-les dans le terminal (pas dans le chat). Ils sont vérifiés auprès d'Amazon puis rangés dans le coffre sécurisé de l'ordinateur.

Redémarrez Claude Desktop et demandez : « Vérifie l'état de la connexion Amazon Business ».
