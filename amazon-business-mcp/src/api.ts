import type { AmazonBusinessClient } from "./client.js";

/**
 * Accès typés (au strict nécessaire) aux API officielles Amazon Business.
 * Références : https://docs.business.amazon.com
 */
export class AmazonBusinessApi {
  constructor(readonly client: AmazonBusinessClient) {}

  private get cfg() {
    return this.client.config;
  }

  // ---------- Product Search API (rôle « Business Product Catalog ») ----------

  searchProducts(params: {
    keywords?: string;
    category?: string;
    minPrice?: number;
    maxPrice?: number;
    primeEligible?: boolean;
    availability?: "InStockOnly" | "IncludeOutOfStock";
    pageNumber?: number;
    pageSize?: number;
    quantity?: number;
    ean?: string;
    partNumber?: string;
  }) {
    return this.client.request("GET", "/products/2020-08-26/products", {
      withUserEmail: true,
      query: {
        productRegion: this.cfg.store,
        locale: this.cfg.locale,
        facets: ["OFFERS", "IMAGES"],
        shippingPostalCode: this.cfg.postalCode,
        groupTag: this.cfg.groupTag,
        keywords: params.keywords,
        category: params.category,
        minPrice: params.minPrice,
        maxPrice: params.maxPrice,
        primeEligible: params.primeEligible,
        availability: params.availability,
        pageNumber: params.pageNumber,
        pageSize: params.pageSize,
        quantity: params.quantity,
        ean: params.ean,
        partNumber: params.partNumber,
      },
    });
  }

  getProduct(asin: string, quantity?: number) {
    return this.client.request("GET", `/products/2020-08-26/products/${encodeURIComponent(asin)}`, {
      withUserEmail: true,
      query: {
        productRegion: this.cfg.store,
        locale: this.cfg.locale,
        facets: ["OFFERS", "IMAGES"],
        shippingPostalCode: this.cfg.postalCode,
        groupTag: this.cfg.groupTag,
        quantity,
      },
    });
  }

  getOffers(asin: string, params: { pageNumber?: number; pageSize?: number; filterIds?: string[]; quantity?: number }) {
    return this.client.request("GET", `/products/2020-08-26/products/${encodeURIComponent(asin)}/offers`, {
      withUserEmail: true,
      query: {
        productRegion: this.cfg.store,
        locale: this.cfg.locale,
        shippingPostalCode: this.cfg.postalCode,
        groupTag: this.cfg.groupTag,
        pageNumber: params.pageNumber,
        pageSize: params.pageSize ?? 24,
        filterIds: params.filterIds,
        quantity: params.quantity,
      },
    });
  }

  getProductsByAsins(asins: string[], quantity?: number) {
    return this.client.request("POST", "/products/2020-08-26/products/getProductsByAsins", {
      withUserEmail: true,
      query: { groupTag: this.cfg.groupTag },
      body: {
        productIds: asins,
        productRegion: this.cfg.store,
        locale: this.cfg.locale,
        shippingPostalCode: this.cfg.postalCode,
        quantity,
        facets: ["OFFERS", "IMAGES"],
      },
    });
  }

  // ---------- Reporting API v2025-06-09 (rôle « Amazon Business Analytics ») ----------

  getOrderReports(params: { start: string; end: string; statuses?: string[]; nextPageToken?: string }) {
    return this.client.request("GET", "/reports/2025-06-09/orderReports", {
      query: {
        orderStartDate: params.start,
        orderEndDate: params.end,
        orderStatuses: params.statuses,
        region: this.cfg.store,
        nextPageToken: params.nextPageToken,
      },
    });
  }

  getOrderLineItemReports(params: { start: string; end: string; orderIds?: string[]; nextPageToken?: string }) {
    return this.client.request("GET", "/reports/2025-06-09/orderLineItemReports", {
      query: {
        orderStartDate: params.start,
        orderEndDate: params.end,
        orderIds: params.orderIds,
        region: this.cfg.store,
        nextPageToken: params.nextPageToken,
      },
    });
  }

  // ---------- Reconciliation + Document API (rôle « Business Purchase Reconciliation ») ----------

  getTransactions(params: { start: string; end: string; nextPageToken?: string }) {
    const query = params.nextPageToken
      ? { nextPageToken: params.nextPageToken }
      : { feedStartDate: params.start, feedEndDate: params.end };
    return this.client.request("GET", "/reconciliation/2021-01-08/transactions", { query });
  }

  createInvoiceReport(reportOptions: Record<string, string>) {
    return this.client.request<{ reportId: string }>("POST", "/reports/2021-09-30/reports", {
      body: {
        reportType: "GET_AB_INVOICE_PDF",
        marketplaceIds: [this.cfg.marketplaceId],
        reportOptions,
      },
    });
  }

  getReport(reportId: string) {
    return this.client.request<{ processingStatus: string; reportDocumentId?: string }>(
      "GET",
      `/reports/2021-09-30/reports/${encodeURIComponent(reportId)}`,
    );
  }

  getReportDocument(reportDocumentId: string) {
    return this.client.request<{ url: string; compressionAlgorithm?: string }>(
      "GET",
      `/reports/2021-09-30/documents/${encodeURIComponent(reportDocumentId)}`,
    );
  }

  // ---------- Cart API v2025-04-30 (rôles « Order Placement » + « Business Product Catalog ») ----------

  listCarts(pageToken?: string) {
    return this.client.request("GET", "/cart/2025-04-30/carts", {
      withUserEmail: true,
      query: { region: this.cfg.store, pageToken, pageSize: 10 },
    });
  }

  getCart(cartId: string) {
    return this.client.request("GET", `/cart/2025-04-30/carts/${encodeURIComponent(cartId)}`, {
      withUserEmail: true,
      query: { region: this.cfg.store },
    });
  }

  getCartItems(cartId: string) {
    return this.client.request("GET", `/cart/2025-04-30/carts/${encodeURIComponent(cartId)}/items`, {
      withUserEmail: true,
      query: { region: this.cfg.store },
    });
  }

  addCartItems(cartId: string, items: { asin: string; offerId: string; quantity: number; externalId: string }[]) {
    return this.client.request("POST", `/cart/2025-04-30/carts/${encodeURIComponent(cartId)}/items`, {
      withUserEmail: true,
      query: { region: this.cfg.store },
      body: {
        items: items.map((i) => ({
          productIdentifier: i.asin,
          buyingOptionIdentifier: i.offerId,
          quantity: i.quantity,
          externalId: i.externalId,
        })),
      },
    });
  }

  modifyCartItems(cartId: string, items: { itemId: string; quantity: number }[]) {
    return this.client.request("PATCH", `/cart/2025-04-30/carts/${encodeURIComponent(cartId)}/items`, {
      withUserEmail: true,
      query: { region: this.cfg.store },
      body: { items },
    });
  }

  clearCart(cartId: string) {
    return this.client.request("DELETE", `/cart/2025-04-30/carts/${encodeURIComponent(cartId)}/items`, {
      withUserEmail: true,
      query: { region: this.cfg.store },
    });
  }

  estimateCartTotal(cartId: string, address: Record<string, string>) {
    return this.client.request(
      "POST",
      `/cart/2025-04-30/carts/${encodeURIComponent(cartId)}/totalPurchaseCostEstimations`,
      { withUserEmail: true, query: { region: this.cfg.store }, body: { address } },
    );
  }

  // ---------- Ordering API (rôle « Amazon Business Order Placement ») ----------

  placeOrder(body: unknown) {
    return this.client.request("POST", "/ordering/2022-10-30/orders", { withUserEmail: true, body });
  }
}
