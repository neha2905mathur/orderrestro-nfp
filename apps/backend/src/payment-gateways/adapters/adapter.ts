// The contract every payment gateway implements. Each adapter owns its
// provider's request shapes, status vocabulary and webhook signature scheme;
// nothing outside this folder knows how any one gateway works.
//
// Security rule for adapters: a webhook only PROVES the sender and names the
// payment. It never decides the outcome. The outcome always comes from
// `fetchStatus`, a server-to-server call made with the merchant's secret.

export type GatewayModeKey = 'TEST' | 'LIVE';

export interface GatewayField {
  key: string;
  label: string;
  /** Secret fields are encrypted at rest, write-only in the UI, never returned. */
  secret: boolean;
  required: boolean;
  help?: string;
  /** Shape check run before saving, e.g. key prefix per mode. */
  validate?: (value: string, mode: GatewayModeKey) => string | null;
}

export interface GatewayContext {
  mode: GatewayModeKey;
  credentials: Record<string, string>;
}

export interface CreatePaymentInput {
  amountMinor: number;
  currency: string;
  /** Our GatewayPayment id; the provider echoes it back. */
  reference: string;
  description: string;
  returnUrl: string;
  /** Server-to-server notification URL, for providers that take one per request. */
  notifyUrl: string;
  customer?: { name?: string; phone?: string; email?: string };
}

export interface CreatePaymentResult {
  providerRef: string;
  checkoutUrl: string;
}

export interface RemoteStatus {
  state: 'PAID' | 'PENDING' | 'FAILED' | 'EXPIRED';
  /** What the provider says was actually paid (minor units). */
  paidMinor: number;
  /** What the provider says was requested (minor units). */
  requestedMinor: number;
  currency: string;
  /** Our reference as the provider stored it, when it echoes one. */
  reference?: string | null;
  providerPaymentId?: string | null;
  /**
   * When the provider says the money was actually taken (ISO 8601), for the
   * gateways that report it. Null or absent = the provider does not say, so a
   * late payment can only be proven once the link itself was closed.
   */
  paidAt?: string | null;
}

export interface VerifiedWebhook {
  /** Unique per provider event, for duplicate suppression. */
  eventId: string;
  /**
   * A provider-supplied id that older deployments used as the dedup key. It
   * is untrusted, so it is only used to recognise events recorded before we
   * switched to signed-body hashes — never as the primary key.
   */
  legacyEventId?: string | null;
  /** The hosted checkout this event is about, or null if it is not about one. */
  providerRef: string | null;
}

export interface RefundInput {
  /** The provider's id for the captured payment (what the refund is made against). */
  providerPaymentId: string;
  amountMinor: number;
  currency: string;
  /** Our GatewayRefund id; used as the provider-side idempotency key where one exists. */
  reference: string;
}

export interface RefundResult {
  providerRefundId: string;
  /** `PENDING` = accepted and still processing at the provider. */
  state: 'DONE' | 'PENDING';
}

/** Result of asking the provider what actually happened to a refund. */
export interface RefundRemoteStatus {
  providerRefundId: string;
  state: 'DONE' | 'PENDING' | 'FAILED';
}

export interface TestOutcome {
  ok: boolean;
  message: string;
}

export interface PaymentGatewayAdapter {
  readonly key: string;
  readonly name: string;
  readonly docsUrl: string;
  readonly integration: string;
  /** Which fields are needed. Webhook secret is required to accept webhooks. */
  readonly fields: GatewayField[];
  /** Cashfree-style providers insist on a payer phone. */
  readonly requiresCustomerPhone?: boolean;
  /** Honest list of what is not implemented. */
  readonly limitations: string[];
  /**
   * How long a checkout this adapter creates stays payable. Every attempt gets
   * this long and no longer: the link is closed at the provider when the
   * window ends, and a payment that still arrives afterwards never settles an
   * order. Omit for the app default (20 minutes).
   */
  readonly windowMs?: number;
  /**
   * Ends a checkout at the provider so the customer can no longer pay it.
   * Absent = this gateway cannot be told, and the app can only stop trusting
   * the link on its own side. `ALREADY_CLOSED` means the provider had already
   * finished with it (paid, expired or cancelled), so there is nothing to do.
   * Must throw on an ambiguous answer (timeout, 5xx): the link may still be
   * payable and the next sweep must try again.
   */
  cancelPayment?(
    ctx: GatewayContext,
    providerRef: string,
  ): Promise<'CANCELLED' | 'ALREADY_CLOSED'>;
  /**
   * Refund against a captured payment. Absent = this adapter cannot refund and
   * the UI says so. Must throw GatewayError on a definite rejection; a thrown
   * `GatewayError` with no `status` means the outcome is unknown (timeout).
   */
  refund?(ctx: GatewayContext, input: RefundInput): Promise<RefundResult>;
  /**
   * Provider-side lookup for a refund whose result we never recorded (e.g. the
   * process died between the refund call and the follow-up write). Absent =
   * this adapter cannot verify refunds; stale rows stay in the review list.
   */
  fetchRefundStatus?(
    ctx: GatewayContext,
    providerRefundId: string,
  ): Promise<RefundRemoteStatus>;

  testConnection(ctx: GatewayContext): Promise<TestOutcome>;
  createPayment(
    ctx: GatewayContext,
    input: CreatePaymentInput,
  ): Promise<CreatePaymentResult>;
  fetchStatus(ctx: GatewayContext, providerRef: string): Promise<RemoteStatus>;
  /** Throws if the signature is missing, wrong or too old. */
  verifyWebhook(
    ctx: GatewayContext,
    headers: Record<string, string | undefined>,
    rawBody: string,
  ): VerifiedWebhook;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
