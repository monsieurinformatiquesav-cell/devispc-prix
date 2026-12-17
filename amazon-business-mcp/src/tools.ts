import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AmazonBusinessApi } from "./api.js";
import { VERSION } from "./client.js";
import {
  analyzeSpend,
  clean,
  money,
  summarizeLineItem,
  summarizeOffer,
  summarizeOrder,
  summarizeProduct,
  toIsoDate,
  type GroupBy,
} from "./format.js";
import { extractPdfs } from "./invoice.js";
import { buildPlaceOrderBody, CONFIRMATION_PHRASE, newExternalId, OrderGuard, type OrderDraft } from "./orders.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (data: unknown): ToolResult => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
});

async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (err: any) {
    return { content: [{ type: "text", text: `Erreur : ${err?.message ?? String(err)}` }], isError: true };
  }
}

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

const dateSchema = z.string().describe("Date au format AAAA-MM-JJ");

const addressSchema = z.object({
  fullName: z.string().describe("Nom complet du destinataire"),
  phoneNumber: z.string(),
  companyName: z.string().optional(),
  addressLine1: z.string(),
  addressLine2: z.string().optional(),
  city: z.string(),
  stateOrRegion: z.string().describe("Région ou département (ex. Île-de-France)"),
  postalCode: z.string(),
  countryCode: z.string().length(2).default("FR"),
});

export interface ServerOptions {
  sleep?: (ms: number) => Promise<void>;
  guard?: OrderGuard;
}

export function createServer(api: AmazonBusinessApi, options: ServerOptions = {}): McpServer {
  const cfg = api.client.config;
  const guard = options.guard ?? new OrderGuard();
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  const server = new McpServer(
    { name: "amazon-business", version: VERSION },
    {
      instructions:
        `Connecteur Amazon Business (${cfg.store}${cfg.sandbox ? ", mode SANDBOX : données fictives" : ""}). ` +
        "Ne passez jamais de commande sans que l'utilisateur ait vu le récapitulatif de preparer_commande " +
        `et écrit lui-même « ${CONFIRMATION_PHRASE} ».`,
    },
  );

  async function collectPages<T>(fetchPage: (token?: string) => Promise<any>, key: string, maxPages: number) {
    const items: T[] = [];
    let token: string | undefined;
    let pages = 0;
    do {
      const res = await fetchPage(token);
      items.push(...((res?.[key] as T[]) ?? []));
      token = res?.nextPageToken || undefined;
      pages++;
    } while (token && pages < maxPages);
    return { items, truncated: Boolean(token) };
  }

  async function resolveCartId(cartId?: string): Promise<string> {
    if (cartId) return cartId;
    const res: any = await api.listCarts();
    const first = res?.carts?.[0];
    const id = first?.cartId ?? first?.id;
    if (!id) throw new Error("Aucun panier trouvé sur le compte Amazon Business.");
    return id;
  }

  // ---------------------------------------------------------------- Connexion

  server.registerTool(
    "etat_connexion",
    {
      title: "État de la connexion Amazon Business",
      description: "Vérifie la configuration et l'authentification auprès d'Amazon Business (sans rien modifier).",
      inputSchema: {},
      annotations: READ,
    },
    () =>
      run(async () => {
        await api.client.getAccessToken();
        return {
          authentification: "OK (jeton d'accès Login with Amazon obtenu)",
          boutique: cfg.store,
          mode: cfg.sandbox ? "sandbox (données fictives)" : "production",
          utilisateur: cfg.userEmail || "AB_USER_EMAIL non configuré",
          commandesReellesAutorisees: cfg.allowOrders,
          dossierFactures: cfg.invoiceDir,
          note: "Chaque API nécessite aussi le rôle correspondant accordé par Amazon ; une erreur 403 indique un rôle manquant.",
        };
      }),
  );

  // ---------------------------------------------------------------- Catalogue

  server.registerTool(
    "rechercher_produits",
    {
      title: "Rechercher des produits",
      description:
        "Recherche des produits dans le catalogue Amazon Business avec vos prix professionnels. Renvoie ASIN, titre, meilleure offre (prix TTC et HT, vendeur, offerId).",
      inputSchema: {
        motsCles: z.string().optional().describe("Mots-clés de recherche"),
        ean: z.string().optional().describe("Code EAN exact"),
        referenceFabricant: z.string().optional().describe("Référence fabricant (part number)"),
        prixMin: z.number().int().min(0).optional().describe("Prix minimum (unités entières)"),
        prixMax: z.number().int().min(0).optional(),
        primeUniquement: z.boolean().optional(),
        enStockUniquement: z.boolean().optional().default(true),
        quantite: z.number().int().min(1).optional().describe("Quantité envisagée (tarifs dégressifs)"),
        page: z.number().int().min(0).max(13).optional().default(0),
        parPage: z.number().int().min(1).max(24).optional().default(10),
      },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        if (!a.motsCles && !a.ean && !a.referenceFabricant) throw new Error("Indiquez des mots-clés, un EAN ou une référence fabricant.");
        const res: any = await api.searchProducts({
          keywords: a.motsCles,
          ean: a.ean,
          partNumber: a.referenceFabricant,
          minPrice: a.prixMin,
          maxPrice: a.prixMax,
          primeEligible: a.primeUniquement,
          availability: a.enStockUniquement === false ? "IncludeOutOfStock" : "InStockOnly",
          quantity: a.quantite,
          pageNumber: a.page,
          pageSize: a.parPage,
        });
        return {
          resultatsTotaux: res?.matchingProductCount,
          pages: res?.numberOfPages,
          page: a.page,
          produits: (res?.products ?? []).map((p: any) => summarizeProduct(p)),
        };
      }),
  );

  server.registerTool(
    "details_produit",
    {
      title: "Caractéristiques d'un produit",
      description: "Fiche complète d'un produit (caractéristiques, description, détails techniques, offres) à partir de son ASIN.",
      inputSchema: { asin: z.string(), quantite: z.number().int().min(1).optional() },
      annotations: READ,
    },
    (a) => run(async () => summarizeProduct(await api.getProduct(a.asin, a.quantite), true)),
  );

  server.registerTool(
    "comparer_offres",
    {
      title: "Comparer les offres d'un produit",
      description:
        "Liste toutes les offres (vendeurs) d'un même produit, triées par prix, avec tarifs dégressifs et délais. L'offerId sert pour le panier ou la commande.",
      inputSchema: {
        asin: z.string(),
        quantite: z.number().int().min(1).optional(),
        filtres: z.array(z.string()).optional().describe("Filtres Amazon, ex. [\"NEW\", \"PRIME\"]"),
      },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const res: any = await api.getOffers(a.asin, { filterIds: a.filtres, quantity: a.quantite });
        const offers = (res?.offers ?? []).map(summarizeOffer);
        offers.sort((x: any, y: any) => (x.montant ?? Infinity) - (y.montant ?? Infinity));
        return {
          asin: a.asin,
          nbOffres: res?.offerCount ?? offers.length,
          offreMiseEnAvant: summarizeOffer(res?.featuredOffer),
          offres: offers,
        };
      }),
  );

  server.registerTool(
    "comparer_produits",
    {
      title: "Comparer plusieurs produits",
      description: "Compare jusqu'à 30 produits (ASIN) côte à côte : titre, marque, meilleur prix TTC/HT, vendeur, disponibilité.",
      inputSchema: { asins: z.array(z.string()).min(2).max(30), quantite: z.number().int().min(1).optional() },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const res: any = await api.getProductsByAsins(a.asins, a.quantite);
        const products = (res?.products ?? []).map((p: any) => summarizeProduct(p));
        products.sort(
          (x: any, y: any) => (x.meilleureOffre?.montant ?? Infinity) - (y.meilleureOffre?.montant ?? Infinity),
        );
        return clean({ produits: products, introuvables: res?.productsNotFound ?? res?.notFoundAsins });
      }),
  );

  // ---------------------------------------------------------------- Commandes et dépenses

  const yearAgo = () => new Date(Date.now() - 365 * 24 * 3600 * 1000);

  server.registerTool(
    "lister_commandes",
    {
      title: "Consulter mes commandes",
      description: "Historique des commandes Amazon Business sur une période (366 jours maximum) : date, statut, montants, acheteur.",
      inputSchema: {
        debut: dateSchema.optional().describe("Début (AAAA-MM-JJ), défaut : il y a 30 jours"),
        fin: dateSchema.optional().describe("Fin (AAAA-MM-JJ), défaut : aujourd'hui"),
        statuts: z
          .array(z.enum(["PENDING_APPROVAL", "PAYMENT_CONFIRMED", "PENDING_FULFILLMENT", "PENDING", "CANCELLED", "CLOSED"]))
          .optional(),
        maxPages: z.number().int().min(1).max(20).optional().default(5),
      },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const start = toIsoDate(a.debut, new Date(Date.now() - 30 * 24 * 3600 * 1000));
        const end = toIsoDate(a.fin, new Date(), true);
        const { items, truncated } = await collectPages(
          (token) => api.getOrderReports({ start, end, statuses: a.statuts, nextPageToken: token }),
          "ordersReport",
          a.maxPages ?? 5,
        );
        return clean({
          periode: { debut: start, fin: end },
          nbCommandes: items.length,
          resultatsTronques: truncated || undefined,
          commandes: items.map(summarizeOrder),
        });
      }),
  );

  server.registerTool(
    "details_commande",
    {
      title: "Détail d'une commande",
      description: "Articles d'une ou plusieurs commandes (ASIN, titre, quantité, prix, vendeur). Indiquez une période qui contient la date de commande.",
      inputSchema: {
        commandes: z.array(z.string()).min(1).max(30).describe("Numéros de commande Amazon"),
        debut: dateSchema.optional().describe("Défaut : il y a 365 jours"),
        fin: dateSchema.optional(),
      },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const start = toIsoDate(a.debut, yearAgo());
        const end = toIsoDate(a.fin, new Date(), true);
        const { items } = await collectPages(
          (token) => api.getOrderLineItemReports({ start, end, orderIds: a.commandes, nextPageToken: token }),
          "orderLineItemsReport",
          10,
        );
        return { lignes: items.map(summarizeLineItem) };
      }),
  );

  server.registerTool(
    "analyser_depenses",
    {
      title: "Analyser mes dépenses",
      description: "Totalise les achats sur une période et les répartit par mois, catégorie, vendeur, marque ou produit.",
      inputSchema: {
        debut: dateSchema.optional().describe("Défaut : il y a 365 jours"),
        fin: dateSchema.optional(),
        regroupement: z.enum(["mois", "categorie", "vendeur", "marque", "produit"]).default("mois"),
        maxPages: z.number().int().min(1).max(50).optional().default(20),
      },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const start = toIsoDate(a.debut, yearAgo());
        const end = toIsoDate(a.fin, new Date(), true);
        const { items, truncated } = await collectPages(
          (token) => api.getOrderLineItemReports({ start, end, nextPageToken: token }),
          "orderLineItemsReport",
          a.maxPages ?? 20,
        );
        return clean({
          periode: { debut: start, fin: end },
          ...analyzeSpend(items, a.regroupement as GroupBy),
          resultatsTronques: truncated ? "Oui : augmentez maxPages ou réduisez la période." : undefined,
        });
      }),
  );

  server.registerTool(
    "lister_transactions",
    {
      title: "Transactions de paiement",
      description:
        "Transactions de paiement (débits, remboursements) avec les identifiants de commande, de ligne et d'expédition nécessaires pour télécharger les factures.",
      inputSchema: { debut: dateSchema.optional().describe("Défaut : il y a 30 jours"), fin: dateSchema.optional(), maxPages: z.number().int().min(1).max(20).optional().default(5) },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const start = toIsoDate(a.debut, new Date(Date.now() - 30 * 24 * 3600 * 1000));
        const end = toIsoDate(a.fin, new Date(), true);
        const { items, truncated } = await collectPages(
          (token) => api.getTransactions({ start, end, nextPageToken: token }),
          "transactions",
          a.maxPages ?? 5,
        );
        return clean({
          nbTransactions: items.length,
          resultatsTronques: truncated || undefined,
          transactions: items.map((t: any) =>
            clean({
              transaction: t.transactionId,
              date: t.transactionDate,
              type: t.transactionType,
              montant: money(t.amount),
              devise: t.amount?.currencyCode,
              moyenPaiement: [t.paymentInstrumentType, t.paymentInstrumentLast4Digits].filter(Boolean).join(" ****"),
              acheteur: t.buyer?.name ?? t.buyer?.email,
              lignes: (t.transactionLineItems ?? []).map((l: any) =>
                clean({
                  commande: l.orderId,
                  ligneCommande: l.orderLineItemId,
                  expedition: l.shipmentId,
                  asin: l.asin,
                  titre: l.productTitle ?? l.title,
                  quantite: l.itemQuantity ?? l.quantity,
                  montant: money(l.itemNetTotal ?? l.amount),
                }),
              ),
            }),
          ),
        });
      }),
  );

  server.registerTool(
    "telecharger_facture",
    {
      title: "Télécharger une facture PDF",
      description:
        "Télécharge la facture (ou l'avoir) PDF d'une commande et l'enregistre dans le dossier des factures sur l'ordinateur. En Europe, le numéro de commande suffit.",
      inputSchema: {
        commande: z.string().describe("Numéro de commande Amazon"),
        ligneCommande: z.string().optional().describe("orderLineItemId (voir lister_transactions)"),
        expedition: z.string().optional().describe("shipmentId (voir lister_transactions)"),
        type: z.enum(["Invoice", "Credits"]).default("Invoice").describe("Invoice = facture, Credits = avoir"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const options: Record<string, string> = { orderId: a.commande, documentType: a.type ?? "Invoice" };
        if (a.ligneCommande) options.orderLineItemId = a.ligneCommande;
        if (a.expedition) options.shipmentId = a.expedition;
        const { reportId } = await api.createInvoiceReport(options);

        let report: { processingStatus: string; reportDocumentId?: string } | undefined;
        for (let i = 0; i < 30; i++) {
          report = await api.getReport(reportId);
          if (["DONE", "CANCELLED", "FATAL"].includes(report.processingStatus)) break;
          await sleep(2000);
        }
        if (report?.processingStatus !== "DONE" || !report.reportDocumentId) {
          throw new Error(`La facture n'a pas pu être générée (statut : ${report?.processingStatus ?? "inconnu"}).`);
        }
        const doc = await api.getReportDocument(report.reportDocumentId);
        const pdfs = extractPdfs(await api.client.download(doc.url), `facture-${a.commande}.pdf`);
        if (pdfs.length === 0) throw new Error("Le document reçu ne contient aucun PDF.");

        await mkdir(cfg.invoiceDir, { recursive: true });
        const saved: string[] = [];
        for (const [i, pdf] of pdfs.entries()) {
          const suffix = pdfs.length > 1 ? `-${i + 1}` : "";
          const prefix = a.type === "Credits" ? "avoir" : "facture";
          const path = join(cfg.invoiceDir, `${prefix}-${a.commande}${suffix}.pdf`.replace(/[^\w.\-]/g, "_"));
          await writeFile(path, pdf.data);
          saved.push(path);
        }
        return { fichiers: saved };
      }),
  );

  // ---------------------------------------------------------------- Paniers

  server.registerTool(
    "lister_paniers",
    {
      title: "Lister mes paniers",
      description: "Liste les paniers Amazon Business du compte (synchronisés avec le site).",
      inputSchema: {},
      annotations: READ,
    },
    () => run(() => api.listCarts()),
  );

  server.registerTool(
    "voir_panier",
    {
      title: "Voir un panier",
      description: "Contenu d'un panier (articles, quantités, prix). Sans identifiant, prend le premier panier.",
      inputSchema: { panier: z.string().optional().describe("cartId") },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const id = await resolveCartId(a.panier);
        const [cart, items] = await Promise.all([api.getCart(id), api.getCartItems(id)]);
        return { panier: cart, articles: items };
      }),
  );

  server.registerTool(
    "ajouter_au_panier",
    {
      title: "Préparer un panier",
      description:
        "Ajoute des articles au panier Amazon Business (aucun achat). L'offerId vient de rechercher_produits ou comparer_offres. L'utilisateur pourra relire le panier sur le site.",
      inputSchema: {
        panier: z.string().optional().describe("cartId ; défaut : premier panier"),
        articles: z
          .array(z.object({ asin: z.string(), offerId: z.string(), quantite: z.number().int().min(1) }))
          .min(1)
          .max(50),
      },
      annotations: WRITE,
    },
    (a) =>
      run(async () => {
        const id = await resolveCartId(a.panier);
        const res = await api.addCartItems(
          id,
          a.articles.map((x) => ({ asin: x.asin, offerId: x.offerId, quantity: x.quantite, externalId: newExternalId("claude") })),
        );
        return { panier: id, resultat: res };
      }),
  );

  server.registerTool(
    "modifier_panier",
    {
      title: "Modifier les quantités du panier",
      description: "Change la quantité d'articles déjà dans le panier (itemId fourni par voir_panier).",
      inputSchema: {
        panier: z.string().optional(),
        articles: z.array(z.object({ itemId: z.string(), quantite: z.number().int().min(1) })).min(1),
      },
      annotations: WRITE,
    },
    (a) =>
      run(async () => {
        const id = await resolveCartId(a.panier);
        return api.modifyCartItems(id, a.articles.map((x) => ({ itemId: x.itemId, quantity: x.quantite })));
      }),
  );

  server.registerTool(
    "vider_panier",
    {
      title: "Vider un panier",
      description: "Retire TOUS les articles d'un panier. À n'utiliser que si l'utilisateur l'a demandé explicitement.",
      inputSchema: { panier: z.string().describe("cartId (obligatoire)") },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        await api.clearCart(a.panier);
        return `Panier ${a.panier} vidé.`;
      }),
  );

  server.registerTool(
    "estimer_total_panier",
    {
      title: "Estimer le total du panier",
      description: "Estime le coût total d'un panier (articles, livraison, taxes) pour une adresse de livraison.",
      inputSchema: { panier: z.string().optional(), adresse: addressSchema },
      annotations: READ,
    },
    (a) =>
      run(async () => {
        const id = await resolveCartId(a.panier);
        return api.estimateCartTotal(id, { addressType: "PhysicalAddress", ...(a.adresse as any) });
      }),
  );

  // ---------------------------------------------------------------- Commandes (simulation puis validation)

  server.registerTool(
    "preparer_commande",
    {
      title: "Préparer une commande pour validation",
      description:
        "Simule une commande avec le mode d'essai officiel (TrialMode) : Amazon vérifie prix, stock, livraison et taxes SANS passer de commande. " +
        "Renvoie un récapitulatif à montrer à l'utilisateur et un jeton de validation valable 15 minutes.",
      inputSchema: {
        articles: z
          .array(
            z.object({
              asin: z.string(),
              offerId: z.string().optional(),
              quantite: z.number().int().min(1),
              prixUnitaireAttendu: z.number().optional().describe("Prix TTC vu par l'utilisateur ; la ligne est refusée s'il a changé"),
            }),
          )
          .min(1)
          .max(50),
        adresse: addressSchema,
        bonDeCommande: z.string().optional().describe("Numéro de bon de commande interne"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    (a) =>
      run(async () => {
        const draft: OrderDraft = {
          lines: a.articles.map((x) => ({ asin: x.asin, offerId: x.offerId, quantity: x.quantite, expectedUnitPrice: x.prixUnitaireAttendu })),
          address: a.adresse as OrderDraft["address"],
          purchaseOrderNumber: a.bonDeCommande,
        };
        const res: any = await api.placeOrder(buildPlaceOrderBody(cfg, draft, newExternalId("essai"), true));
        const lines = res?.lineItems ?? [];
        const rejected = lines.flatMap((l: any) => l.rejectedItems ?? []);
        const accepted = rejected.length === 0 && !(res?.rejectionArtifacts?.length > 0);
        const token = accepted ? guard.register(draft) : undefined;
        return clean({
          simulation: "Aucune commande n'a été passée (mode d'essai Amazon).",
          acceptee: accepted,
          recapitulatif: res,
          jetonValidation: token,
          etapeSuivante: !accepted
            ? "Corrigez les lignes refusées puis relancez la simulation."
            : cfg.allowOrders
              ? `Montrez ce récapitulatif à l'utilisateur. Pour commander réellement, il doit écrire « ${CONFIRMATION_PHRASE} » ; appelez alors passer_commande avec ce jeton.`
              : "Le passage de commande réelle est désactivé (AB_ALLOW_ORDERS=false). L'utilisateur peut ajouter ces articles au panier et valider lui-même sur le site.",
        });
      }),
  );

  if (cfg.allowOrders) {
    server.registerTool(
      "passer_commande",
      {
        title: "Passer la commande (achat réel)",
        description:
          "ACHAT RÉEL ET PAYANT. Passe une commande déjà simulée avec preparer_commande. " +
          `N'appelez cet outil que si l'utilisateur a écrit lui-même « ${CONFIRMATION_PHRASE} » après avoir vu le récapitulatif.`,
        inputSchema: {
          jetonValidation: z.string(),
          confirmation: z.string().describe(`Phrase tapée par l'utilisateur, exactement « ${CONFIRMATION_PHRASE} »`),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      },
      (a) =>
        run(async () => {
          const draft = guard.consume(a.jetonValidation, a.confirmation);
          const res = await api.placeOrder(buildPlaceOrderBody(cfg, draft, newExternalId("cmd"), false));
          return { commande: "envoyée à Amazon Business", resultat: res };
        }),
    );
  }

  return server;
}
