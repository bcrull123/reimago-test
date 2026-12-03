/**
 * Round 25 — billing / payment-method adapter. No provider is chosen yet
 * (Stripe hosted fields will plug in later). Card numbers must never be
 * collected in our forms, must never touch this server, and must never be
 * stored in our database. Hosted-fields setup happens on the provider's page.
 */
export type PaymentMethodSummary = {
  id: string;
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
};

export type InvoiceSummary = {
  id: string;
  number: string;
  amount_label: string;
  status: string;
  issued_at: string;
  receipt_url?: string;
};

export type SubscriptionSummary = {
  id: string;
  status: string;
  renews_at?: string;
  plan_label?: string;
};

export type BillingSetupSession = { url: string };

export type BillingConsent = {
  account_id: string;
  renewal_terms: string;
  consented: boolean;
  consented_at: string;
};

export type BillingProvider = {
  id: string;
  connected: boolean;
  label: string;
  createSetupSession(accountId: string): Promise<{ ok: true; session: BillingSetupSession } | { ok: false; error: string }>;
  listPaymentMethods(accountId: string): Promise<PaymentMethodSummary[]>;
  listInvoices(accountId: string): Promise<InvoiceSummary[]>;
  getSubscription(accountId: string): Promise<SubscriptionSummary | undefined>;
  cancelSubscription(accountId: string): Promise<{ ok: true } | { ok: false; error: string }>;
};

export const noneBillingProvider: BillingProvider = {
  id: "none",
  connected: false,
  label: "Billing is not set up yet",
  async createSetupSession() {
    return { ok: false as const, error: "Billing is not set up yet. A hosted-fields provider (for example Stripe) will be connected later. Card details will never be entered on this site or stored in our database." };
  },
  async listPaymentMethods() {
    return [];
  },
  async listInvoices() {
    return [];
  },
  async getSubscription() {
    return undefined;
  },
  async cancelSubscription() {
    return { ok: false as const, error: "Billing is not set up yet. There is no subscription to cancel." };
  },
};

export function resolveBillingProvider(): BillingProvider {
  return noneBillingProvider;
}

/** UI copy: never asks for a card number. */
export const BILLING_NOT_READY = "Billing is not set up yet";
export const CARD_NEVER_HERE =
  "When billing is connected, you will add or change a card on the payment provider's hosted page. Card numbers never pass through this site or our servers.";
