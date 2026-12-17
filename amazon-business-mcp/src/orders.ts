import { randomBytes, randomUUID } from "node:crypto";
import type { Config } from "./config.js";

export interface OrderLine {
  asin: string;
  offerId?: string;
  quantity: number;
  /** Prix unitaire TTC attendu : Amazon refuse la ligne si le prix a changé. */
  expectedUnitPrice?: number;
}

export interface ShippingAddress {
  fullName: string;
  phoneNumber: string;
  companyName?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  stateOrRegion: string;
  postalCode: string;
  countryCode: string;
}

export interface OrderDraft {
  lines: OrderLine[];
  address: ShippingAddress;
  purchaseOrderNumber?: string;
}

/** Construit le corps placeOrder de l'Ordering API. `trial` ajoute l'attribut TrialMode (aucune commande réelle). */
export function buildPlaceOrderBody(cfg: Config, draft: OrderDraft, externalId: string, trial: boolean) {
  const attributes: any[] = [
    { attributeType: "Region", region: cfg.store },
    { attributeType: "BuyerReference", userReference: { userReferenceType: "UserEmail", emailAddress: cfg.userEmail } },
    {
      attributeType: "SelectedPaymentMethodReference",
      paymentMethodReference: { paymentMethodReferenceType: "StoredPaymentMethod" },
    },
    { attributeType: "ShippingAddress", address: { addressType: "PhysicalAddress", ...draft.address } },
  ];
  if (draft.purchaseOrderNumber) {
    attributes.push({ attributeType: "PurchaseOrderNumber", purchaseOrderNumber: draft.purchaseOrderNumber });
  }
  if (trial) attributes.push({ attributeType: "TrialMode" });

  return {
    externalId,
    lineItems: draft.lines.map((line, index) => {
      const lineAttributes: any[] = [
        {
          attributeType: "SelectedProductReference",
          productReference: { productReferenceType: "ProductIdentifier", id: line.asin },
        },
      ];
      if (line.offerId) {
        lineAttributes.push({
          attributeType: "SelectedBuyingOptionReference",
          buyingOptionReference: { buyingOptionReferenceType: "BuyingOptionIdentifier", id: line.offerId },
        });
      }
      const expectations =
        line.expectedUnitPrice === undefined
          ? []
          : [
              {
                expectationType: "ExpectedUnitPrice",
                amount: { currencyCode: cfg.currency, amount: line.expectedUnitPrice },
              },
            ];
      return { externalId: `${externalId}-L${index + 1}`, quantity: line.quantity, attributes: lineAttributes, expectations };
    }),
    attributes,
    expectations: [],
  };
}

export const CONFIRMATION_PHRASE = "JE CONFIRME LA COMMANDE";
const VALIDITY_MS = 15 * 60 * 1000;

interface Pending {
  draft: OrderDraft;
  createdAt: number;
}

/**
 * Garde-fou : une commande réelle ne peut être passée que pour un brouillon déjà
 * simulé (TrialMode) depuis moins de 15 minutes, identifié par son jeton,
 * et avec la phrase de confirmation tapée par l'utilisateur.
 */
export class OrderGuard {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly now: () => number = Date.now) {}

  register(draft: OrderDraft): string {
    const token = randomBytes(6).toString("hex");
    this.pending.set(token, { draft: structuredClone(draft), createdAt: this.now() });
    return token;
  }

  consume(token: string, confirmation: string): OrderDraft {
    const entry = this.pending.get(token);
    if (!entry) throw new Error("Jeton de validation inconnu. Simulez d'abord la commande avec preparer_commande.");
    if (this.now() - entry.createdAt > VALIDITY_MS) {
      this.pending.delete(token);
      throw new Error("La simulation date de plus de 15 minutes (prix et stocks ont pu changer). Relancez preparer_commande.");
    }
    if (confirmation.trim().toUpperCase() !== CONFIRMATION_PHRASE) {
      throw new Error(`Confirmation absente. L'utilisateur doit écrire exactement « ${CONFIRMATION_PHRASE} ».`);
    }
    this.pending.delete(token);
    return entry.draft;
  }
}

export function newExternalId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}
