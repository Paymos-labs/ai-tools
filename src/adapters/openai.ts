import {
  redactSecrets,
  sanitizeToolError,
  ToolPermissionError,
  type SanitizedToolError,
} from "../errors.js";
import { resolvePaymosToolsContext } from "../tools.js";
import type { JsonSchemaObject, PaymosToolDefinition, PaymosToolsOptions } from "../types.js";

export interface OpenAIChatToolDefinition {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: JsonSchemaObject;
  };
}

export interface OpenAIResponsesToolDefinition {
  readonly type: "function";
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchemaObject;
  readonly strict: false;
}

export type OpenAIToolCallResult =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: SanitizedToolError };

export interface PaymosOpenAIToolkit {
  /** Tool definitions for OpenAI Chat Completions (`tools` parameter). */
  readonly tools: readonly OpenAIChatToolDefinition[];
  /** Flat tool definitions for OpenAI Responses API and Agents SDK (`tools` parameter). */
  readonly responsesTools: readonly OpenAIResponsesToolDefinition[];
  /**
   * Validates, dispatches, and safely wraps a model tool call.
   * Never throws: returns `{ ok: true, result }` or `{ ok: false, error }` with all secrets redacted.
   */
  handleToolCall(
    name: string,
    args?: string | Record<string, unknown>,
  ): Promise<OpenAIToolCallResult>;
}

/**
 * Creates OpenAI Function Calling (`tools`), Responses API (`responsesTools`), and a safe
 * `handleToolCall(name, args)` dispatcher with runtime validation and secret redaction.
 */
export function createPaymosOpenAITools(options: PaymosToolsOptions): PaymosOpenAIToolkit {
  const context = resolvePaymosToolsContext(options);
  const toolByName = new Map<string, PaymosToolDefinition>();

  const tools: OpenAIChatToolDefinition[] = [];
  const responsesTools: OpenAIResponsesToolDefinition[] = [];

  for (const def of context.tools) {
    toolByName.set(def.name, def);
    tools.push({
      type: "function",
      function: {
        name: def.name,
        description: def.description,
        parameters: def.jsonSchema,
      },
    });
    responsesTools.push({
      type: "function",
      name: def.name,
      description: def.description,
      parameters: def.jsonSchema,
      strict: false,
    });
  }

  async function handleToolCall(
    name: string,
    args?: string | Record<string, unknown>,
  ): Promise<OpenAIToolCallResult> {
    const tool = toolByName.get(name);
    if (tool === undefined) {
      if (context.isKnownTool(name)) {
        const reason =
          context.getDisabledReason(name) ?? `Tool '${name}' is disabled in this configuration.`;
        return {
          ok: false,
          error: sanitizeToolError(new ToolPermissionError(name, reason), context.secrets),
        };
      }

      return {
        ok: false,
        error: {
          code: "unknown_tool",
          message: `Unknown Paymos tool: '${redactSecrets(String(name), context.secrets)}'.`,
        },
      };
    }

    let parsedArgs: unknown;
    if (args === undefined) {
      parsedArgs = {};
    } else if (typeof args === "string") {
      if (args.trim() === "") {
        parsedArgs = {};
      } else {
        try {
          parsedArgs = JSON.parse(args) as unknown;
        } catch {
          return {
            ok: false,
            error: {
              code: "invalid_json",
              message: `Invalid JSON arguments for tool '${name}'.`,
            },
          };
        }
      }
    } else {
      parsedArgs = args;
    }

    try {
      const result = await tool.execute(parsedArgs as Record<string, unknown>);
      return { ok: true, result };
    } catch (error) {
      return {
        ok: false,
        error: sanitizeToolError(error, context.secrets),
      };
    }
  }

  return {
    tools,
    responsesTools,
    handleToolCall,
  };
}
