# Changelog

All notable changes to `@paymos/ai-tools` are documented in this file.

## [1.0.0] - 2026-12-05

- Initial official release of `@paymos/ai-tools` built on `@paymos/sdk`.
- Complete 25-tool catalog for the Paymos Merchant API (invoices, payment channels, deposit feed, refunds, balances, withdrawals, system time, and Sandbox simulators).
- Strict Payment (`pk_*`) vs Payout (`rk_*`) key separation with prebuilt clients, separate credentials, and single-key shorthand initialization.
- Least-privilege permission defaults (`allowWithdrawals`, `allowRefunds`, `allowCancellations`, `allowChannelModeration` all `false` by default) and per-scope Sandbox auto-detection (`pk_test_*` vs `rk_test_*`).
- Adapters for Vercel AI SDK v5+ (`inputSchema` with `Symbol.for("vercel.ai.schema")` and `StandardJSONSchemaV1` `~standard`), Vercel AI SDK v4 (`parameters`), OpenAI Function Calling & Responses API (`tools`, `responsesTools`, `handleToolCall`), and LangChain.js (`invoke`, `call`, `toDynamicStructuredTools`).
- Deterministic runtime JSON Schema validation and two-layer secret redaction (explicit `apiSecret` values + regex patterns for `sk_*`, `rk_*`, `whsec_*`, `HMAC-SHA256`, and `Bearer`).
