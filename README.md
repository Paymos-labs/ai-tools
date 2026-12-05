# @paymos/ai-tools

Official TypeScript and JavaScript AI agent tools for the [Paymos Merchant API](https://paymos.io/docs/server-sdks) built on `@paymos/sdk` — ready for **Vercel AI SDK (v4 and v5+)**, **OpenAI Function Calling / Responses API / Agents SDK**, and **LangChain.js**.

Paymos accepts **5 assets** — **4 stablecoins** (`USDT`, `USDC`, `USD1`, `DAI`) plus **1 gold-backed asset** (`XAUT`) — across **13 mainnet networks for deposits** (`TRC20`, `ERC20`, `BEP20`, `POLYGON`, `ARBITRUM`, `OPTIMISM`, `BASE`, `TON`, `AVAX`, `SOL`, `NEAR`, `SUI`, `PLASMA`) and **11 networks for withdrawals** (`NEAR` and `SUI` are deposit-only). Standard incoming processing fee is **1.0%** (high-volume merchants may qualify for **0.3%** Enterprise on request); **0%** Paymos withdrawal commission (only the subsidised network fee applies), with no reserves or holding periods.

> **Server-side only.** Never expose Paymos API secrets (`sk_*`) in browsers, mobile apps, or LLM prompt context.

## Key Features

- **Payment (`pk_*`) vs Payout (`rk_*`) key separation:** Register Payment tools only when a Payment key/client is configured, and Payout tools (`get_balances`, `get_withdrawal`, `list_withdrawals`, withdrawals) only when a Payout key/client is configured — avoiding `403 payout_key_required` / `403 payment_key_required` failures.
- **Least-privilege defaults:** Money-moving and destructive operations (`create_withdrawal`, `cancel_withdrawal`, `create_refund`, `cancel_invoice`, `block_payment_channel`, `unblock_payment_channel`) are **disabled by default** and require explicit opt-in flags.
- **Per-scope Sandbox auto-detection:** Test credentials (`pk_test_*` / `rk_test_*`) automatically enable only the matching Sandbox simulators (`pk_test_*` enables the 3 payment simulators; `rk_test_*` enables `simulate_withdrawal_completion`). Live keys and prebuilt `Paymos` instances default to 0 simulators unless `permissions.enableSandboxTools: true` is passed explicitly.
- **Two-layer secret redaction:** Tool errors automatically redact both explicit `apiSecret` strings and secret patterns (`sk_test_*`, `sk_live_*`, `rk_test_*`, `rk_live_*`, `whsec_*`, `HMAC-SHA256 ...`, `Bearer ...`) to `[REDACTED]`.
- **Zero Zod version lock-in:** Canonical JSON Schema definitions with deterministic pre-network validation (`validateToolInput`), optional `ai` and `@langchain/core` peer dependencies, and built-in `Symbol.for("vercel.ai.schema")` + `StandardJSONSchemaV1` (`~standard`) schema wrappers.

## Installation

```bash
npm install @paymos/ai-tools @paymos/sdk
```

Node.js 22.12 or newer is required. The package ships ESM, CommonJS, and TypeScript declarations with entry points `.`, `./ai-sdk`, `./openai`, and `./langchain`.

## Quick Start

### 1. Vercel AI SDK (v5+ `inputSchema` & v4 `parameters`)

```ts
import { generateText } from "ai";
import { createPaymosVercelTools } from "@paymos/ai-tools/ai-sdk";

const tools = createPaymosVercelTools({
  payment: {
    apiKey: process.env.PAYMOS_PAYMENT_API_KEY!, // pk_test_... or pk_live_...
    apiSecret: process.env.PAYMOS_PAYMENT_API_SECRET!,
  },
  payout: {
    apiKey: process.env.PAYMOS_PAYOUT_API_KEY!, // rk_test_... or rk_live_...
    apiSecret: process.env.PAYMOS_PAYOUT_API_SECRET!,
  },
});

const result = await generateText({
  model,
  tools,
  prompt: "Create a $49.95 USD invoice for project prj_123 with external order id ord_9001.",
});
```

You can optionally pass `jsonSchema` from `"ai"` (`createPaymosVercelTools({ paymentClient, jsonSchema })`), or omit it to use the built-in `vercel.ai.schema` + `StandardJSONSchemaV1` wrapper.

For **Vercel AI SDK v4** (`parameters` instead of `inputSchema`), use `createPaymosVercelV4Tools`:

```ts
import { createPaymosVercelV4Tools } from "@paymos/ai-tools/ai-sdk";

const v4Tools = createPaymosVercelV4Tools({
  apiKey: process.env.PAYMOS_PAYMENT_API_KEY!,
  apiSecret: process.env.PAYMOS_PAYMENT_API_SECRET!,
});
```

### 2. OpenAI Function Calling & Responses API

```ts
import OpenAI from "openai";
import { createPaymosOpenAITools } from "@paymos/ai-tools/openai";

const paymos = createPaymosOpenAITools({
  payment: {
    apiKey: process.env.PAYMOS_PAYMENT_API_KEY!,
    apiSecret: process.env.PAYMOS_PAYMENT_API_SECRET!,
  },
  payout: {
    apiKey: process.env.PAYMOS_PAYOUT_API_KEY!,
    apiSecret: process.env.PAYMOS_PAYOUT_API_SECRET!,
  },
});

// Chat Completions API: use `paymos.tools`
// Responses API / Agents SDK: use `paymos.responsesTools`
const outcome = await paymos.handleToolCall(
  "create_invoice",
  JSON.stringify({
    projectId: "prj_123",
    amount: "49.95",
    currency: "USD",
    externalOrderId: "ord_9001",
  }),
);

if (!outcome.ok) {
  console.error(outcome.error.code, outcome.error.message);
}
```

`handleToolCall` validates arguments before calling the API, returns structured `{ ok: false, error: { code, message } }` refusals for unknown, disabled, or malformed calls, and redacts secrets from all errors.

### 3. LangChain.js

```ts
import { DynamicStructuredTool } from "@langchain/core/tools";
import {
  createPaymosLangChainTools,
  toDynamicStructuredTools,
} from "@paymos/ai-tools/langchain";

const paymosTools = createPaymosLangChainTools({
  apiKey: process.env.PAYMOS_PAYOUT_API_KEY!, // rk_*
  apiSecret: process.env.PAYMOS_PAYOUT_API_SECRET!,
});

// Direct invocation returns a JSON string:
const balancesJson = await paymosTools
  .find((t) => t.name === "get_balances")!
  .invoke({});

// Or wrap into native LangChain DynamicStructuredTool instances:
const lcTools = toDynamicStructuredTools(paymosTools, DynamicStructuredTool);
```

## Initialization Modes & Sandbox Detection

`PaymosToolsOptions` supports three initialization styles (and Payment + Payout combinations):

1. **Separate credentials (`payment` / `payout`):** validates `pk_*` / `rk_*` prefixes, registers secrets for redaction, and auto-enables Sandbox simulators strictly per test key (`pk_test_*` → 3 payment simulators; `rk_test_*` → `simulate_withdrawal_completion`).
2. **Single-key shorthand (`{ apiKey, apiSecret, baseUrl? }`):** auto-classifies `pk_*` as Payment and `rk_*` as Payout, with per-scope Sandbox auto-detection.
3. **Prebuilt `@paymos/sdk` instances (`{ paymentClient?, payoutClient? }`):** because `Paymos` instances do not expose `apiKey` / `apiSecret`, Sandbox simulators remain disabled unless you explicitly pass `permissions: { enableSandboxTools: true }`. Pattern-based secret redaction still protects error messages automatically.

## Security & Permission Matrix

All 25 Paymos Merchant API tools are gated by key scope and explicit permission opt-ins:

| Gate | Default | Key Scope | Tools |
|---|---|---|---|
| `default` | Enabled | `shared` (`pk_*` or `rk_*`) | `get_server_time` |
| `default` | Enabled | `payment` (`pk_*`) | `create_invoice`, `get_invoice`, `list_invoices`, `confirm_invoice_payment`, `create_payment_channel`, `get_payment_channel`, `list_payment_channels`, `get_payment_channel_deposit`, `read_payment_channel_deposits`, `get_refund`, `list_refunds` |
| `default` | Enabled | `payout` (`rk_*`) | `get_balances`, `get_withdrawal`, `list_withdrawals` |
| `allowCancellations` | **Disabled** | `payment` (`pk_*`) | `cancel_invoice` |
| `allowChannelModeration` | **Disabled** | `payment` (`pk_*`) | `block_payment_channel`, `unblock_payment_channel` |
| `allowRefunds` | **Disabled** | `payment` (`pk_*`) | `create_refund` |
| `allowWithdrawals` | **Disabled** | `payout` (`rk_*`) | `create_withdrawal`, `cancel_withdrawal` |
| `sandbox` | Auto on `pk_test_*` only | `payment` (`pk_*`) | `simulate_invoice_payment`, `simulate_payment_channel_deposit`, `simulate_refund` |
| `sandbox` | Auto on `rk_test_*` only | `payout` (`rk_*`) | `simulate_withdrawal_completion` |

### Withdrawal Safety Notes

- The **withdrawal address whitelist is off by default** for new Paymos accounts (opt-in — the merchant Owner can enable it at any time on **Balance**). While the whitelist is off, live API payouts enforce an IP allowlist configured on the Payout key (`rk_live_*`).
- Always mint and persist one unique `externalOrderId` per logical invoice, refund, or withdrawal before calling the tool, and reuse it on retries.
- Always pass monetary amounts as decimal strings (for example `"49.95"`), never JavaScript numbers.
- For `list_refunds`, `createdFrom` and `createdTo` are **RFC 3339 date-time strings** (e.g. `"2026-11-01T00:00:00Z"`), whereas `list_invoices`, `list_withdrawals`, and `read_payment_channel_deposits` use integer Unix timestamps in seconds.

## Links

- [Paymos Server SDKs & API Documentation](https://paymos.io/docs/server-sdks)
- [Paymos Merchant MCP Server](https://paymos.io/docs/mcp)
- [Source Repository](https://github.com/Paymos-labs/ai-tools)
- [Issue Tracker](https://github.com/Paymos-labs/ai-tools/issues)

## License

MIT — Copyright (c) 2026 Paymos Labs
