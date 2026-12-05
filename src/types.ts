export type PaymosToolScope = "shared" | "payment" | "payout";

export type PaymosToolGate =
  | "default"
  | "allowWithdrawals"
  | "allowRefunds"
  | "allowCancellations"
  | "allowChannelModeration"
  | "sandbox";

export type PaymosToolName =
  | "get_server_time"
  | "create_invoice"
  | "get_invoice"
  | "list_invoices"
  | "confirm_invoice_payment"
  | "cancel_invoice"
  | "create_payment_channel"
  | "get_payment_channel"
  | "list_payment_channels"
  | "block_payment_channel"
  | "unblock_payment_channel"
  | "get_payment_channel_deposit"
  | "read_payment_channel_deposits"
  | "create_refund"
  | "get_refund"
  | "list_refunds"
  | "get_balances"
  | "create_withdrawal"
  | "get_withdrawal"
  | "list_withdrawals"
  | "cancel_withdrawal"
  | "simulate_invoice_payment"
  | "simulate_payment_channel_deposit"
  | "simulate_refund"
  | "simulate_withdrawal_completion";

export type InvoiceStatus =
  | "awaiting_client"
  | "awaiting_payment"
  | "confirming"
  | "underpaid_waiting"
  | "paid"
  | "paid_over"
  | "underpaid"
  | "expired"
  | "cancelled";

export type WithdrawalStatus =
  | "created"
  | "pending_review"
  | "signed"
  | "cancelling"
  | "completed"
  | "failed"
  | "cancelled";

export type PaymentChannelStatus = "active" | "blocked" | "provisioning";

export type RefundMode = "full" | "overpayment";

export type SimulateInvoiceStage = "paid" | "overpaid" | "underpay" | "cancel" | "paid_late";

export type SimulateDepositStage = "confirming" | "reorged" | "confirmed";

export type SimulateRefundStatus = "completed" | "failed" | "cancelled";

export type NetworkCode =
  | "TRC20"
  | "ERC20"
  | "BEP20"
  | "POLYGON"
  | "ARBITRUM"
  | "OPTIMISM"
  | "BASE"
  | "TON"
  | "AVAX"
  | "SOL"
  | "NEAR"
  | "SUI"
  | "PLASMA"
  | (string & {});

export interface InvoiceProductInput {
  title: string;
  quantity: number;
  unitAmount: string;
  description?: string;
}

export interface CreateInvoiceInput {
  projectId: string;
  amount: string;
  currency: string;
  externalOrderId: string;
  network?: NetworkCode;
  customerFeePercent?: number;
  clientId?: string;
  products?: InvoiceProductInput[];
}

export interface ListInvoicesInput {
  limit?: number;
  cursor?: string;
  status?: InvoiceStatus[];
  externalOrderId?: string;
  projectId?: string;
  createdFrom?: number;
  createdTo?: number;
}

export interface ConfirmPaymentInput {
  currency: string;
  network: NetworkCode;
}

export interface CreatePaymentChannelInput {
  projectId: string;
  externalId: string;
}

export interface ListPaymentChannelsInput {
  limit?: number;
  cursor?: string;
  status?: PaymentChannelStatus[];
  externalId?: string;
  projectId?: string;
}

export interface ReadPaymentChannelDepositsInput {
  limit?: number;
  cursor?: string;
  projectId?: string;
  paymentChannelId?: string;
  confirmedFrom?: number;
}

export interface ListRefundsInput {
  limit?: number;
  cursor?: string;
  invoiceId?: string;
  status?: WithdrawalStatus[];
  /** Inclusive lower bound, RFC 3339 date-time string. */
  createdFrom?: string;
  /** Exclusive upper bound, RFC 3339 date-time string. */
  createdTo?: string;
}

export interface CreateWithdrawalInput {
  destinationAddress: string;
  network: NetworkCode;
  currency: string;
  amount: string;
  externalOrderId: string;
}

export interface ListWithdrawalsInput {
  limit?: number;
  cursor?: string;
  status?: WithdrawalStatus[];
  externalOrderId?: string;
  createdFrom?: number;
  createdTo?: number;
}

export interface SimulateDepositInput {
  amount: string;
  currency: string;
  network: NetworkCode;
  stage?: SimulateDepositStage;
}

export interface PaymosInvoicesClientLike {
  create(params: CreateInvoiceInput): Promise<unknown>;
  get(invoiceId: string): Promise<unknown>;
  list(params?: ListInvoicesInput): Promise<unknown>;
  cancel(invoiceId: string, reason: string): Promise<unknown>;
  confirmPayment(invoiceId: string, params: ConfirmPaymentInput): Promise<unknown>;
  simulatePayment(invoiceId: string, stage: SimulateInvoiceStage): Promise<unknown>;
}

export interface PaymosWithdrawalsClientLike {
  create(params: CreateWithdrawalInput): Promise<unknown>;
  get(withdrawalId: string): Promise<unknown>;
  list(params?: ListWithdrawalsInput): Promise<unknown>;
  cancel(withdrawalId: string, reason: string): Promise<unknown>;
  simulateCompletion(withdrawalId: string): Promise<unknown>;
}

export interface PaymosRefundsClientLike {
  create(invoiceId: string, mode: RefundMode, externalOrderId: string): Promise<unknown>;
  get(refundId: string): Promise<unknown>;
  list(params?: ListRefundsInput): Promise<unknown>;
  simulate(refundId: string, status: SimulateRefundStatus): Promise<unknown>;
}

export interface PaymosPaymentChannelsClientLike {
  create(params: CreatePaymentChannelInput): Promise<unknown>;
  get(paymentChannelId: string): Promise<unknown>;
  list(params?: ListPaymentChannelsInput): Promise<unknown>;
  block(paymentChannelId: string): Promise<unknown>;
  unblock(paymentChannelId: string): Promise<unknown>;
  simulateDeposit(paymentChannelId: string, params: SimulateDepositInput): Promise<unknown>;
}

export interface PaymosPaymentChannelDepositsClientLike {
  get(depositId: string): Promise<unknown>;
  read(params?: ReadPaymentChannelDepositsInput): Promise<unknown>;
}

export interface PaymosBalancesClientLike {
  get(): Promise<unknown>;
}

export interface PaymosSystemClientLike {
  time(): Promise<unknown>;
}

/**
 * Structural client interface compatible with `Paymos` from `@paymos/sdk`
 * as well as partial mocks in tests.
 */
export interface PaymosClientLike {
  readonly invoices?: PaymosInvoicesClientLike;
  readonly withdrawals?: PaymosWithdrawalsClientLike;
  readonly refunds?: PaymosRefundsClientLike;
  readonly paymentChannels?: PaymosPaymentChannelsClientLike;
  readonly paymentChannelDeposits?: PaymosPaymentChannelDepositsClientLike;
  readonly balances?: PaymosBalancesClientLike;
  readonly system?: PaymosSystemClientLike;
}

export interface PaymosKeyCredentials {
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly baseUrl?: string;
}

export interface PaymosToolPermissions {
  /** Enable `create_withdrawal` and `cancel_withdrawal` on Payout client (`rk_*`). Default: `false`. */
  readonly allowWithdrawals?: boolean;
  /** Enable `create_refund` on Payment client (`pk_*`). Default: `false`. */
  readonly allowRefunds?: boolean;
  /** Enable `cancel_invoice` on Payment client (`pk_*`). Default: `false`. */
  readonly allowCancellations?: boolean;
  /** Enable `block_payment_channel` and `unblock_payment_channel` on Payment client (`pk_*`). Default: `false`. */
  readonly allowChannelModeration?: boolean;
  /**
   * Enable sandbox simulation tools for the active key scope(s).
   * When omitted: auto-enabled ONLY per test credential prefix (`pk_test_*` enables the 3 payment simulators;
   * `rk_test_*` enables `simulate_withdrawal_completion`). Prebuilt `Paymos` instances do not expose `apiKey`,
   * so sandbox simulators default to `false` for prebuilt clients unless explicitly set to `true`.
   */
  readonly enableSandboxTools?: boolean;
}

export interface PaymosToolsOptions {
  /** Prebuilt Payment client (`pk_*`). Cannot be combined with `payment` or shorthand `apiKey`. */
  readonly paymentClient?: PaymosClientLike;
  /** Prebuilt Payout client (`rk_*`). Cannot be combined with `payout` or shorthand `apiKey`. */
  readonly payoutClient?: PaymosClientLike;
  /** Payment API credentials (`pk_live_*` or `pk_test_*`). Cannot be combined with `paymentClient`. */
  readonly payment?: PaymosKeyCredentials;
  /** Payout API credentials (`rk_live_*` or `rk_test_*`). Cannot be combined with `payoutClient`. */
  readonly payout?: PaymosKeyCredentials;
  /** Shorthand single API key (`pk_*` routed to Payment; `rk_*` routed to Payout). */
  readonly apiKey?: string;
  /** Shorthand API secret paired with `apiKey`. */
  readonly apiSecret?: string;
  /** Optional base URL paired with shorthand `apiKey` / `apiSecret`. */
  readonly baseUrl?: string;
  /** Least-privilege permission flags (all sensitive tools default to `false`). */
  readonly permissions?: PaymosToolPermissions;
  /** Additional raw secret strings to redact from tool error messages. */
  readonly redactSecrets?: readonly string[];
}

export type JsonSchemaType = "string" | "integer" | "number" | "boolean" | "array" | "object";

export interface JsonSchemaProperty {
  type: JsonSchemaType;
  description?: string;
  enum?: string[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  format?: "date-time";
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface JsonSchemaObject {
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties: false;
}

export interface PaymosToolDefinition {
  readonly name: PaymosToolName;
  readonly description: string;
  readonly scope: PaymosToolScope;
  readonly gate: PaymosToolGate;
  readonly jsonSchema: JsonSchemaObject;
  execute(input?: Record<string, unknown>): Promise<unknown>;
}
