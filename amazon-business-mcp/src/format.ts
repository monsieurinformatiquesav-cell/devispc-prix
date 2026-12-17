/** Mise en forme compacte des réponses Amazon Business pour Claude. */

export function money(m: any): number | undefined {
  const amount = m?.amount ?? m?.value?.amount;
  return typeof amount === "number" ? amount : amount !== undefined ? Number(amount) : undefined;
}

export function summarizeOffer(o: any) {
  if (!o) return undefined;
  return clean({
    offerId: o.offerId,
    prix: o.price?.formattedPrice ?? fmt(o.price?.value),
    montant: money(o.price?.value),
    devise: o.price?.value?.currencyCode,
    typePrix: o.price?.priceType,
    prixHT: o.taxExclusivePrice?.formattedPrice ?? fmt(o.taxExclusivePrice?.taxExclusiveAmount),
    prixConseille: o.listPrice?.formattedPrice,
    vendeur: o.merchant?.name,
    noteVendeur: o.merchant?.meanFeedbackRating,
    nbAvisVendeur: o.merchant?.totalFeedbackCount,
    etat: o.productCondition ?? o.condition?.conditionValue,
    disponibilite: o.availability,
    livraison: o.deliveryInformation,
    expedition: o.fulfillmentType,
    quantiteMax: o.quantityLimits?.maxQuantity,
    tarifsDegressifs: o.quantityPrice?.quantityPriceTiers?.map((t: any) => ({
      aPartirDe: t.quantityDisplay ?? t.quantity,
      prix: t.price?.formattedPrice ?? fmt(t.price?.value ?? t.price),
    })),
    restrictions: o.buyingRestrictions?.length ? o.buyingRestrictions : undefined,
    politiqueAchat: o.buyingGuidance,
  });
}

function offersOf(p: any): any[] {
  const offers = p?.includedDataTypes?.OFFERS;
  return Array.isArray(offers) ? offers : [];
}

export function summarizeProduct(p: any, detailed = false) {
  const offers = offersOf(p);
  const base = clean({
    asin: p.asin,
    titre: p.title,
    url: p.url,
    marque: p.productOverview?.Brand ?? p.productOverview?.Marque,
    meilleureOffre: summarizeOffer(offers[0]),
    nbOffres: offers.length || undefined,
    avis: p.customerReviewsSummary
      ? clean({ note: p.customerReviewsSummary.starRating ?? p.customerReviewsSummary.rating, nombre: p.customerReviewsSummary.numberOfReviews })
      : undefined,
  });
  if (!detailed) return base;
  return clean({
    ...base,
    caracteristiques: p.features,
    description: p.productDescription,
    apercu: p.productOverview,
    details: p.productDetails,
    categories: p.taxonomies,
    variations: p.productVariations,
    offres: offers.map(summarizeOffer),
  });
}

export function chargesTotal(charges: any[] | undefined, type = "NET_TOTAL"): number | undefined {
  const c = charges?.find((x) => x.type === type);
  return c ? money(c.amount) : undefined;
}

export function summarizeOrder(o: any) {
  return clean({
    commande: o.orderMetadata?.orderId,
    date: o.orderMetadata?.orderDate,
    statut: o.orderStatus,
    bonDeCommande: o.purchaseOrderNumber,
    acheteur: o.buyingCustomer?.name,
    groupe: o.buyerGroup?.name,
    sousTotal: chargesTotal(o.charges, "SUBTOTAL"),
    livraison: chargesTotal(o.charges, "SHIPPING_AND_HANDLING"),
    promotion: chargesTotal(o.charges, "PROMOTION"),
    taxes: chargesTotal(o.charges, "TAX"),
    total: chargesTotal(o.charges, "NET_TOTAL"),
    devise: o.charges?.[0]?.amount?.currencyCode,
  });
}

export function lineNetTotal(li: any): number {
  const net = chargesTotal(li.charges, "NET_TOTAL");
  if (net !== undefined) return net;
  const unit = money(li.unitPrice);
  return unit !== undefined ? unit * (li.quantity ?? 1) : 0;
}

export function summarizeLineItem(li: any) {
  return clean({
    commande: li.orderMetadata?.orderId,
    date: li.orderMetadata?.orderDate,
    ligne: li.orderLineItemId,
    asin: li.productDetails?.asin,
    titre: li.productDetails?.title,
    marque: li.productDetails?.brandName,
    categorie: li.productDetails?.productCategory,
    quantite: li.quantity,
    prixUnitaire: money(li.unitPrice),
    total: lineNetTotal(li),
    vendeur: li.seller?.name,
    bonDeCommande: li.purchaseOrderNumber,
  });
}

export type GroupBy = "mois" | "categorie" | "vendeur" | "marque" | "produit";

export function analyzeSpend(lineItems: any[], groupBy: GroupBy) {
  const keyOf = (li: any): string => {
    switch (groupBy) {
      case "mois":
        return String(li.orderMetadata?.orderDate ?? "").slice(0, 7) || "inconnu";
      case "categorie":
        return li.productDetails?.productCategory || "inconnue";
      case "vendeur":
        return li.seller?.name || "inconnu";
      case "marque":
        return li.productDetails?.brandName || "inconnue";
      case "produit":
        return `${li.productDetails?.title ?? "?"} (${li.productDetails?.asin ?? "?"})`;
    }
  };
  const groups = new Map<string, { total: number; lignes: number; quantite: number; commandes: Set<string> }>();
  let total = 0;
  const currencies = new Set<string>();
  for (const li of lineItems) {
    const amount = lineNetTotal(li);
    total += amount;
    const cur = li.charges?.[0]?.amount?.currencyCode ?? li.unitPrice?.currencyCode;
    if (cur) currencies.add(cur);
    const key = keyOf(li);
    const g = groups.get(key) ?? { total: 0, lignes: 0, quantite: 0, commandes: new Set<string>() };
    g.total += amount;
    g.lignes += 1;
    g.quantite += li.quantity ?? 0;
    if (li.orderMetadata?.orderId) g.commandes.add(li.orderMetadata.orderId);
    groups.set(key, g);
  }
  const rows = [...groups.entries()]
    .map(([cle, g]) => ({
      [groupBy]: cle,
      total: round(g.total),
      part: total ? `${round((g.total / total) * 100)} %` : "0 %",
      commandes: g.commandes.size,
      articles: g.quantite,
    }))
    .sort((a, b) => (groupBy === "mois" ? String(a.mois).localeCompare(String(b.mois)) : b.total - a.total));
  return {
    totalDepense: round(total),
    devise: [...currencies].join(", ") || undefined,
    nbLignes: lineItems.length,
    nbCommandes: new Set(lineItems.map((li) => li.orderMetadata?.orderId)).size,
    repartition: rows,
  };
}

export function round(n: number): number {
  return Math.round(n * 100) / 100;
}

function fmt(m: any): string | undefined {
  const amount = money(m);
  return amount === undefined ? undefined : `${amount} ${m?.currencyCode ?? m?.value?.currencyCode ?? ""}`.trim();
}

/** Retire les champs vides pour garder des réponses courtes. */
export function clean<T extends Record<string, any>>(obj: T): T {
  for (const key of Object.keys(obj)) {
    const v = obj[key];
    if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) delete obj[key];
  }
  return obj;
}

/** Convertit « 2026-01-31 » en date ISO UTC ; plafonne à maintenant (l'API refuse les dates futures). */
export function toIsoDate(value: string | undefined, fallback: Date, endOfDay = false): string {
  let d = fallback;
  if (value) {
    d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}Z`) : new Date(value);
    if (Number.isNaN(d.getTime())) throw new Error(`Date invalide : « ${value} » (format attendu AAAA-MM-JJ).`);
  }
  const now = new Date();
  if (d > now) d = now;
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}
