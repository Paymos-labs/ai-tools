const REDACTED = "[REDACTED]";
const PAYMOS_TOOL_ERROR_BRAND = Symbol.for("paymos.ai-tools.PaymosToolError");
const TOOL_PERMISSION_ERROR_BRAND = Symbol.for("paymos.ai-tools.ToolPermissionError");
const TOOL_VALIDATION_ERROR_BRAND = Symbol.for("paymos.ai-tools.ToolValidationError");

function hasBrand(value: unknown, brand: symbol): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[brand] === true
  );
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:sk|rk)_(?:test|live)_[A-Za-z0-9_-]+/g,
  /\bwhsec_[A-Za-z0-9_-]+/g,
  /HMAC-SHA256\s+[^\s,;]+/gi,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
];

export interface SanitizedToolError {
  readonly code: string;
  readonly message: string;
  readonly status?: number;
  readonly field?: string;
}

export class PaymosToolError extends Error {
  readonly [PAYMOS_TOOL_ERROR_BRAND] = true;
  readonly code: string;
  readonly status?: number;
  readonly field?: string;

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this !== PaymosToolError) {
      return Function.prototype[Symbol.hasInstance].call(this, value);
    }
    return hasBrand(value, PAYMOS_TOOL_ERROR_BRAND);
  }

  constructor(
    message: string,
    code = "tool_execution_error",
    details?: { readonly status?: number; readonly field?: string },
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    if (details?.status !== undefined) {
      this.status = details.status;
    }
    if (details?.field !== undefined) {
      this.field = details.field;
    }
  }
}

export class ToolPermissionError extends PaymosToolError {
  readonly [TOOL_PERMISSION_ERROR_BRAND] = true;
  readonly toolName: string;

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this !== ToolPermissionError) {
      return Function.prototype[Symbol.hasInstance].call(this, value);
    }
    return hasBrand(value, TOOL_PERMISSION_ERROR_BRAND);
  }

  constructor(toolName: string, message: string) {
    super(message, "tool_permission_denied");
    this.toolName = toolName;
  }
}

export class ToolValidationError extends PaymosToolError {
  readonly [TOOL_VALIDATION_ERROR_BRAND] = true;
  readonly toolName: string;
  readonly issues: readonly string[];

  static override [Symbol.hasInstance](value: unknown): boolean {
    if (this !== ToolValidationError) {
      return Function.prototype[Symbol.hasInstance].call(this, value);
    }
    return hasBrand(value, TOOL_VALIDATION_ERROR_BRAND);
  }

  constructor(toolName: string, issues: readonly string[]) {
    const detail = issues.length > 0 ? issues.join("; ") : "Invalid tool input.";
    super(`Invalid arguments for tool '${toolName}': ${detail}`, "tool_validation_error");
    this.toolName = toolName;
    this.issues = [...issues];
  }
}

/**
 * Redacts both explicitly provided secret strings and known Paymos / auth token patterns
 * (`sk_test_*`, `sk_live_*`, `rk_test_*`, `rk_live_*`, `whsec_*`, `HMAC-SHA256 ...`, `Bearer ...`).
 */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let result = text;

  const uniqueSecrets = [...new Set(secrets)]
    .filter((secret): secret is string => typeof secret === "string" && secret.trim().length > 0)
    .sort((a, b) => b.length - a.length);

  for (const secret of uniqueSecrets) {
    result = result.split(secret).join(REDACTED);
  }

  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, REDACTED);
  }

  return result;
}

interface ErrorLikeWithMetadata {
  readonly code?: unknown;
  readonly status?: unknown;
  readonly field?: unknown;
  readonly message?: unknown;
}

/**
 * Converts any thrown SDK or runtime error into a safe, serializable error payload
 * with all explicit secrets and secret-like token patterns replaced by `[REDACTED]`.
 */
export function sanitizeToolError(
  error: unknown,
  secrets: readonly string[] = [],
): SanitizedToolError {
  if (error instanceof ToolPermissionError || error instanceof ToolValidationError) {
    return {
      code: error.code,
      message: redactSecrets(error.message, secrets),
    };
  }

  if (error instanceof PaymosToolError) {
    const out: { code: string; message: string; status?: number; field?: string } = {
      code: error.code,
      message: redactSecrets(error.message, secrets),
    };
    if (error.status !== undefined) {
      out.status = error.status;
    }
    if (error.field !== undefined) {
      out.field = redactSecrets(error.field, secrets);
    }
    return out;
  }

  if (error instanceof Error) {
    const meta = error as Error & ErrorLikeWithMetadata;
    const status =
      typeof meta.status === "number" && Number.isInteger(meta.status) ? meta.status : undefined;
    const rawCode =
      typeof meta.code === "string" && meta.code.trim().length > 0 ? meta.code.trim() : undefined;
    const code =
      rawCode ?? (status !== undefined ? `paymos_api_${status}` : "tool_execution_error");
    const message = redactSecrets(error.message || "Tool execution failed.", secrets);

    const out: { code: string; message: string; status?: number; field?: string } = {
      code,
      message,
    };
    if (status !== undefined) {
      out.status = status;
    }
    if (typeof meta.field === "string" && meta.field.trim().length > 0) {
      out.field = redactSecrets(meta.field, secrets);
    }
    return out;
  }

  if (typeof error === "string" && error.trim().length > 0) {
    return {
      code: "tool_execution_error",
      message: redactSecrets(error, secrets),
    };
  }

  return {
    code: "tool_execution_error",
    message: "Tool execution failed with an unexpected error.",
  };
}
