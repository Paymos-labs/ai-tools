import { Paymos } from "@paymos/sdk";
import { PaymosToolError, sanitizeToolError } from "./errors.js";
import type {
  CreateInvoiceInput,
  InvoiceProductInput,
  InvoiceStatus,
  JsonSchemaObject,
  ListInvoicesInput,
  ListPaymentChannelsInput,
  ListRefundsInput,
  ListWithdrawalsInput,
  NetworkCode,
  PaymentChannelStatus,
  PaymosClientLike,
  PaymosKeyCredentials,
  PaymosToolDefinition,
  PaymosToolGate,
  PaymosToolName,
  PaymosToolScope,
  PaymosToolsOptions,
  ReadPaymentChannelDepositsInput,
  RefundMode,
  SimulateDepositInput,
  SimulateDepositStage,
  SimulateInvoiceStage,
  SimulateRefundStatus,
  WithdrawalStatus,
} from "./types.js";
import { validateToolInput } from "./validation.js";

const INVOICE_STATUS_VALUES: InvoiceStatus[] = [
  "awaiting_client",
  "awaiting_payment",
  "confirming",
  "underpaid_waiting",
  "paid",
  "paid_over",
  "underpaid",
  "expired",
  "cancelled",
];

const WITHDRAWAL_STATUS_VALUES: WithdrawalStatus[] = [
  "created",
  "pending_review",
  "signed",
  "cancelling",
  "completed",
  "failed",
  "cancelled",
];

const PAYMENT_CHANNEL_STATUS_VALUES: PaymentChannelStatus[] = [
  "active",
  "blocked",
  "provisioning",
];

const REFUND_MODE_VALUES: RefundMode[] = ["full", "overpayment"];

const SIMULATE_INVOICE_STAGE_VALUES: SimulateInvoiceStage[] = [
  "paid",
  "overpaid",
  "underpay",
  "cancel",
  "paid_late",
];

const SIMULATE_DEPOSIT_STAGE_VALUES: SimulateDepositStage[] = [
  "confirming",
  "reorged",
  "confirmed",
];

const SIMULATE_REFUND_STATUS_VALUES: SimulateRefundStatus[] = [
  "completed",
  "failed",
  "cancelled",
];

interface ResolvedClients {
  readonly payment?: PaymosClientLike;
  readonly payout?: PaymosClientLike;
}

interface InternalToolSpec {
  readonly name: PaymosToolName;
  readonly description: string;
  readonly scope: PaymosToolScope;
  readonly gate: PaymosToolGate;
  readonly jsonSchema: JsonSchemaObject;
  run(clients: ResolvedClients, input: Record<string, unknown>): Promise<unknown>;
}

function requireResource<T>(resource: T | undefined, name: string): T {
  if (resource === undefined) {
    throw new PaymosToolError(
      `Configured Paymos client does not expose the '${name}' resource.`,
      "client_resource_missing",
    );
  }
  return resource;
}

const TOOL_CATALOG: readonly InternalToolSpec[] = [
  {
    name: "get_server_time",
    description:
      "Fetch the current Paymos Merchant API server Unix timestamp (seconds) to check clock alignment.",
    scope: "shared",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    run(clients) {
      const client = clients.payment ?? clients.payout;
      return requireResource(client?.system, "system").time();
    },
  },
  {
    name: "create_invoice",
    description:
      "Create a Paymos payment invoice. Use decimal strings for monetary amounts (e.g. '49.95') and a unique, persisted externalOrderId as the idempotency key.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        projectId: {
          type: "string",
          minLength: 1,
          description: "Paymos project ID (e.g. 'prj_...').",
        },
        amount: {
          type: "string",
          minLength: 1,
          description: "Authoritative invoice total as a decimal string (e.g. '49.95').",
        },
        currency: {
          type: "string",
          minLength: 1,
          description:
            "Fiat currency (45 supported, e.g. 'USD', 'EUR') or crypto asset ('USDT', 'USDC', 'USD1', 'DAI', 'XAUT').",
        },
        externalOrderId: {
          type: "string",
          minLength: 1,
          description:
            "Merchant-generated idempotency key for this order; reuse the same value on retry.",
        },
        network: {
          type: "string",
          minLength: 1,
          description:
            "Optional deposit network rail code (e.g. 'TRC20', 'ERC20', 'BEP20', 'POLYGON', 'ARBITRUM', 'OPTIMISM', 'BASE', 'TON', 'AVAX', 'SOL', 'NEAR', 'SUI', 'PLASMA').",
        },
        customerFeePercent: {
          type: "integer",
          minimum: 0,
          maximum: 100,
          description:
            "Optional percentage (0-100) of the Paymos processing fee passed to the payer for this invoice.",
        },
        clientId: {
          type: "string",
          minLength: 1,
          description: "Optional merchant customer identifier.",
        },
        products: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          description:
            "Optional product line items (1-50) displayed on hosted checkout; amount remains the authoritative total.",
          items: {
            type: "object",
            properties: {
              title: {
                type: "string",
                minLength: 1,
                maxLength: 200,
                description: "Line item title (up to 200 characters).",
              },
              quantity: {
                type: "integer",
                minimum: 1,
                description: "Positive integer quantity.",
              },
              unitAmount: {
                type: "string",
                minLength: 1,
                description: "Unit price as a decimal string in the invoice currency.",
              },
              description: {
                type: "string",
                maxLength: 2000,
                description: "Optional plain-text line item description (up to 2000 characters).",
              },
            },
            required: ["title", "quantity", "unitAmount"],
            additionalProperties: false,
          },
        },
      },
      required: ["projectId", "amount", "currency", "externalOrderId"],
      additionalProperties: false,
    },
    run(clients, input) {
      const params: CreateInvoiceInput = {
        projectId: input.projectId as string,
        amount: input.amount as string,
        currency: input.currency as string,
        externalOrderId: input.externalOrderId as string,
      };
      if (input.network !== undefined) {
        params.network = input.network as NetworkCode;
      }
      if (input.customerFeePercent !== undefined) {
        params.customerFeePercent = input.customerFeePercent as number;
      }
      if (input.clientId !== undefined) {
        params.clientId = input.clientId as string;
      }
      if (input.products !== undefined) {
        params.products = (input.products as Record<string, unknown>[]).map((item) => {
          const product: InvoiceProductInput = {
            title: item.title as string,
            quantity: item.quantity as number,
            unitAmount: item.unitAmount as string,
          };
          if (item.description !== undefined) {
            product.description = item.description as string;
          }
          return product;
        });
      }
      return requireResource(clients.payment?.invoices, "invoices").create(params);
    },
  },
  {
    name: "get_invoice",
    description: "Retrieve a single Paymos invoice by invoiceId, including payment details and status.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        invoiceId: {
          type: "string",
          minLength: 1,
          description: "Invoice ID.",
        },
      },
      required: ["invoiceId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.invoices, "invoices").get(input.invoiceId as string);
    },
  },
  {
    name: "list_invoices",
    description:
      "List Paymos invoices with optional cursor pagination and filters (status, projectId, externalOrderId, Unix timestamp bounds).",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum number of invoices to return (1-100).",
        },
        cursor: {
          type: "string",
          minLength: 1,
          description: "Forward pagination cursor from a previous list response.",
        },
        status: {
          type: "array",
          minItems: 1,
          description: "Filter by one or more invoice statuses.",
          items: {
            type: "string",
            enum: INVOICE_STATUS_VALUES,
          },
        },
        externalOrderId: {
          type: "string",
          minLength: 1,
          description: "Filter by merchant externalOrderId.",
        },
        projectId: {
          type: "string",
          minLength: 1,
          description: "Filter by projectId.",
        },
        createdFrom: {
          type: "integer",
          minimum: 0,
          description: "Inclusive lower bound as Unix timestamp in seconds.",
        },
        createdTo: {
          type: "integer",
          minimum: 0,
          description: "Exclusive upper bound as Unix timestamp in seconds.",
        },
      },
      additionalProperties: false,
    },
    run(clients, input) {
      const params: ListInvoicesInput = {};
      if (input.limit !== undefined) params.limit = input.limit as number;
      if (input.cursor !== undefined) params.cursor = input.cursor as string;
      if (input.status !== undefined) params.status = input.status as InvoiceStatus[];
      if (input.externalOrderId !== undefined) {
        params.externalOrderId = input.externalOrderId as string;
      }
      if (input.projectId !== undefined) params.projectId = input.projectId as string;
      if (input.createdFrom !== undefined) params.createdFrom = input.createdFrom as number;
      if (input.createdTo !== undefined) params.createdTo = input.createdTo as number;
      return requireResource(clients.payment?.invoices, "invoices").list(params);
    },
  },
  {
    name: "confirm_invoice_payment",
    description:
      "Lock the payment asset and blockchain network for an awaiting_client invoice (Host-to-Host flow) to allocate its deposit address.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        invoiceId: {
          type: "string",
          minLength: 1,
          description: "Invoice ID.",
        },
        currency: {
          type: "string",
          minLength: 1,
          description: "Payment crypto asset symbol (e.g. 'USDT', 'USDC', 'USD1', 'DAI', 'XAUT').",
        },
        network: {
          type: "string",
          minLength: 1,
          description: "Deposit network rail code (e.g. 'TRC20', 'ARBITRUM', 'SOL').",
        },
      },
      required: ["invoiceId", "currency", "network"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.invoices, "invoices").confirmPayment(
        input.invoiceId as string,
        {
          currency: input.currency as string,
          network: input.network as NetworkCode,
        },
      );
    },
  },
  {
    name: "cancel_invoice",
    description:
      "Cancel an unpaid Paymos invoice with a mandatory non-empty reason (1-500 characters). Requires allowCancellations opt-in.",
    scope: "payment",
    gate: "allowCancellations",
    jsonSchema: {
      type: "object",
      properties: {
        invoiceId: {
          type: "string",
          minLength: 1,
          description: "Invoice ID to cancel.",
        },
        reason: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description: "Non-empty cancellation reason (1-500 characters).",
        },
      },
      required: ["invoiceId", "reason"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.invoices, "invoices").cancel(
        input.invoiceId as string,
        (input.reason as string).trim(),
      );
    },
  },
  {
    name: "create_payment_channel",
    description:
      "Create or fetch a reusable per-customer static deposit address channel (idempotent by projectId + externalId).",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        projectId: {
          type: "string",
          minLength: 1,
          description: "Paymos project ID.",
        },
        externalId: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description: "Merchant identifier for the customer/payer (idempotent within the project).",
        },
      },
      required: ["projectId", "externalId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.paymentChannels, "paymentChannels").create({
        projectId: input.projectId as string,
        externalId: input.externalId as string,
      });
    },
  },
  {
    name: "get_payment_channel",
    description:
      "Retrieve a payment channel by ID, including its provisioned network rails, deposit addresses, and token minimums.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        paymentChannelId: {
          type: "string",
          minLength: 1,
          description: "Payment channel ID.",
        },
      },
      required: ["paymentChannelId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.paymentChannels, "paymentChannels").get(
        input.paymentChannelId as string,
      );
    },
  },
  {
    name: "list_payment_channels",
    description:
      "List payment channels with optional pagination and status, projectId, or externalId filters.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum number of channels to return (1-100).",
        },
        cursor: {
          type: "string",
          minLength: 1,
          description: "Pagination cursor from a previous list response.",
        },
        status: {
          type: "array",
          minItems: 1,
          description: "Filter by one or more channel statuses: active, blocked, provisioning.",
          items: {
            type: "string",
            enum: PAYMENT_CHANNEL_STATUS_VALUES,
          },
        },
        externalId: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description: "Filter by merchant externalId.",
        },
        projectId: {
          type: "string",
          minLength: 1,
          description: "Filter by projectId.",
        },
      },
      additionalProperties: false,
    },
    run(clients, input) {
      const params: ListPaymentChannelsInput = {};
      if (input.limit !== undefined) params.limit = input.limit as number;
      if (input.cursor !== undefined) params.cursor = input.cursor as string;
      if (input.status !== undefined) params.status = input.status as PaymentChannelStatus[];
      if (input.externalId !== undefined) params.externalId = input.externalId as string;
      if (input.projectId !== undefined) params.projectId = input.projectId as string;
      return requireResource(clients.payment?.paymentChannels, "paymentChannels").list(params);
    },
  },
  {
    name: "block_payment_channel",
    description:
      "Block a payment channel so it stops accepting new deposits. Requires allowChannelModeration opt-in.",
    scope: "payment",
    gate: "allowChannelModeration",
    jsonSchema: {
      type: "object",
      properties: {
        paymentChannelId: {
          type: "string",
          minLength: 1,
          description: "Payment channel ID to block.",
        },
      },
      required: ["paymentChannelId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.paymentChannels, "paymentChannels").block(
        input.paymentChannelId as string,
      );
    },
  },
  {
    name: "unblock_payment_channel",
    description:
      "Unblock a previously blocked payment channel. Requires allowChannelModeration opt-in.",
    scope: "payment",
    gate: "allowChannelModeration",
    jsonSchema: {
      type: "object",
      properties: {
        paymentChannelId: {
          type: "string",
          minLength: 1,
          description: "Payment channel ID to unblock.",
        },
      },
      required: ["paymentChannelId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.paymentChannels, "paymentChannels").unblock(
        input.paymentChannelId as string,
      );
    },
  },
  {
    name: "get_payment_channel_deposit",
    description: "Retrieve a single payment channel deposit by depositId.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        depositId: {
          type: "string",
          minLength: 1,
          description: "Payment channel deposit ID (e.g. 'pcd_...').",
        },
      },
      required: ["depositId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(
        clients.payment?.paymentChannelDeposits,
        "paymentChannelDeposits",
      ).get(input.depositId as string);
    },
  },
  {
    name: "read_payment_channel_deposits",
    description:
      "Read one page of the confirmed payment-channel deposit feed. Persist nextCursor between polls; use confirmedFrom only for the initial sync.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum number of deposits to return (1-100).",
        },
        cursor: {
          type: "string",
          minLength: 1,
          description: "Opaque feed cursor from a previous read response.",
        },
        projectId: {
          type: "string",
          minLength: 1,
          description: "Filter by projectId.",
        },
        paymentChannelId: {
          type: "string",
          minLength: 1,
          description: "Filter by paymentChannelId.",
        },
        confirmedFrom: {
          type: "integer",
          minimum: 0,
          description: "Initial-sync inclusive lower bound as Unix timestamp in seconds.",
        },
      },
      additionalProperties: false,
    },
    run(clients, input) {
      const params: ReadPaymentChannelDepositsInput = {};
      if (input.limit !== undefined) params.limit = input.limit as number;
      if (input.cursor !== undefined) params.cursor = input.cursor as string;
      if (input.projectId !== undefined) params.projectId = input.projectId as string;
      if (input.paymentChannelId !== undefined) {
        params.paymentChannelId = input.paymentChannelId as string;
      }
      if (input.confirmedFrom !== undefined) params.confirmedFrom = input.confirmedFrom as number;
      return requireResource(
        clients.payment?.paymentChannelDeposits,
        "paymentChannelDeposits",
      ).read(params);
    },
  },
  {
    name: "create_refund",
    description:
      "Create a server-calculated full or overpayment refund to the first saved sender of an invoice. Requires allowRefunds opt-in and a Payment key (pk_*).",
    scope: "payment",
    gate: "allowRefunds",
    jsonSchema: {
      type: "object",
      properties: {
        invoiceId: {
          type: "string",
          minLength: 1,
          description: "Invoice ID to refund.",
        },
        mode: {
          type: "string",
          enum: REFUND_MODE_VALUES,
          description: "Refund calculation mode: 'full' or 'overpayment'.",
        },
        externalOrderId: {
          type: "string",
          minLength: 1,
          description: "Merchant idempotency key for this refund.",
        },
      },
      required: ["invoiceId", "mode", "externalOrderId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.refunds, "refunds").create(
        input.invoiceId as string,
        input.mode as RefundMode,
        input.externalOrderId as string,
      );
    },
  },
  {
    name: "get_refund",
    description: "Retrieve a single invoice refund by refundId.",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        refundId: {
          type: "string",
          minLength: 1,
          description: "Refund ID.",
        },
      },
      required: ["refundId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.refunds, "refunds").get(input.refundId as string);
    },
  },
  {
    name: "list_refunds",
    description:
      "List invoice refunds with optional pagination and filters. Note: createdFrom and createdTo MUST be RFC 3339 date-time strings (e.g. '2026-11-01T00:00:00Z').",
    scope: "payment",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum number of refunds to return (1-100).",
        },
        cursor: {
          type: "string",
          minLength: 1,
          description: "Pagination cursor from a previous list response.",
        },
        invoiceId: {
          type: "string",
          minLength: 1,
          description: "Filter by invoiceId.",
        },
        status: {
          type: "array",
          minItems: 1,
          description: "Filter by one or more refund/withdrawal statuses.",
          items: {
            type: "string",
            enum: WITHDRAWAL_STATUS_VALUES,
          },
        },
        createdFrom: {
          type: "string",
          format: "date-time",
          description: "Inclusive lower bound as an RFC 3339 date-time string.",
        },
        createdTo: {
          type: "string",
          format: "date-time",
          description: "Exclusive upper bound as an RFC 3339 date-time string.",
        },
      },
      additionalProperties: false,
    },
    run(clients, input) {
      const params: ListRefundsInput = {};
      if (input.limit !== undefined) params.limit = input.limit as number;
      if (input.cursor !== undefined) params.cursor = input.cursor as string;
      if (input.invoiceId !== undefined) params.invoiceId = input.invoiceId as string;
      if (input.status !== undefined) params.status = input.status as WithdrawalStatus[];
      if (input.createdFrom !== undefined) params.createdFrom = input.createdFrom as string;
      if (input.createdTo !== undefined) params.createdTo = input.createdTo as string;
      return requireResource(clients.payment?.refunds, "refunds").list(params);
    },
  },
  {
    name: "get_balances",
    description:
      "Retrieve available merchant balances per asset. Requires a Payout API key (rk_*).",
    scope: "payout",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    run(clients) {
      return requireResource(clients.payout?.balances, "balances").get();
    },
  },
  {
    name: "create_withdrawal",
    description:
      "Initiate a single-recipient payout withdrawal (0% Paymos commission; subsidised network fee only; 11 payout networks — NEAR and Sui are deposit-only). Requires allowWithdrawals opt-in and a Payout key (rk_*).",
    scope: "payout",
    gate: "allowWithdrawals",
    jsonSchema: {
      type: "object",
      properties: {
        destinationAddress: {
          type: "string",
          minLength: 1,
          description:
            "Recipient blockchain address (must be whitelisted if the Owner has enabled the optional withdrawal whitelist).",
        },
        network: {
          type: "string",
          minLength: 1,
          description:
            "Payout network rail code (11 supported: TRC20, ERC20, BEP20, POLYGON, ARBITRUM, OPTIMISM, BASE, TON, AVAX, SOL, PLASMA; NEAR and Sui are deposit-only).",
        },
        currency: {
          type: "string",
          minLength: 1,
          description: "Asset symbol to withdraw (e.g. 'USDT', 'USDC', 'USD1', 'DAI', 'XAUT').",
        },
        amount: {
          type: "string",
          minLength: 1,
          description: "Withdrawal amount as a decimal string (e.g. '50.00').",
        },
        externalOrderId: {
          type: "string",
          minLength: 1,
          description:
            "Merchant-generated idempotency key; persist and reuse across retries to avoid duplicate payouts.",
        },
      },
      required: ["destinationAddress", "network", "currency", "amount", "externalOrderId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payout?.withdrawals, "withdrawals").create({
        destinationAddress: input.destinationAddress as string,
        network: input.network as NetworkCode,
        currency: input.currency as string,
        amount: input.amount as string,
        externalOrderId: input.externalOrderId as string,
      });
    },
  },
  {
    name: "get_withdrawal",
    description: "Retrieve a single withdrawal by withdrawalId. Requires a Payout API key (rk_*).",
    scope: "payout",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        withdrawalId: {
          type: "string",
          minLength: 1,
          description: "Withdrawal ID.",
        },
      },
      required: ["withdrawalId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payout?.withdrawals, "withdrawals").get(
        input.withdrawalId as string,
      );
    },
  },
  {
    name: "list_withdrawals",
    description:
      "List withdrawals with optional pagination and filters (status, externalOrderId, Unix timestamp bounds). Requires a Payout API key (rk_*).",
    scope: "payout",
    gate: "default",
    jsonSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum number of withdrawals to return (1-100).",
        },
        cursor: {
          type: "string",
          minLength: 1,
          description: "Pagination cursor from a previous list response.",
        },
        status: {
          type: "array",
          minItems: 1,
          description: "Filter by one or more withdrawal statuses.",
          items: {
            type: "string",
            enum: WITHDRAWAL_STATUS_VALUES,
          },
        },
        externalOrderId: {
          type: "string",
          minLength: 1,
          description: "Filter by merchant externalOrderId.",
        },
        createdFrom: {
          type: "integer",
          minimum: 0,
          description: "Inclusive lower bound as Unix timestamp in seconds.",
        },
        createdTo: {
          type: "integer",
          minimum: 0,
          description: "Exclusive upper bound as Unix timestamp in seconds.",
        },
      },
      additionalProperties: false,
    },
    run(clients, input) {
      const params: ListWithdrawalsInput = {};
      if (input.limit !== undefined) params.limit = input.limit as number;
      if (input.cursor !== undefined) params.cursor = input.cursor as string;
      if (input.status !== undefined) params.status = input.status as WithdrawalStatus[];
      if (input.externalOrderId !== undefined) {
        params.externalOrderId = input.externalOrderId as string;
      }
      if (input.createdFrom !== undefined) params.createdFrom = input.createdFrom as number;
      if (input.createdTo !== undefined) params.createdTo = input.createdTo as number;
      return requireResource(clients.payout?.withdrawals, "withdrawals").list(params);
    },
  },
  {
    name: "cancel_withdrawal",
    description:
      "Cancel a pending withdrawal with a mandatory non-empty reason (1-500 characters). Requires allowWithdrawals opt-in and a Payout key (rk_*).",
    scope: "payout",
    gate: "allowWithdrawals",
    jsonSchema: {
      type: "object",
      properties: {
        withdrawalId: {
          type: "string",
          minLength: 1,
          description: "Withdrawal ID to cancel.",
        },
        reason: {
          type: "string",
          minLength: 1,
          maxLength: 500,
          description: "Non-empty cancellation reason (1-500 characters).",
        },
      },
      required: ["withdrawalId", "reason"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payout?.withdrawals, "withdrawals").cancel(
        input.withdrawalId as string,
        (input.reason as string).trim(),
      );
    },
  },
  {
    name: "simulate_invoice_payment",
    description:
      "Sandbox only: simulate an invoice lifecycle transition ('paid', 'overpaid', 'underpay', 'cancel', 'paid_late').",
    scope: "payment",
    gate: "sandbox",
    jsonSchema: {
      type: "object",
      properties: {
        invoiceId: {
          type: "string",
          minLength: 1,
          description: "Sandbox invoice ID.",
        },
        stage: {
          type: "string",
          enum: SIMULATE_INVOICE_STAGE_VALUES,
          description: "Simulated invoice outcome: paid, overpaid, underpay, cancel, or paid_late.",
        },
      },
      required: ["invoiceId", "stage"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.invoices, "invoices").simulatePayment(
        input.invoiceId as string,
        input.stage as SimulateInvoiceStage,
      );
    },
  },
  {
    name: "simulate_payment_channel_deposit",
    description:
      "Sandbox only: simulate a deposit landing on a payment channel. Omit stage to default to 'confirmed'.",
    scope: "payment",
    gate: "sandbox",
    jsonSchema: {
      type: "object",
      properties: {
        paymentChannelId: {
          type: "string",
          minLength: 1,
          description: "Sandbox payment channel ID.",
        },
        amount: {
          type: "string",
          minLength: 1,
          description: "Deposit amount as a decimal string.",
        },
        currency: {
          type: "string",
          minLength: 1,
          description: "Crypto asset symbol (e.g. 'USDT', 'USDC').",
        },
        network: {
          type: "string",
          minLength: 1,
          description: "Deposit network rail code (e.g. 'TRC20').",
        },
        stage: {
          type: "string",
          enum: SIMULATE_DEPOSIT_STAGE_VALUES,
          description:
            "Optional simulated stage: confirming, reorged, or confirmed (omit to default to confirmed).",
        },
      },
      required: ["paymentChannelId", "amount", "currency", "network"],
      additionalProperties: false,
    },
    run(clients, input) {
      const params: SimulateDepositInput = {
        amount: input.amount as string,
        currency: input.currency as string,
        network: input.network as NetworkCode,
      };
      if (input.stage !== undefined) {
        params.stage = input.stage as SimulateDepositStage;
      }
      return requireResource(clients.payment?.paymentChannels, "paymentChannels").simulateDeposit(
        input.paymentChannelId as string,
        params,
      );
    },
  },
  {
    name: "simulate_refund",
    description:
      "Sandbox only: simulate a terminal refund status ('completed', 'failed', or 'cancelled').",
    scope: "payment",
    gate: "sandbox",
    jsonSchema: {
      type: "object",
      properties: {
        refundId: {
          type: "string",
          minLength: 1,
          description: "Sandbox refund ID.",
        },
        status: {
          type: "string",
          enum: SIMULATE_REFUND_STATUS_VALUES,
          description: "Simulated terminal refund status: completed, failed, or cancelled.",
        },
      },
      required: ["refundId", "status"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payment?.refunds, "refunds").simulate(
        input.refundId as string,
        input.status as SimulateRefundStatus,
      );
    },
  },
  {
    name: "simulate_withdrawal_completion",
    description:
      "Sandbox only: simulate completion of a sandbox withdrawal. Requires a Payout test key (rk_test_*) or enableSandboxTools on payoutClient.",
    scope: "payout",
    gate: "sandbox",
    jsonSchema: {
      type: "object",
      properties: {
        withdrawalId: {
          type: "string",
          minLength: 1,
          description: "Sandbox withdrawal ID.",
        },
      },
      required: ["withdrawalId"],
      additionalProperties: false,
    },
    run(clients, input) {
      return requireResource(clients.payout?.withdrawals, "withdrawals").simulateCompletion(
        input.withdrawalId as string,
      );
    },
  },
];

export const PAYMOS_TOOL_CATALOG_NAMES: readonly PaymosToolName[] = TOOL_CATALOG.map(
  (tool) => tool.name,
);

function createSdkClient(credentials: PaymosKeyCredentials): PaymosClientLike {
  const clientOptions: { apiKey: string; apiSecret: string; baseUrl?: string } = {
    apiKey: credentials.apiKey.trim(),
    apiSecret: credentials.apiSecret,
  };
  if (credentials.baseUrl !== undefined) {
    clientOptions.baseUrl = credentials.baseUrl;
  }
  return new Paymos(clientOptions);
}

function validateCredentials(
  creds: PaymosKeyCredentials,
  expectedPrefix: "pk_" | "rk_",
  label: string,
): { apiKey: string; apiSecret: string; baseUrl?: string } {
  if (typeof creds !== "object" || creds === null) {
    throw new TypeError(`${label} credentials must be an object.`);
  }
  if (typeof creds.apiKey !== "string" || creds.apiKey.trim() === "") {
    throw new TypeError(`${label}.apiKey must be a non-empty string.`);
  }
  if (typeof creds.apiSecret !== "string" || creds.apiSecret.trim() === "") {
    throw new TypeError(`${label}.apiSecret must be a non-empty string.`);
  }
  const trimmedKey = creds.apiKey.trim();
  if (!trimmedKey.startsWith(expectedPrefix)) {
    throw new TypeError(
      `${label}.apiKey must start with '${expectedPrefix}' (Paymos separates Payment 'pk_*' and Payout 'rk_*' keys).`,
    );
  }
  const normalized: { apiKey: string; apiSecret: string; baseUrl?: string } = {
    apiKey: trimmedKey,
    apiSecret: creds.apiSecret,
  };
  if (creds.baseUrl !== undefined) {
    normalized.baseUrl = creds.baseUrl;
  }
  return normalized;
}

export interface ResolvedPaymosToolsContext {
  readonly tools: readonly PaymosToolDefinition[];
  readonly secrets: readonly string[];
  getDisabledReason(toolName: string): string | null;
  isKnownTool(toolName: string): boolean;
}

export function resolvePaymosToolsContext(
  options: PaymosToolsOptions,
): ResolvedPaymosToolsContext {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("PaymosToolsOptions must be an object.");
  }

  const hasShorthand =
    options.apiKey !== undefined ||
    options.apiSecret !== undefined ||
    options.baseUrl !== undefined;
  const hasExplicit =
    options.paymentClient !== undefined ||
    options.payoutClient !== undefined ||
    options.payment !== undefined ||
    options.payout !== undefined;

  if (hasShorthand && hasExplicit) {
    throw new TypeError(
      "Cannot combine shorthand apiKey/apiSecret with payment, payout, paymentClient, or payoutClient.",
    );
  }

  if (options.paymentClient !== undefined && options.payment !== undefined) {
    throw new TypeError("Provide either paymentClient or payment credentials, not both.");
  }

  if (options.payoutClient !== undefined && options.payout !== undefined) {
    throw new TypeError("Provide either payoutClient or payout credentials, not both.");
  }

  const secrets: string[] = [];
  if (options.redactSecrets !== undefined) {
    for (const secret of options.redactSecrets) {
      if (typeof secret === "string" && secret.trim().length > 0) {
        secrets.push(secret);
      }
    }
  }

  let paymentClient: PaymosClientLike | undefined;
  let payoutClient: PaymosClientLike | undefined;
  let paymentIsTestKey = false;
  let payoutIsTestKey = false;

  if (hasShorthand) {
    if (typeof options.apiKey !== "string" || options.apiKey.trim() === "") {
      throw new TypeError("apiKey must be a non-empty string.");
    }
    if (typeof options.apiSecret !== "string" || options.apiSecret.trim() === "") {
      throw new TypeError("apiSecret must be a non-empty string.");
    }
    const trimmedKey = options.apiKey.trim();
    const creds: PaymosKeyCredentials =
      options.baseUrl !== undefined
        ? { apiKey: trimmedKey, apiSecret: options.apiSecret, baseUrl: options.baseUrl }
        : { apiKey: trimmedKey, apiSecret: options.apiSecret };
    secrets.push(options.apiSecret);

    if (trimmedKey.startsWith("pk_")) {
      paymentClient = createSdkClient(creds);
      paymentIsTestKey = trimmedKey.startsWith("pk_test_");
    } else if (trimmedKey.startsWith("rk_")) {
      payoutClient = createSdkClient(creds);
      payoutIsTestKey = trimmedKey.startsWith("rk_test_");
    } else {
      throw new TypeError(
        "Invalid Paymos apiKey prefix: expected 'pk_' (Payment key) or 'rk_' (Payout key).",
      );
    }
  } else {
    if (options.paymentClient !== undefined) {
      if (typeof options.paymentClient !== "object" || options.paymentClient === null) {
        throw new TypeError("paymentClient must be a Paymos client object.");
      }
      paymentClient = options.paymentClient;
    } else if (options.payment !== undefined) {
      const normalized = validateCredentials(options.payment, "pk_", "payment");
      secrets.push(normalized.apiSecret);
      paymentClient = createSdkClient(normalized);
      paymentIsTestKey = normalized.apiKey.startsWith("pk_test_");
    }

    if (options.payoutClient !== undefined) {
      if (typeof options.payoutClient !== "object" || options.payoutClient === null) {
        throw new TypeError("payoutClient must be a Paymos client object.");
      }
      payoutClient = options.payoutClient;
    } else if (options.payout !== undefined) {
      const normalized = validateCredentials(options.payout, "rk_", "payout");
      secrets.push(normalized.apiSecret);
      payoutClient = createSdkClient(normalized);
      payoutIsTestKey = normalized.apiKey.startsWith("rk_test_");
    }
  }

  if (paymentClient === undefined && payoutClient === undefined) {
    throw new TypeError(
      "At least one Paymos Payment (pk_*) or Payout (rk_*) client or credential set is required.",
    );
  }

  const perms = options.permissions ?? {};
  const allowWithdrawals = perms.allowWithdrawals === true;
  const allowRefunds = perms.allowRefunds === true;
  const allowCancellations = perms.allowCancellations === true;
  const allowChannelModeration = perms.allowChannelModeration === true;

  const paymentSandbox =
    paymentClient !== undefined &&
    (perms.enableSandboxTools !== undefined ? perms.enableSandboxTools === true : paymentIsTestKey);
  const payoutSandbox =
    payoutClient !== undefined &&
    (perms.enableSandboxTools !== undefined ? perms.enableSandboxTools === true : payoutIsTestKey);

  const clients: { payment?: PaymosClientLike; payout?: PaymosClientLike } = {};
  if (paymentClient !== undefined) {
    clients.payment = paymentClient;
  }
  if (payoutClient !== undefined) {
    clients.payout = payoutClient;
  }

  const catalogByName = new Map<string, InternalToolSpec>();
  for (const spec of TOOL_CATALOG) {
    catalogByName.set(spec.name, spec);
  }

  function disabledReasonForSpec(spec: InternalToolSpec): string | null {
    if (spec.scope === "payment" && paymentClient === undefined) {
      return `Tool '${spec.name}' requires a Payment API key (pk_*) or paymentClient.`;
    }
    if (spec.scope === "payout" && payoutClient === undefined) {
      return `Tool '${spec.name}' requires a Payout API key (rk_*) or payoutClient.`;
    }

    switch (spec.gate) {
      case "default":
        return null;
      case "allowWithdrawals":
        return allowWithdrawals
          ? null
          : `Tool '${spec.name}' is disabled by default. Set permissions.allowWithdrawals: true to enable withdrawal operations.`;
      case "allowRefunds":
        return allowRefunds
          ? null
          : `Tool '${spec.name}' is disabled by default. Set permissions.allowRefunds: true to enable refund creation.`;
      case "allowCancellations":
        return allowCancellations
          ? null
          : `Tool '${spec.name}' is disabled by default. Set permissions.allowCancellations: true to enable invoice cancellations.`;
      case "allowChannelModeration":
        return allowChannelModeration
          ? null
          : `Tool '${spec.name}' is disabled by default. Set permissions.allowChannelModeration: true to enable payment channel moderation.`;
      case "sandbox":
        if (spec.scope === "payment" && !paymentSandbox) {
          return `Tool '${spec.name}' is a Sandbox-only payment tool. Use a pk_test_* key or pass permissions.enableSandboxTools: true.`;
        }
        if (spec.scope === "payout" && !payoutSandbox) {
          return `Tool '${spec.name}' is a Sandbox-only payout tool. Use an rk_test_* key or pass permissions.enableSandboxTools: true.`;
        }
        return null;
    }
  }

  const enabledTools: PaymosToolDefinition[] = [];
  for (const spec of TOOL_CATALOG) {
    if (disabledReasonForSpec(spec) !== null) {
      continue;
    }

    enabledTools.push({
      name: spec.name,
      description: spec.description,
      scope: spec.scope,
      gate: spec.gate,
      jsonSchema: spec.jsonSchema,
      async execute(rawInput?: Record<string, unknown>): Promise<unknown> {
        const validated = validateToolInput(spec.name, spec.jsonSchema, rawInput);
        try {
          return await spec.run(clients, validated);
        } catch (error) {
          if (error instanceof PaymosToolError) {
            throw error;
          }
          const sanitized = sanitizeToolError(error, secrets);
          const details: { status?: number; field?: string } = {};
          if (sanitized.status !== undefined) {
            details.status = sanitized.status;
          }
          if (sanitized.field !== undefined) {
            details.field = sanitized.field;
          }
          throw new PaymosToolError(sanitized.message, sanitized.code, details);
        }
      },
    });
  }

  return {
    tools: enabledTools,
    secrets,
    isKnownTool(toolName: string): boolean {
      return catalogByName.has(toolName);
    },
    getDisabledReason(toolName: string): string | null {
      const spec = catalogByName.get(toolName);
      if (spec === undefined) {
        return null;
      }
      return disabledReasonForSpec(spec);
    },
  };
}

/**
 * Creates a key-scoped, least-privilege catalog of Paymos Merchant API tools.
 *
 * - Payment (`pk_*`) and Payout (`rk_*`) key boundaries are enforced before exposing tools.
 * - Money-moving and destructive operations remain disabled unless explicitly enabled via `permissions`.
 * - Sandbox simulation tools auto-enable strictly per test key scope (`pk_test_*` / `rk_test_*`)
 *   when initialized with credentials, or via explicit `permissions.enableSandboxTools: true`.
 */
export function createPaymosTools(options: PaymosToolsOptions): PaymosToolDefinition[] {
  return [...resolvePaymosToolsContext(options).tools];
}
