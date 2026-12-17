import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { gzipSync, zipSync } from "fflate";
import { AmazonBusinessApi } from "../src/api.js";
import { AmazonBusinessClient } from "../src/client.js";
import { loadConfig } from "../src/config.js";
import { CONFIRMATION_PHRASE } from "../src/orders.js";
import { createServer } from "../src/tools.js";

type Call = { url: URL; method: string; headers: Record<string, string>; body?: any };
type Handler = (call: Call) => { status?: number; json?: unknown; bytes?: Uint8Array } | undefined;

function fakeAmazon(handler: Handler) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const call: Call = {
      url,
      method: init.method ?? "GET",
      headers: Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])),
      body: init.body && url.host !== "api.amazon.com" ? JSON.parse(init.body) : init.body,
    };
    calls.push(call);
    if (url.host === "api.amazon.com") {
      return new Response(JSON.stringify({ access_token: "Atza|test", expires_in: 3600 }), { status: 200 });
    }
    const r = handler(call) ?? { status: 404, json: { errors: [{ code: "NotFound", message: url.pathname }] } };
    if (r.bytes) return new Response(Buffer.from(r.bytes), { status: r.status ?? 200 });
    return new Response(r.json === undefined ? "" : JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

async function connect(handler: Handler, env: Record<string, string> = {}) {
  const config = loadConfig({ AB_USER_EMAIL: "achats@example.fr", AB_INVOICE_DIR: mkdtempSync(join(tmpdir(), "abmcp-")), ...env });
  const amazon = fakeAmazon(handler);
  const client = new AmazonBusinessClient(
    config,
    () => ({ clientId: "id", clientSecret: "secret", refreshToken: "Atzr|refresh" }),
    amazon.fetchImpl,
    async () => {},
  );
  const server = createServer(new AmazonBusinessApi(client), { sleep: async () => {} });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res: any = await mcp.callTool({ name, arguments: args });
    const text = res.content[0].text as string;
    let data: any = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return { isError: Boolean(res.isError), data, text };
  };
  return { mcp, call, calls: amazon.calls, config };
}

const offer = (amount: number, offerId: string, seller: string) => ({
  offerId,
  price: { value: { amount, currencyCode: "EUR" }, formattedPrice: `${amount} €` },
  taxExclusivePrice: { formattedPrice: `${(amount / 1.2).toFixed(2)} € HT` },
  merchant: { name: seller },
  availability: "IN_STOCK",
});

test("expose les outils attendus, sans l'outil d'achat réel par défaut", async () => {
  const { mcp } = await connect(() => undefined);
  const names = (await mcp.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "ajouter_au_panier",
    "analyser_depenses",
    "comparer_offres",
    "comparer_produits",
    "details_commande",
    "details_produit",
    "estimer_total_panier",
    "etat_connexion",
    "lister_commandes",
    "lister_paniers",
    "lister_transactions",
    "modifier_panier",
    "preparer_commande",
    "rechercher_produits",
    "telecharger_facture",
    "vider_panier",
    "voir_panier",
  ]);
  const withOrders = await connect(() => undefined, { AB_ALLOW_ORDERS: "true" });
  const tools = (await withOrders.mcp.listTools()).tools;
  const order = tools.find((t) => t.name === "passer_commande");
  assert.ok(order);
  assert.equal(order.annotations?.destructiveHint, true);
});

test("rechercher_produits interroge Product Search en France avec les bons en-têtes", async () => {
  const { call, calls } = await connect(({ url }) =>
    url.pathname === "/products/2020-08-26/products"
      ? {
          json: {
            matchingProductCount: 2,
            numberOfPages: 1,
            products: [
              { asin: "B000PAPIER", title: "Papier A4 500 feuilles", url: "https://www.amazon.fr/dp/B000PAPIER", includedDataTypes: { OFFERS: [offer(4.99, "OFR1", "Vendeur A")] } },
            ],
          },
        }
      : undefined,
  );
  const res = await call("rechercher_produits", { motsCles: "papier A4", quantite: 10 });
  assert.equal(res.isError, false, res.text);
  assert.equal(res.data.produits[0].asin, "B000PAPIER");
  assert.equal(res.data.produits[0].meilleureOffre.offerId, "OFR1");
  assert.equal(res.data.produits[0].meilleureOffre.montant, 4.99);

  const api = calls.find((c) => c.url.host === "eu.business-api.amazon.com")!;
  assert.equal(api.url.searchParams.get("productRegion"), "FR");
  assert.equal(api.url.searchParams.get("locale"), "fr_FR");
  assert.equal(api.url.searchParams.get("keywords"), "papier A4");
  assert.equal(api.url.searchParams.get("facets"), "OFFERS,IMAGES");
  assert.equal(api.url.searchParams.get("availability"), "InStockOnly");
  assert.equal(api.headers["x-amz-access-token"], "Atza|test");
  assert.equal(api.headers["x-amz-user-email"], "achats@example.fr");
  assert.match(api.headers["x-amz-date"], /^\d{8}T\d{6}Z$/);
});

test("le jeton LWA est mis en cache et les 429 sont réessayés", async () => {
  let n = 0;
  const { call, calls } = await connect(({ url }) => {
    if (!url.pathname.endsWith("/offers")) return undefined;
    n++;
    return n === 1 ? { status: 429, json: { errors: [{ code: "QuotaExceeded" }] } } : { json: { offers: [offer(12, "B", "Y"), offer(9.5, "A", "X")] } };
  });
  const res = await call("comparer_offres", { asin: "B0TEST" });
  assert.equal(res.isError, false, res.text);
  assert.deepEqual(res.data.offres.map((o: any) => o.offerId), ["A", "B"]);
  await call("comparer_offres", { asin: "B0TEST" });
  assert.equal(calls.filter((c) => c.url.host === "api.amazon.com").length, 1);
  const tokenCall = calls.find((c) => c.url.host === "api.amazon.com")!;
  assert.match(String(tokenCall.body), /grant_type=refresh_token/);
});

test("une erreur 403 est expliquée (rôle manquant)", async () => {
  const { call } = await connect(() => ({ status: 403, json: { errors: [{ code: "Unauthorized", message: "Access denied" }] } }));
  const res = await call("lister_paniers");
  assert.equal(res.isError, true);
  assert.match(res.text, /rôle API/);
});

test("analyser_depenses agrège les lignes de commande par catégorie, sur plusieurs pages", async () => {
  const line = (orderId: string, cat: string, total: number) => ({
    orderMetadata: { orderId, orderDate: "2026-11-05T10:00:00Z" },
    orderLineItemId: `${orderId}-1`,
    productDetails: { asin: "B0", title: "x", productCategory: cat, brandName: "M" },
    quantity: 1,
    charges: [{ type: "NET_TOTAL", amount: { amount: total, currencyCode: "EUR" } }],
  });
  const { call, calls } = await connect(({ url }) => {
    if (url.pathname !== "/reports/2025-06-09/orderLineItemReports") return undefined;
    return url.searchParams.get("nextPageToken")
      ? { json: { orderLineItemsReport: [line("O3", "Informatique", 300)] } }
      : { json: { orderLineItemsReport: [line("O1", "Bureau", 50), line("O2", "Informatique", 100)], nextPageToken: "p2" } };
  });
  const res = await call("analyser_depenses", { debut: "2026-01-01", fin: "2026-12-01", regroupement: "categorie" });
  assert.equal(res.isError, false, res.text);
  assert.equal(res.data.totalDepense, 450);
  assert.equal(res.data.nbCommandes, 3);
  assert.equal(res.data.repartition[0].categorie, "Informatique");
  assert.equal(res.data.repartition[0].total, 400);
  const first = calls.find((c) => c.url.pathname.endsWith("orderLineItemReports"))!;
  assert.equal(first.url.searchParams.get("orderStartDate"), "2026-01-01T00:00:00Z");
  assert.equal(first.url.searchParams.get("region"), "FR");
});

test("telecharger_facture génère, décompresse (gzip + zip) et enregistre le PDF", async () => {
  const pdf = new TextEncoder().encode("%PDF-1.7\nfacture de test\n%%EOF");
  const packed = gzipSync(zipSync({ "invoice.pdf": pdf }));
  let polls = 0;
  const { call, calls, config } = await connect(({ url, method }) => {
    if (method === "POST" && url.pathname === "/reports/2021-09-30/reports") return { json: { reportId: "R1" } };
    if (url.pathname === "/reports/2021-09-30/reports/R1")
      return { json: ++polls < 2 ? { processingStatus: "IN_PROGRESS" } : { processingStatus: "DONE", reportDocumentId: "D1" } };
    if (url.pathname === "/reports/2021-09-30/documents/D1") return { json: { url: "https://s3.example.com/doc", compressionAlgorithm: "GZIP" } };
    if (url.host === "s3.example.com") return { bytes: packed };
    return undefined;
  });
  const res = await call("telecharger_facture", { commande: "403-1234567-1234567" });
  assert.equal(res.isError, false, res.text);
  const create = calls.find((c) => c.method === "POST" && c.url.pathname === "/reports/2021-09-30/reports")!;
  assert.deepEqual(create.body, {
    reportType: "GET_AB_INVOICE_PDF",
    marketplaceIds: ["A13V1IB3VIYZZH"],
    reportOptions: { orderId: "403-1234567-1234567", documentType: "Invoice" },
  });
  assert.deepEqual(readdirSync(config.invoiceDir), ["facture-403-1234567-1234567.pdf"]);
  assert.equal(readFileSync(res.data.fichiers[0], "utf8"), "%PDF-1.7\nfacture de test\n%%EOF");
});

test("ajouter_au_panier utilise le premier panier et l'API Cart", async () => {
  const { call, calls } = await connect(({ url, method }) => {
    if (method === "GET" && url.pathname === "/cart/2025-04-30/carts") return { json: { carts: [{ cartId: "C1" }] } };
    if (method === "POST" && url.pathname === "/cart/2025-04-30/carts/C1/items") return { json: { acceptedItems: [{ itemId: "I1" }] } };
    return undefined;
  });
  const res = await call("ajouter_au_panier", { articles: [{ asin: "B0", offerId: "OFR", quantite: 3 }] });
  assert.equal(res.isError, false, res.text);
  const add = calls.find((c) => c.method === "POST" && c.url.host === "eu.business-api.amazon.com")!;
  assert.equal(add.url.searchParams.get("region"), "FR");
  assert.equal(add.body.items[0].productIdentifier, "B0");
  assert.equal(add.body.items[0].buyingOptionIdentifier, "OFR");
  assert.equal(add.body.items[0].quantity, 3);
  assert.ok(add.body.items[0].externalId);
});

const address = {
  fullName: "Service Achats",
  phoneNumber: "0100000000",
  addressLine1: "1 rue de la Mairie",
  city: "Paris",
  stateOrRegion: "Île-de-France",
  postalCode: "75001",
  countryCode: "FR",
};

test("preparer_commande ne fait qu'une simulation TrialMode", async () => {
  const { call, calls } = await connect(({ url }) =>
    url.pathname === "/ordering/2022-10-30/orders" ? { json: { lineItems: [{ acceptedItems: [{ quantity: 2 }] }] } } : undefined,
  );
  const res = await call("preparer_commande", { articles: [{ asin: "B0", offerId: "OFR", quantite: 2, prixUnitaireAttendu: 4.99 }], adresse: address });
  assert.equal(res.isError, false, res.text);
  assert.equal(res.data.acceptee, true);
  assert.ok(res.data.jetonValidation);
  assert.match(res.data.etapeSuivante, /désactivé/);
  const body = calls.find((c) => c.url.pathname === "/ordering/2022-10-30/orders")!.body;
  assert.ok(body.attributes.some((a: any) => a.attributeType === "TrialMode"));
  assert.deepEqual(body.attributes.find((a: any) => a.attributeType === "Region"), { attributeType: "Region", region: "FR" });
  assert.deepEqual(body.lineItems[0].expectations, [{ expectationType: "ExpectedUnitPrice", amount: { currencyCode: "EUR", amount: 4.99 } }]);
});

test("passer_commande exige une simulation acceptée et la phrase de confirmation", async () => {
  const { call, calls } = await connect(
    ({ url }) => (url.pathname === "/ordering/2022-10-30/orders" ? { json: { lineItems: [{ acceptedItems: [{}] }] } } : undefined),
    { AB_ALLOW_ORDERS: "true" },
  );
  const sim = await call("preparer_commande", { articles: [{ asin: "B0", quantite: 1 }], adresse: address });
  const token = sim.data.jetonValidation;

  const refused = await call("passer_commande", { jetonValidation: token, confirmation: "oui" });
  assert.equal(refused.isError, true);
  const unknown = await call("passer_commande", { jetonValidation: "inconnu", confirmation: CONFIRMATION_PHRASE });
  assert.equal(unknown.isError, true);
  assert.equal(calls.filter((c) => c.url.pathname === "/ordering/2022-10-30/orders").length, 1);

  const placed = await call("passer_commande", { jetonValidation: token, confirmation: CONFIRMATION_PHRASE });
  assert.equal(placed.isError, false, placed.text);
  const orders = calls.filter((c) => c.url.pathname === "/ordering/2022-10-30/orders");
  assert.equal(orders.length, 2);
  assert.ok(!orders[1].body.attributes.some((a: any) => a.attributeType === "TrialMode"));

  const replay = await call("passer_commande", { jetonValidation: token, confirmation: CONFIRMATION_PHRASE });
  assert.equal(replay.isError, true, "un jeton ne sert qu'une fois");
});

test("une simulation refusée ne donne pas de jeton", async () => {
  const { call } = await connect(
    ({ url }) =>
      url.pathname === "/ordering/2022-10-30/orders"
        ? { json: { lineItems: [{ rejectedItems: [{ reason: "BrokenUnitPriceExpectation" }] }] } }
        : undefined,
    { AB_ALLOW_ORDERS: "true" },
  );
  const sim = await call("preparer_commande", { articles: [{ asin: "B0", quantite: 1, prixUnitaireAttendu: 1 }], adresse: address });
  assert.equal(sim.data.acceptee, false);
  assert.equal(sim.data.jetonValidation, undefined);
});

test("le mode sandbox utilise l'hôte sandbox EU", () => {
  assert.equal(loadConfig({ AB_SANDBOX: "true" }).baseUrl, "https://sandbox.eu.business-api.amazon.com");
  assert.equal(loadConfig({}).baseUrl, "https://eu.business-api.amazon.com");
  assert.throws(() => loadConfig({ AB_STORE: "XX" }));
});
