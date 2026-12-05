import { ToolValidationError } from "../errors.js";
import { createPaymosTools } from "../tools.js";
import type { JsonSchemaObject, PaymosToolsOptions } from "../types.js";

export interface PaymosLangChainTool {
  readonly name: string;
  readonly description: string;
  readonly schema: JsonSchemaObject;
  invoke(input?: Record<string, unknown> | string): Promise<string>;
  call(input?: Record<string, unknown> | string): Promise<string>;
}

export interface DynamicStructuredToolFields {
  readonly name: string;
  readonly description: string;
  readonly schema: JsonSchemaObject;
  readonly func: (input: Record<string, unknown>) => Promise<string>;
}

export type DynamicStructuredToolConstructor<TTool = unknown> = new (
  fields: DynamicStructuredToolFields,
) => TTool;

function parseLangChainInput(
  toolName: string,
  input: Record<string, unknown> | string | undefined,
): Record<string, unknown> {
  if (input === undefined) {
    return {};
  }
  if (typeof input === "string") {
    if (input.trim() === "") {
      return {};
    }
    try {
      return JSON.parse(input) as Record<string, unknown>;
    } catch {
      throw new ToolValidationError(toolName, [
        "Input string must be valid JSON representing an object.",
      ]);
    }
  }
  return input;
}

function isLangChainToolArray(
  value: readonly PaymosLangChainTool[] | PaymosToolsOptions,
): value is readonly PaymosLangChainTool[] {
  return Array.isArray(value);
}

/**
 * Creates LangChain.js-compatible Paymos tools exposing `name`, `description`, `schema`,
 * `invoke(input)`, and `call(input)` (each returning a JSON string).
 */
export function createPaymosLangChainTools(options: PaymosToolsOptions): PaymosLangChainTool[] {
  const definitions = createPaymosTools(options);

  return definitions.map((def) => {
    const invoke = async (input?: Record<string, unknown> | string): Promise<string> => {
      const parsed = parseLangChainInput(def.name, input);
      const result = await def.execute(parsed);
      return JSON.stringify(result);
    };

    return {
      name: def.name,
      description: def.description,
      schema: def.jsonSchema,
      invoke,
      call: invoke,
    };
  });
}

/**
 * Converts Paymos LangChain tools (or `PaymosToolsOptions`) into native
 * `@langchain/core/tools` `DynamicStructuredTool` instances using the caller's constructor.
 */
export function toDynamicStructuredTools<TTool>(
  toolsOrOptions: readonly PaymosLangChainTool[] | PaymosToolsOptions,
  DynamicStructuredToolCtor: DynamicStructuredToolConstructor<TTool>,
): TTool[] {
  const tools = isLangChainToolArray(toolsOrOptions)
    ? toolsOrOptions
    : createPaymosLangChainTools(toolsOrOptions);

  return tools.map(
    (tool) =>
      new DynamicStructuredToolCtor({
        name: tool.name,
        description: tool.description,
        schema: tool.schema,
        func: (input: Record<string, unknown>) => tool.invoke(input),
      }),
  );
}
