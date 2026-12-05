import { ToolValidationError } from "./errors.js";
import type { JsonSchemaObject, JsonSchemaProperty } from "./types.js";

const RFC3339_DATE_TIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidRfc3339DateTime(value: string): boolean {
  const match = RFC3339_DATE_TIME_REGEX.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const tzHour = match[8] !== undefined ? Number(match[8]) : 0;
  const tzMinute = match[9] !== undefined ? Number(match[9]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 60 ||
    tzHour > 23 ||
    tzMinute > 59
  ) {
    return false;
  }

  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return false;
  }

  return !Number.isNaN(Date.parse(value.replace(" ", "T")));
}

function validateProperty(
  path: string,
  schema: JsonSchemaProperty,
  value: unknown,
  issues: string[],
): unknown {
  switch (schema.type) {
    case "string": {
      if (typeof value !== "string") {
        issues.push(`Field '${path}' must be a string.`);
        return value;
      }
      if (schema.minLength !== undefined) {
        if (schema.minLength >= 1 && value.trim().length < schema.minLength) {
          issues.push(
            `Field '${path}' must contain at least ${schema.minLength} non-whitespace character(s).`,
          );
        } else if (value.length < schema.minLength) {
          issues.push(`Field '${path}' must be at least ${schema.minLength} character(s) long.`);
        }
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        issues.push(`Field '${path}' must be at most ${schema.maxLength} character(s) long.`);
      }
      if (schema.enum !== undefined && !schema.enum.includes(value)) {
        issues.push(`Field '${path}' must be one of: ${schema.enum.join(", ")}.`);
      }
      if (schema.format === "date-time" && !isValidRfc3339DateTime(value)) {
        issues.push(
          `Field '${path}' must be a valid RFC 3339 date-time string (e.g. '2026-11-01T00:00:00Z').`,
        );
      }
      return value;
    }

    case "integer": {
      if (typeof value !== "number" || !Number.isSafeInteger(value)) {
        issues.push(`Field '${path}' must be an integer.`);
        return value;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        issues.push(`Field '${path}' must be >= ${schema.minimum}.`);
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        issues.push(`Field '${path}' must be <= ${schema.maximum}.`);
      }
      return value;
    }

    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        issues.push(`Field '${path}' must be a finite number.`);
        return value;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        issues.push(`Field '${path}' must be >= ${schema.minimum}.`);
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        issues.push(`Field '${path}' must be <= ${schema.maximum}.`);
      }
      return value;
    }

    case "boolean": {
      if (typeof value !== "boolean") {
        issues.push(`Field '${path}' must be a boolean.`);
      }
      return value;
    }

    case "array": {
      if (!Array.isArray(value)) {
        issues.push(`Field '${path}' must be an array.`);
        return value;
      }
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        issues.push(`Field '${path}' must contain at least ${schema.minItems} item(s).`);
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        issues.push(`Field '${path}' must contain at most ${schema.maxItems} item(s).`);
      }
      if (schema.items !== undefined) {
        const cleanedItems: unknown[] = [];
        for (let i = 0; i < value.length; i += 1) {
          cleanedItems.push(validateProperty(`${path}[${i}]`, schema.items, value[i], issues));
        }
        return cleanedItems;
      }
      return [...value];
    }

    case "object": {
      if (!isPlainObject(value)) {
        issues.push(`Field '${path}' must be an object.`);
        return value;
      }
      return validateObjectFields(
        path,
        schema.properties ?? {},
        schema.required ?? [],
        schema.additionalProperties === false,
        value,
        issues,
      );
    }
  }
}

function validateObjectFields(
  prefix: string,
  properties: Readonly<Record<string, JsonSchemaProperty>>,
  required: readonly string[],
  disallowAdditional: boolean,
  input: Record<string, unknown>,
  issues: string[],
): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};

  for (const requiredKey of required) {
    const fieldPath = prefix ? `${prefix}.${requiredKey}` : requiredKey;
    if (
      !Object.prototype.hasOwnProperty.call(input, requiredKey) ||
      input[requiredKey] === undefined
    ) {
      issues.push(`Missing required field '${fieldPath}'.`);
    }
  }

  for (const key of Object.keys(input)) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const propSchema = properties[key];
    const value = input[key];

    if (propSchema === undefined) {
      if (disallowAdditional) {
        issues.push(`Unexpected property '${fieldPath}'.`);
      }
      continue;
    }

    if (value === undefined) {
      continue;
    }

    cleaned[key] = validateProperty(fieldPath, propSchema, value, issues);
  }

  return cleaned;
}

/**
 * Deterministic runtime validator for tool inputs against a canonical JSON Schema object.
 * Validates before any network call and throws `ToolValidationError` on schema violations.
 */
export function validateToolInput(
  toolName: string,
  schema: JsonSchemaObject,
  rawInput: unknown,
): Record<string, unknown> {
  const normalized = rawInput === undefined ? {} : rawInput;
  if (!isPlainObject(normalized)) {
    throw new ToolValidationError(toolName, ["Tool input must be a JSON object."]);
  }

  const issues: string[] = [];
  const validated = validateObjectFields(
    "",
    schema.properties,
    schema.required ?? [],
    schema.additionalProperties === false,
    normalized,
    issues,
  );

  if (issues.length > 0) {
    throw new ToolValidationError(toolName, issues);
  }

  return validated;
}
