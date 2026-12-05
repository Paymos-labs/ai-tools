import { createPaymosTools } from "../tools.js";
import type { JsonSchemaObject, PaymosToolsOptions } from "../types.js";
import { validateToolInput } from "../validation.js";

export const VERCEL_AI_SCHEMA_SYMBOL = Symbol.for("vercel.ai.schema");

export interface StandardJsonSchemaV1Props {
  readonly version: 1;
  readonly vendor: "paymos";
  validate(
    value: unknown,
  ):
    | { readonly value: Record<string, unknown> }
    | { readonly issues: readonly { readonly message: string }[] };
  readonly jsonSchema: {
    readonly input: (options?: { readonly target?: string }) => JsonSchemaObject;
    readonly output: (options?: { readonly target?: string }) => JsonSchemaObject;
  };
}

export interface PaymosVercelSchema {
  readonly [key: symbol]: unknown;
  readonly _type: Record<string, unknown> | undefined;
  readonly jsonSchema: JsonSchemaObject;
  validate(
    value: unknown,
  ):
    | { readonly success: true; readonly value: Record<string, unknown> }
    | { readonly success: false; readonly error: Error };
  readonly "~standard": StandardJsonSchemaV1Props;
}

export type VercelJsonSchemaHelper<TSchema = unknown> = (schema: JsonSchemaObject) => TSchema;

export type PaymosVercelToolsOptions<TSchema = PaymosVercelSchema> = PaymosToolsOptions & {
  /**
   * Optional `jsonSchema` helper imported from `"ai"` (e.g. `import { jsonSchema } from "ai"`).
   * When omitted, each schema is wrapped with `toAiSdkV5Schema`, carrying both
   * `Symbol.for("vercel.ai.schema")` and the `StandardJSONSchemaV1` (`~standard`) protocol.
   */
  readonly jsonSchema?: VercelJsonSchemaHelper<TSchema>;
};

export interface PaymosVercelTool<TSchema = PaymosVercelSchema> {
  readonly description: string;
  readonly inputSchema: TSchema;
  execute(input?: Record<string, unknown>): Promise<unknown>;
}

export interface PaymosVercelV4Tool<TSchema = PaymosVercelSchema> {
  readonly description: string;
  readonly parameters: TSchema;
  execute(input?: Record<string, unknown>): Promise<unknown>;
}

/**
 * Wraps a Paymos tool JSON Schema in an object compatible with both Vercel AI SDK v5+
 * (`Symbol.for("vercel.ai.schema")` + `validate`) and `StandardJSONSchemaV1` (`~standard`).
 */
export function toAiSdkV5Schema(
  schema: JsonSchemaObject,
  toolName = "paymos_tool",
): PaymosVercelSchema {
  return {
    [VERCEL_AI_SCHEMA_SYMBOL]: true,
    _type: undefined,
    jsonSchema: schema,
    validate(value: unknown) {
      try {
        const parsed = validateToolInput(toolName, schema, value);
        return { success: true, value: parsed };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    },
    "~standard": {
      version: 1,
      vendor: "paymos",
      validate(value: unknown) {
        try {
          const parsed = validateToolInput(toolName, schema, value);
          return { value: parsed };
        } catch (error) {
          return {
            issues: [{ message: error instanceof Error ? error.message : String(error) }],
          };
        }
      },
      jsonSchema: {
        input: () => schema,
        output: () => schema,
      },
    },
  };
}

/**
 * Creates a Vercel AI SDK v5+ tool map (`{ description, inputSchema, execute }`).
 */
export function createPaymosVercelTools<TSchema = PaymosVercelSchema>(
  options: PaymosVercelToolsOptions<TSchema>,
): Record<string, PaymosVercelTool<TSchema>> {
  const definitions = createPaymosTools(options);
  const tools: Record<string, PaymosVercelTool<TSchema>> = {};

  for (const def of definitions) {
    const inputSchema = (
      options.jsonSchema !== undefined
        ? options.jsonSchema(def.jsonSchema)
        : toAiSdkV5Schema(def.jsonSchema, def.name)
    ) as TSchema;

    tools[def.name] = {
      description: def.description,
      inputSchema,
      execute: (input?: Record<string, unknown>) => def.execute(input),
    };
  }

  return tools;
}

/**
 * Creates a Vercel AI SDK v4 tool map (`{ description, parameters, execute }`).
 */
export function createPaymosVercelV4Tools<TSchema = PaymosVercelSchema>(
  options: PaymosVercelToolsOptions<TSchema>,
): Record<string, PaymosVercelV4Tool<TSchema>> {
  const definitions = createPaymosTools(options);
  const tools: Record<string, PaymosVercelV4Tool<TSchema>> = {};

  for (const def of definitions) {
    const parameters = (
      options.jsonSchema !== undefined
        ? options.jsonSchema(def.jsonSchema)
        : toAiSdkV5Schema(def.jsonSchema, def.name)
    ) as TSchema;

    tools[def.name] = {
      description: def.description,
      parameters,
      execute: (input?: Record<string, unknown>) => def.execute(input),
    };
  }

  return tools;
}
