import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Paymos } from "@paymos/sdk";
import { describe, expect, it, vi } from "vitest";
import {
  createPaymosLangChainTools,
  createPaymosOpenAITools,
  createPaymosTools,
  createPaymosVercelTools,
  createPaymosVercelV4Tools,
  PAYMOS_TOOL_CATALOG_NAMES,
  PaymosToolError,
  redactSecrets,
  sanitizeToolError,
  toDynamicStructuredTools,
  ToolValidationError,
  VERCEL_AI_SCHEMA_SYMBOL,
  type PaymosClientLike,
  type PaymosToolDefinition,
} from "../src/index.js";

function createMockClients() {
  const paymentClient = {
    invoices: {
      create: vi.fn(async (params: unknown) => ({ invoiceId: "inv_1", params })),
      get: vi.fn(async (invoiceId: string) => ({ invoiceId, status: "paid" })),
      list: vi.fn(async (params: unknown) => ({ items: [], nextCursor: null, params })),
      cancel: vi.fn(async (invoiceId: string, reason: string) => ({
        invoiceId,
        status: "cancelled",
        reason,
      })),
      confirmPayment: vi.fn(async (invoiceId: string, params: unknown) => ({
        invoiceId,
        status: "awaiting_payment",
        params,
      })),
      simulatePayment: vi.fn(async (invoiceId: string, stage: string) => ({
        invoiceId,
        status: stage,
      })),
    },
    paymentChannels: {
      create: vi.fn(async (params: unknown) => ({ id: "pc_1", params })),
      get: vi.fn(async (paymentChannelId: string) => ({ id: paymentChannelId, status: "active" })),
      list: vi.fn(async (params: unknown) => ({ items: [], nextCursor: null, params })),
      block: vi.fn(async (paymentChannelId: string) => ({
        id: paymentChannelId,
        status: "blocked",
      })),
      unblock: vi.fn(async (paymentChannelId: string) => ({
        id: paymentChannelId,
        status: "active",
      })),
      simulateDeposit: vi.fn(async (paymentChannelId: string, params: unknown) => ({
        id: "pcd_1",
        paymentChannelId,
        params,
      })),
    },
    paymentChannelDeposits: {
      get: vi.fn(async (depositId: string) => ({ id: depositId, status: "confirmed" })),
      read: vi.fn(async (params: unknown) => ({ items: [], nextCursor: "cur_1", params })),
    },
    refunds: {
      create: vi.fn(async (invoiceId: string, mode: string, externalOrderId: string) => ({
        withdrawalId: "ref_1",
        invoiceId,
        mode,
        externalOrderId,
      })),
      get: vi.fn(async (refundId: string) => ({ withdrawalId: refundId, status: "completed" })),
      list: vi.fn(async (params: unknown) => ({ items: [], nextCursor: null, params })),
      simulate: vi.fn(async (refundId: string, status: string) => ({
        withdrawalId: refundId,
        status,
      })),
    },
    balances: {
      get: vi.fn(async () => {
        throw new Error("403 payout_key_required");
      }),
    },
    withdrawals: {
      create: vi.fn(async () => {
        throw new Error("403 payout_key_required");
      }),
      get: vi.fn(async () => {
        throw new Error("403 payout_key_required");
      }),
      list: vi.fn(async () => {
        throw new Error("403 payout_key_required");
      }),
      cancel: vi.fn(async () => {
        throw new Error("403 payout_key_required");
      }),
      simulateCompletion: vi.fn(async () => {
        throw new Error("403 payout_key_required");
      }),
    },
    system: {
      time: vi.fn(async () => ({ serverTime: 1_760_000_000 })),
    },
  } satisfies PaymosClientLike;

  const payoutClient = {
    balances: {
      get: vi.fn(async () => [{ currency: "USDT", available: "250.50" }]),
    },
    withdrawals: {
      create: vi.fn(async (params: unknown) => ({ withdrawalId: "wd_1", params })),
      get: vi.fn(async (withdrawalId: string) => ({ withdrawalId, status: "completed" })),
      list: vi.fn(async (params: unknown) => ({ items: [], nextCursor: null, params })),
      cancel: vi.fn(async (withdrawalId: string, reason: string) => ({
        withdrawalId,
        status: "cancelled",
        reason,
      })),
      simulateCompletion: vi.fn(async (withdrawalId: string) => ({
        withdrawalId,
        status: "completed",
      })),
    },
    system: {
      time: vi.fn(async () => ({ serverTime: 1_760_000_001 })),
    },
  } satisfies PaymosClientLike;

  return { paymentClient, payoutClient };
}

function getTool(tools: readonly PaymosToolDefinition[], name: string): PaymosToolDefinition {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`Expected tool '${name}' to be registered.`);
  }
  return found;
}

describe("@paymos/ai-tools", () => {
  it("respects Payment/Payout key scopes and omits sensitive tools by default", () => {
    const { paymentClient, payoutClient } = createMockClients();

    const dualTools = createPaymosTools({ paymentClient, payoutClient });
    const dualNames = dualTools.map((t) => t.name);

    expect(dualNames).toHaveLength(15);
    expect(dualNames).toEqual([
      "get_server_time",
      "create_invoice",
      "get_invoice",
      "list_invoices",
      "confirm_invoice_payment",
      "create_payment_channel",
      "get_payment_channel",
      "list_payment_channels",
      "get_payment_channel_deposit",
      "read_payment_channel_deposits",
      "get_refund",
      "list_refunds",
      "get_balances",
      "get_withdrawal",
      "list_withdrawals",
    ]);

    for (const sensitive of [
      "create_withdrawal",
      "cancel_withdrawal",
      "create_refund",
      "cancel_invoice",
      "block_payment_channel",
      "unblock_payment_channel",
      "simulate_invoice_payment",
      "simulate_payment_channel_deposit",
      "simulate_refund",
      "simulate_withdrawal_completion",
    ]) {
      expect(dualNames).not.toContain(sensitive);
    }

    const paymentOnly = createPaymosTools({ paymentClient }).map((t) => t.name);
    expect(paymentOnly).toHaveLength(12);
    expect(paymentOnly).toContain("get_server_time");
    expect(paymentOnly).toContain("create_invoice");
    expect(paymentOnly).not.toContain("get_balances");
    expect(paymentOnly).not.toContain("get_withdrawal");
    expect(paymentOnly).not.toContain("list_withdrawals");

    const paymentShorthand = createPaymosTools({
      apiKey: "pk_live_abc123",
      apiSecret: "sk_live_secret123",
    }).map((t) => t.name);
    expect(paymentShorthand).toEqual(paymentOnly);

    const payoutOnly = createPaymosTools({ payoutClient }).map((t) => t.name);
    expect(payoutOnly).toEqual([
      "get_server_time",
      "get_balances",
      "get_withdrawal",
      "list_withdrawals",
    ]);

    const payoutShorthand = createPaymosTools({
      apiKey: "rk_live_abc123",
      apiSecret: "sk_live_secret123",
    }).map((t) => t.name);
    expect(payoutShorthand).toEqual(payoutOnly);

    // Invalid / ambiguous option combinations fail fast with TypeError.
    expect(() => createPaymosTools({})).toThrow(TypeError);
    expect(() =>
      createPaymosTools({
        paymentClient,
        payment: { apiKey: "pk_live_1", apiSecret: "sk_live_1" },
      }),
    ).toThrow(TypeError);
    expect(() =>
      createPaymosTools({
        payoutClient,
        payout: { apiKey: "rk_live_1", apiSecret: "sk_live_1" },
      }),
    ).toThrow(TypeError);
    expect(() =>
      createPaymosTools({
        payment: { apiKey: "rk_live_wrong_scope", apiSecret: "sk_live_1" },
      }),
    ).toThrow(TypeError);
    expect(() =>
      createPaymosTools({
        payout: { apiKey: "pk_live_wrong_scope", apiSecret: "sk_live_1" },
      }),
    ).toThrow(TypeError);
    expect(() =>
      createPaymosTools({
        apiKey: "invalid_key_123",
        apiSecret: "sk_live_1",
      }),
    ).toThrow(TypeError);
    expect(() =>
      createPaymosTools({
        apiKey: "pk_live_123",
        apiSecret: "sk_live_1",
        payoutClient,
      }),
    ).toThrow(TypeError);
  });

  it("enables opt-in sensitive tools on matching clients", async () => {
    const { paymentClient, payoutClient } = createMockClients();

    const tools = createPaymosTools({
      paymentClient,
      payoutClient,
      permissions: {
        allowWithdrawals: true,
        allowRefunds: true,
        allowCancellations: true,
        allowChannelModeration: true,
      },
    });

    expect(tools).toHaveLength(21);

    await getTool(tools, "create_withdrawal").execute({
      destinationAddress: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
      network: "TRC20",
      currency: "USDT",
      amount: "50.00",
      externalOrderId: "payout_1",
    });
    expect(payoutClient.withdrawals.create).toHaveBeenCalledWith({
      destinationAddress: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
      network: "TRC20",
      currency: "USDT",
      amount: "50.00",
      externalOrderId: "payout_1",
    });
    expect(paymentClient.withdrawals.create).not.toHaveBeenCalled();

    await getTool(tools, "cancel_withdrawal").execute({
      withdrawalId: "wd_1",
      reason: "  duplicate request  ",
    });
    expect(payoutClient.withdrawals.cancel).toHaveBeenCalledWith("wd_1", "duplicate request");
    expect(paymentClient.withdrawals.cancel).not.toHaveBeenCalled();

    // Critical SDK signature: refunds.create takes 3 POSITIONAL arguments (invoiceId, mode, externalOrderId).
    await getTool(tools, "create_refund").execute({
      invoiceId: "inv_1",
      mode: "full",
      externalOrderId: "ref_order_1",
    });
    expect(paymentClient.refunds.create).toHaveBeenCalledWith("inv_1", "full", "ref_order_1");

    await getTool(tools, "cancel_invoice").execute({
      invoiceId: "inv_1",
      reason: "  customer cancelled  ",
    });
    expect(paymentClient.invoices.cancel).toHaveBeenCalledWith("inv_1", "customer cancelled");

    await getTool(tools, "block_payment_channel").execute({ paymentChannelId: "pc_1" });
    expect(paymentClient.paymentChannels.block).toHaveBeenCalledWith("pc_1");

    await getTool(tools, "unblock_payment_channel").execute({ paymentChannelId: "pc_1" });
    expect(paymentClient.paymentChannels.unblock).toHaveBeenCalledWith("pc_1");

    // Enabling allowWithdrawals with only paymentClient MUST NOT expose payout tools.
    const paymentOnlyWithAllPerms = createPaymosTools({
      paymentClient,
      permissions: {
        allowWithdrawals: true,
        allowRefunds: true,
        allowCancellations: true,
        allowChannelModeration: true,
      },
    }).map((t) => t.name);
    expect(paymentOnlyWithAllPerms).not.toContain("create_withdrawal");
    expect(paymentOnlyWithAllPerms).not.toContain("cancel_withdrawal");
    expect(paymentOnlyWithAllPerms).toContain("create_refund");
    expect(paymentOnlyWithAllPerms).toContain("cancel_invoice");
  });

  it("auto-enables sandbox simulators strictly per test key scope", async () => {
    const pkTestNames = createPaymosTools({
      apiKey: "pk_test_12345",
      apiSecret: "sk_test_secret",
    }).map((t) => t.name);
    expect(pkTestNames).toContain("simulate_invoice_payment");
    expect(pkTestNames).toContain("simulate_payment_channel_deposit");
    expect(pkTestNames).toContain("simulate_refund");
    expect(pkTestNames).not.toContain("simulate_withdrawal_completion");
    expect(pkTestNames).toHaveLength(15);

    const rkTestNames = createPaymosTools({
      apiKey: "rk_test_12345",
      apiSecret: "sk_test_secret",
    }).map((t) => t.name);
    expect(rkTestNames).toContain("simulate_withdrawal_completion");
    expect(rkTestNames).not.toContain("simulate_invoice_payment");
    expect(rkTestNames).not.toContain("simulate_payment_channel_deposit");
    expect(rkTestNames).not.toContain("simulate_refund");
    expect(rkTestNames).toHaveLength(5);

    // Dual test credentials + all opt-in flags expose all 25 catalog tools.
    const all25 = createPaymosTools({
      payment: { apiKey: "pk_test_123", apiSecret: "sk_test_1" },
      payout: { apiKey: "rk_test_456", apiSecret: "sk_test_2" },
      permissions: {
        allowWithdrawals: true,
        allowRefunds: true,
        allowCancellations: true,
        allowChannelModeration: true,
      },
    }).map((t) => t.name);
    expect(all25).toHaveLength(25);
    expect(all25).toEqual([...PAYMOS_TOOL_CATALOG_NAMES]);

    // Live keys and prebuilt Paymos SDK instances default to 0 simulators.
    const pkLiveNames = createPaymosTools({
      apiKey: "pk_live_12345",
      apiSecret: "sk_live_secret",
    }).map((t) => t.name);
    expect(pkLiveNames.filter((n) => n.startsWith("simulate_"))).toHaveLength(0);

    const realPrebuilt = new Paymos({
      apiKey: "pk_test_prebuilt",
      apiSecret: "sk_test_prebuilt",
    });
    const prebuiltDefaultNames = createPaymosTools({ paymentClient: realPrebuilt }).map(
      (t) => t.name,
    );
    expect(prebuiltDefaultNames.filter((n) => n.startsWith("simulate_"))).toHaveLength(0);

    // Explicit enableSandboxTools: false overrides pk_test_* auto-detection.
    const disabledTestNames = createPaymosTools({
      apiKey: "pk_test_12345",
      apiSecret: "sk_test_secret",
      permissions: { enableSandboxTools: false },
    }).map((t) => t.name);
    expect(disabledTestNames.filter((n) => n.startsWith("simulate_"))).toHaveLength(0);

    // Prebuilt paymentClient + explicit enableSandboxTools: true enables ONLY 3 payment simulators.
    const { paymentClient, payoutClient } = createMockClients();
    const sandboxPaymentTools = createPaymosTools({
      paymentClient,
      permissions: { enableSandboxTools: true },
    });
    expect(sandboxPaymentTools.map((t) => t.name).filter((n) => n.startsWith("simulate_"))).toEqual(
      ["simulate_invoice_payment", "simulate_payment_channel_deposit", "simulate_refund"],
    );

    // simulate_payment_channel_deposit omits stage when unset (never sends null or "").
    const simDeposit = getTool(sandboxPaymentTools, "simulate_payment_channel_deposit");
    await simDeposit.execute({
      paymentChannelId: "pc_1",
      amount: "25.00",
      currency: "USDT",
      network: "TRC20",
    });
    const firstCallParams = paymentClient.paymentChannels.simulateDeposit.mock.calls[0]?.[1];
    expect(firstCallParams).toEqual({
      amount: "25.00",
      currency: "USDT",
      network: "TRC20",
    });
    expect(
      typeof firstCallParams === "object" &&
        firstCallParams !== null &&
        "stage" in firstCallParams,
    ).toBe(false);

    await simDeposit.execute({
      paymentChannelId: "pc_1",
      amount: "25.00",
      currency: "USDT",
      network: "TRC20",
      stage: "confirming",
    });
    expect(paymentClient.paymentChannels.simulateDeposit).toHaveBeenNthCalledWith(2, "pc_1", {
      amount: "25.00",
      currency: "USDT",
      network: "TRC20",
      stage: "confirming",
    });

    await expect(
      simDeposit.execute({
        paymentChannelId: "pc_1",
        amount: "25.00",
        currency: "USDT",
        network: "TRC20",
        stage: "",
      }),
    ).rejects.toThrow(ToolValidationError);

    await expect(
      simDeposit.execute({
        paymentChannelId: "pc_1",
        amount: "25.00",
        currency: "USDT",
        network: "TRC20",
        stage: null as unknown as string,
      }),
    ).rejects.toThrow(ToolValidationError);

    // Prebuilt payoutClient + explicit enableSandboxTools: true enables simulate_withdrawal_completion.
    const sandboxPayoutTools = createPaymosTools({
      payoutClient,
      permissions: { enableSandboxTools: true },
    });
    await getTool(sandboxPayoutTools, "simulate_withdrawal_completion").execute({
      withdrawalId: "wd_99",
    });
    expect(payoutClient.withdrawals.simulateCompletion).toHaveBeenCalledWith("wd_99");
  });

  it("Vercel AI SDK v5 and v4 adapters", async () => {
    const { paymentClient } = createMockClients();

    const v5Tools = createPaymosVercelTools({ paymentClient });
    const v5CreateInvoice = v5Tools.create_invoice;
    expect(v5CreateInvoice).toBeDefined();
    expect("inputSchema" in v5CreateInvoice!).toBe(true);
    expect("parameters" in v5CreateInvoice!).toBe(false);

    const v5Schema = v5CreateInvoice!.inputSchema;
    expect(v5Schema[VERCEL_AI_SCHEMA_SYMBOL]).toBe(true);
    expect(v5Schema[Symbol.for("vercel.ai.schema")]).toBe(true);
    expect(v5Schema.jsonSchema.type).toBe("object");
    expect(v5Schema["~standard"].version).toBe(1);
    expect(v5Schema["~standard"].vendor).toBe("paymos");
    expect(v5Schema["~standard"].jsonSchema.input()).toBe(v5Schema.jsonSchema);
    expect(v5Schema["~standard"].jsonSchema.output()).toBe(v5Schema.jsonSchema);

    expect(v5Schema.validate({ amount: "10" }).success).toBe(false);
    expect(
      v5Schema.validate({
        projectId: "prj_1",
        amount: "49.95",
        currency: "USD",
        externalOrderId: "ord_1",
      }).success,
    ).toBe(true);

    const v5Result = await v5CreateInvoice!.execute({
      projectId: "prj_1",
      amount: "49.95",
      currency: "USD",
      externalOrderId: "ord_1",
      products: [
        {
          title: "Pro Plan",
          quantity: 1,
          unitAmount: "49.95",
          description: "Monthly license",
        },
      ],
    });
    expect(v5Result).toMatchObject({ invoiceId: "inv_1" });
    expect(paymentClient.invoices.create).toHaveBeenCalledWith({
      projectId: "prj_1",
      amount: "49.95",
      currency: "USD",
      externalOrderId: "ord_1",
      products: [
        {
          title: "Pro Plan",
          quantity: 1,
          unitAmount: "49.95",
          description: "Monthly license",
        },
      ],
    });

    // Optional user-supplied `jsonSchema` helper (e.g. from `ai`).
    const customJsonSchema = vi.fn((schema: unknown) => ({ customWrapped: true, schema }));
    const customV5Tools = createPaymosVercelTools({
      paymentClient,
      jsonSchema: customJsonSchema,
    });
    expect(customJsonSchema).toHaveBeenCalledTimes(12);
    expect(customV5Tools.create_invoice?.inputSchema).toMatchObject({ customWrapped: true });

    // Vercel AI SDK v4 adapter exposes `parameters` (not `inputSchema`).
    const v4Tools = createPaymosVercelV4Tools({ paymentClient });
    const v4CreateInvoice = v4Tools.create_invoice;
    expect(v4CreateInvoice).toBeDefined();
    expect("parameters" in v4CreateInvoice!).toBe(true);
    expect("inputSchema" in v4CreateInvoice!).toBe(false);
    expect(v4CreateInvoice!.parameters[Symbol.for("vercel.ai.schema")]).toBe(true);

    await v4CreateInvoice!.execute({
      projectId: "prj_2",
      amount: "19.00",
      currency: "USDT",
      externalOrderId: "ord_2",
    });
    expect(paymentClient.invoices.create).toHaveBeenCalledWith({
      projectId: "prj_2",
      amount: "19.00",
      currency: "USDT",
      externalOrderId: "ord_2",
    });

    // Missing required fields throw ToolValidationError with 0 additional SDK calls.
    const callsBefore = paymentClient.invoices.create.mock.calls.length;
    await expect(v5CreateInvoice!.execute({ amount: "10" })).rejects.toThrow(ToolValidationError);
    expect(paymentClient.invoices.create.mock.calls.length).toBe(callsBefore);
  });

  it("OpenAI dispatcher rejects invalid input and redacts secrets by pattern", async () => {
    const { paymentClient } = createMockClients();

    const openai = createPaymosOpenAITools({
      paymentClient,
      permissions: { allowCancellations: true },
    });

    expect(openai.tools).toHaveLength(13);
    expect(openai.responsesTools).toHaveLength(13);
    expect(openai.tools[0]?.type).toBe("function");
    expect(openai.tools[0]?.function.name).toBe("get_server_time");
    expect(openai.responsesTools[0]).toMatchObject({
      type: "function",
      name: "get_server_time",
      strict: false,
    });

    // Unknown tool -> structured refusal, 0 SDK calls.
    const unknownRes = await openai.handleToolCall("nonexistent_tool", "{}");
    expect(unknownRes.ok).toBe(false);
    if (!unknownRes.ok) {
      expect(unknownRes.error.code).toBe("unknown_tool");
    }

    // Disabled / out-of-scope tools -> tool_permission_denied, 0 SDK calls.
    const disabledWithdraw = await openai.handleToolCall("create_withdrawal", "{}");
    expect(disabledWithdraw.ok).toBe(false);
    if (!disabledWithdraw.ok) {
      expect(disabledWithdraw.error.code).toBe("tool_permission_denied");
    }
    const outOfScopeBalance = await openai.handleToolCall("get_balances", "{}");
    expect(outOfScopeBalance.ok).toBe(false);
    if (!outOfScopeBalance.ok) {
      expect(outOfScopeBalance.error.code).toBe("tool_permission_denied");
    }

    // Malformed JSON -> invalid_json, 0 SDK calls.
    const badJson = await openai.handleToolCall("create_invoice", "{not valid json");
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.error.code).toBe("invalid_json");
    }

    // Missing required fields -> tool_validation_error, 0 SDK calls.
    const missingRequired = await openai.handleToolCall(
      "create_invoice",
      JSON.stringify({ amount: "10.00" }),
    );
    expect(missingRequired.ok).toBe(false);
    if (!missingRequired.ok) {
      expect(missingRequired.error.code).toBe("tool_validation_error");
    }
    expect(paymentClient.invoices.create).not.toHaveBeenCalled();

    // Whitespace-only cancellation reason -> tool_validation_error, 0 SDK calls.
    const blankReason = await openai.handleToolCall("cancel_invoice", {
      invoiceId: "inv_1",
      reason: "   ",
    });
    expect(blankReason.ok).toBe(false);
    if (!blankReason.ok) {
      expect(blankReason.error.code).toBe("tool_validation_error");
    }
    expect(paymentClient.invoices.cancel).not.toHaveBeenCalled();

    // SDK error on a prebuilt paymentClient (no explicit apiSecret available) still redacts all secret patterns.
    paymentClient.invoices.get.mockRejectedValueOnce(
      new Error(
        "Request failed: key=sk_test_secret123 prod=sk_live_prod999 payout=rk_live_payout888 " +
          "hook=whsec_hook777 auth=HMAC-SHA256 pk_live_abc:Base64Sig== token=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      ),
    );
    const leaked = await openai.handleToolCall("get_invoice", { invoiceId: "inv_secret" });
    expect(leaked.ok).toBe(false);
    if (!leaked.ok) {
      expect(leaked.error.message).toContain("[REDACTED]");
      expect(leaked.error.message).not.toContain("sk_test_secret123");
      expect(leaked.error.message).not.toContain("sk_live_prod999");
      expect(leaked.error.message).not.toContain("rk_live_payout888");
      expect(leaked.error.message).not.toContain("whsec_hook777");
      expect(leaked.error.message).not.toContain("Base64Sig==");
      expect(leaked.error.message).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    }

    // Explicit secrets passed to sanitizeToolError / redactSecrets are also redacted.
    const explicitSanitized = sanitizeToolError(
      new Error("Upstream rejected raw-custom-secret-value-42"),
      ["raw-custom-secret-value-42"],
    );
    expect(explicitSanitized.message).toBe("Upstream rejected [REDACTED]");
    expect(redactSecrets("Bearer abc.def.ghi")).toBe("[REDACTED]");
  });

  it("LangChain.js adapter invokes get_balances", async () => {
    const { paymentClient, payoutClient } = createMockClients();

    const lcTools = createPaymosLangChainTools({ payoutClient });
    expect(lcTools.map((t) => t.name)).toEqual([
      "get_server_time",
      "get_balances",
      "get_withdrawal",
      "list_withdrawals",
    ]);

    const getBalances = lcTools.find((t) => t.name === "get_balances");
    expect(getBalances).toBeDefined();
    expect(getBalances!.description).toContain("Payout");
    expect(getBalances!.schema.type).toBe("object");

    const invokeOutput = await getBalances!.invoke({});
    expect(JSON.parse(invokeOutput)).toEqual([{ currency: "USDT", available: "250.50" }]);
    expect(payoutClient.balances.get).toHaveBeenCalledTimes(1);

    const callOutput = await getBalances!.call("{}");
    expect(JSON.parse(callOutput)).toEqual([{ currency: "USDT", available: "250.50" }]);
    expect(payoutClient.balances.get).toHaveBeenCalledTimes(2);

    // Dual-client LangChain tools still route get_balances strictly to payoutClient.
    const dualLc = createPaymosLangChainTools({ paymentClient, payoutClient });
    const dualBalances = dualLc.find((t) => t.name === "get_balances");
    expect(dualBalances).toBeDefined();
    await dualBalances!.invoke({});
    expect(paymentClient.balances.get).not.toHaveBeenCalled();

    // toDynamicStructuredTools helper constructs framework tool wrappers.
    class FakeDynamicStructuredTool {
      readonly name: string;
      readonly description: string;
      readonly schema: unknown;
      readonly func: (input: Record<string, unknown>) => Promise<string>;

      constructor(fields: {
        name: string;
        description: string;
        schema: unknown;
        func: (input: Record<string, unknown>) => Promise<string>;
      }) {
        this.name = fields.name;
        this.description = fields.description;
        this.schema = fields.schema;
        this.func = fields.func;
      }
    }

    const dynamicTools = toDynamicStructuredTools(lcTools, FakeDynamicStructuredTool);
    expect(dynamicTools).toHaveLength(4);
    const dynamicBalances = dynamicTools.find((t) => t.name === "get_balances");
    expect(dynamicBalances).toBeDefined();
    const wrappedResult = await dynamicBalances!.func({});
    expect(JSON.parse(wrappedResult)).toEqual([{ currency: "USDT", available: "250.50" }]);
  });

  it("enforces exact SDK call contracts for confirmPayment, list_refunds RFC 3339, and direct error redaction", async () => {
    const { paymentClient, payoutClient } = createMockClients();
    const tools = createPaymosTools({
      paymentClient,
      payoutClient,
      permissions: { enableSandboxTools: true },
    });

    await getTool(tools, "get_server_time").execute({});
    expect(paymentClient.system.time).toHaveBeenCalledTimes(1);

    await getTool(tools, "confirm_invoice_payment").execute({
      invoiceId: "inv_42",
      currency: "USDC",
      network: "ARBITRUM",
    });
    expect(paymentClient.invoices.confirmPayment).toHaveBeenCalledWith("inv_42", {
      currency: "USDC",
      network: "ARBITRUM",
    });

    await getTool(tools, "list_refunds").execute({
      invoiceId: "inv_42",
      createdFrom: "2026-11-01T00:00:00Z",
      createdTo: "2026-12-01T00:00:00+03:00",
      limit: 25,
    });
    expect(paymentClient.refunds.list).toHaveBeenCalledWith({
      invoiceId: "inv_42",
      createdFrom: "2026-11-01T00:00:00Z",
      createdTo: "2026-12-01T00:00:00+03:00",
      limit: 25,
    });

    // Reject numeric Unix timestamp or invalid date string for list_refunds.createdFrom.
    await expect(
      getTool(tools, "list_refunds").execute({
        createdFrom: 1_760_000_000 as unknown as string,
      }),
    ).rejects.toThrow(ToolValidationError);
    await expect(
      getTool(tools, "list_refunds").execute({
        createdFrom: "2026-02-30T00:00:00Z",
      }),
    ).rejects.toThrow(ToolValidationError);

    await getTool(tools, "create_payment_channel").execute({
      projectId: "prj_1",
      externalId: "cust_42",
    });
    expect(paymentClient.paymentChannels.create).toHaveBeenCalledWith({
      projectId: "prj_1",
      externalId: "cust_42",
    });

    await getTool(tools, "read_payment_channel_deposits").execute({
      cursor: "cur_0",
      confirmedFrom: 1_760_000_000,
      limit: 50,
    });
    expect(paymentClient.paymentChannelDeposits.read).toHaveBeenCalledWith({
      cursor: "cur_0",
      confirmedFrom: 1_760_000_000,
      limit: 50,
    });

    await getTool(tools, "simulate_invoice_payment").execute({
      invoiceId: "inv_42",
      stage: "paid_late",
    });
    expect(paymentClient.invoices.simulatePayment).toHaveBeenCalledWith("inv_42", "paid_late");

    await getTool(tools, "simulate_refund").execute({
      refundId: "ref_1",
      status: "completed",
    });
    expect(paymentClient.refunds.simulate).toHaveBeenCalledWith("ref_1", "completed");

    // Direct tool.execute() redacts secrets in rethrown PaymosToolError.
    paymentClient.invoices.get.mockRejectedValueOnce(
      new Error("Failed using sk_test_direct999 and Bearer secretToken123"),
    );
    let caught: unknown;
    try {
      await getTool(tools, "get_invoice").execute({ invoiceId: "inv_err" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PaymosToolError);
    expect((caught as Error).message).toContain("[REDACTED]");
    expect((caught as Error).message).not.toContain("sk_test_direct999");
    expect((caught as Error).message).not.toContain("secretToken123");
  });

  it("preserves Error instanceof across built dist ESM and CJS subpath entrypoints", async () => {
    const distDir = resolve(process.cwd(), "dist");
    expect(existsSync(resolve(distDir, "index.js"))).toBe(true);
    expect(existsSync(resolve(distDir, "index.cjs"))).toBe(true);

    const esmRoot = (await import(pathToFileURL(resolve(distDir, "index.js")).href)) as {
      PaymosToolError: typeof PaymosToolError;
      ToolValidationError: typeof ToolValidationError;
      ToolPermissionError: new (...args: never[]) => Error;
    };
    const esmAiSdk = (await import(
      pathToFileURL(resolve(distDir, "adapters/ai-sdk.js")).href
    )) as {
      createPaymosVercelTools: typeof createPaymosVercelTools;
    };
    const esmLangChain = (await import(
      pathToFileURL(resolve(distDir, "adapters/langchain.js")).href
    )) as {
      createPaymosLangChainTools: typeof createPaymosLangChainTools;
    };

    const req = createRequire(import.meta.url);
    const cjsRoot = req(resolve(distDir, "index.cjs")) as typeof esmRoot;
    const cjsAiSdk = req(resolve(distDir, "adapters/ai-sdk.cjs")) as typeof esmAiSdk;
    const cjsLangChain = req(resolve(distDir, "adapters/langchain.cjs")) as typeof esmLangChain;

    const { paymentClient } = createMockClients();

    const captureRejection = async (fn: () => Promise<unknown>): Promise<unknown> => {
      try {
        await fn();
      } catch (error) {
        return error;
      }
      throw new Error("Expected promise rejection");
    };

    // ESM subpath adapters vs ESM root and CJS root error classes
    const esmVercelValidation = await captureRejection(() =>
      esmAiSdk.createPaymosVercelTools({ paymentClient }).create_invoice!.execute({}),
    );
    expect(esmVercelValidation).toBeInstanceOf(esmRoot.ToolValidationError);
    expect(esmVercelValidation).toBeInstanceOf(esmRoot.PaymosToolError);
    expect(esmVercelValidation).toBeInstanceOf(cjsRoot.ToolValidationError);
    expect(esmVercelValidation).not.toBeInstanceOf(esmRoot.ToolPermissionError);

    paymentClient.invoices.get.mockRejectedValueOnce(new Error("boom sk_test_dist999"));
    const esmVercelRuntime = await captureRejection(() =>
      esmAiSdk.createPaymosVercelTools({ paymentClient }).get_invoice!.execute({ invoiceId: "inv_1" }),
    );
    expect(esmVercelRuntime).toBeInstanceOf(esmRoot.PaymosToolError);
    expect(esmVercelRuntime).toBeInstanceOf(cjsRoot.PaymosToolError);
    expect((esmVercelRuntime as Error).message).not.toContain("sk_test_dist999");

    const esmLcTools = esmLangChain.createPaymosLangChainTools({ paymentClient });
    const esmLcCreate = esmLcTools.find((t) => t.name === "create_invoice")!;
    const esmLcValidation = await captureRejection(() => esmLcCreate.invoke({}));
    expect(esmLcValidation).toBeInstanceOf(esmRoot.ToolValidationError);
    expect(esmLcValidation).toBeInstanceOf(esmRoot.PaymosToolError);

    // CJS subpath adapters vs CJS root and ESM root error classes
    const cjsVercelValidation = await captureRejection(() =>
      cjsAiSdk.createPaymosVercelTools({ paymentClient }).create_invoice!.execute({}),
    );
    expect(cjsVercelValidation).toBeInstanceOf(cjsRoot.ToolValidationError);
    expect(cjsVercelValidation).toBeInstanceOf(cjsRoot.PaymosToolError);
    expect(cjsVercelValidation).toBeInstanceOf(esmRoot.ToolValidationError);

    const cjsLcTools = cjsLangChain.createPaymosLangChainTools({ paymentClient });
    const cjsLcCreate = cjsLcTools.find((t) => t.name === "create_invoice")!;
    const cjsLcValidation = await captureRejection(() => cjsLcCreate.invoke({}));
    expect(cjsLcValidation).toBeInstanceOf(cjsRoot.ToolValidationError);
    expect(cjsLcValidation).toBeInstanceOf(cjsRoot.PaymosToolError);
  });
});
