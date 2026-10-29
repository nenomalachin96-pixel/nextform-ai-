type JsonSchema = Record<string, unknown>;

const SCHEMA_KEYS = new Set([
  "type", "properties", "required", "additionalProperties", "items",
  "enum", "description", "minLength", "maxLength", "minimum", "maximum",
  "minItems", "maxItems",
]);

function fail(status: number, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

function isObject(value: unknown): value is JsonSchema {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateSchemaNode(node: unknown, depth: number): asserts node is JsonSchema {
  if (!isObject(node) || depth > 5) fail(400, "AI_SCHEMA_INVALID");
  if (Object.keys(node).some((key) => !SCHEMA_KEYS.has(key))) fail(400, "AI_SCHEMA_UNSUPPORTED");
  const type = node.type;
  if (!["object", "array", "string", "number", "integer", "boolean"].includes(String(type))) {
    fail(400, "AI_SCHEMA_INVALID");
  }
  if (type === "object") {
    if (!isObject(node.properties) || Object.keys(node.properties).length > 50) fail(400, "AI_SCHEMA_INVALID");
    const names = Object.keys(node.properties);
    if (node.additionalProperties !== false) fail(400, "AI_SCHEMA_STRICT_REQUIRED");
    if (!Array.isArray(node.required) || node.required.length !== names.length ||
      node.required.some((name) => typeof name !== "string" || !names.includes(name))) {
      fail(400, "AI_SCHEMA_STRICT_REQUIRED");
    }
    for (const name of names) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)) fail(400, "AI_SCHEMA_INVALID");
      validateSchemaNode(node.properties[name], depth + 1);
    }
  } else if (type === "array") {
    if (!Number.isInteger(node.maxItems) || (node.maxItems as number) < 0 || (node.maxItems as number) > 200) {
      fail(400, "AI_SCHEMA_INVALID");
    }
    if (node.minItems !== undefined && (
      !Number.isInteger(node.minItems) ||
      (node.minItems as number) < 0 ||
      (node.minItems as number) > (node.maxItems as number)
    )) fail(400, "AI_SCHEMA_INVALID");
    validateSchemaNode(node.items, depth + 1);
  }
  if (node.enum !== undefined && (!Array.isArray(node.enum) || node.enum.length > 100)) fail(400, "AI_SCHEMA_INVALID");
  if (node.minLength !== undefined && node.maxLength !== undefined && (node.minLength as number) > (node.maxLength as number)) fail(400, "AI_SCHEMA_INVALID");
  if (node.minimum !== undefined && node.maximum !== undefined && (node.minimum as number) > (node.maximum as number)) fail(400, "AI_SCHEMA_INVALID");
  if (node.maxLength !== undefined && (!Number.isInteger(node.maxLength) || (node.maxLength as number) < 0 || (node.maxLength as number) > 20000)) fail(400, "AI_SCHEMA_INVALID");
  if (node.minLength !== undefined && (!Number.isInteger(node.minLength) || (node.minLength as number) < 0 || (node.minLength as number) > 20000)) fail(400, "AI_SCHEMA_INVALID");
  if (node.maximum !== undefined && (typeof node.maximum !== "number" || !Number.isFinite(node.maximum))) fail(400, "AI_SCHEMA_INVALID");
  if (node.minimum !== undefined && (typeof node.minimum !== "number" || !Number.isFinite(node.minimum))) fail(400, "AI_SCHEMA_INVALID");
}

export function parseOutputSchema(raw?: string | null): JsonSchema | undefined {
  if (!raw?.trim()) return undefined;
  if (raw.length > 12000) fail(400, "AI_SCHEMA_INVALID");
  let schema: unknown;
  try {
    schema = JSON.parse(raw);
  } catch {
    fail(400, "AI_SCHEMA_INVALID");
  }
  validateSchemaNode(schema, 0);
  if (schema.type !== "object") fail(400, "AI_SCHEMA_INVALID");
  return schema;
}

function matches(schema: JsonSchema, value: unknown): boolean {
  const type = schema.type;
  if (type === "object") {
    if (!isObject(value)) return false;
    const properties = schema.properties as JsonSchema;
    if (schema.additionalProperties === false && Object.keys(value).some((key) => !Object.hasOwn(properties, key))) return false;
    if ((schema.required as string[]).some((key) => !Object.hasOwn(value, key))) return false;
    return Object.entries(properties).every(([key, child]) => !Object.hasOwn(value, key) || matches(child as JsonSchema, value[key])) &&
      (schema.enum === undefined || (schema.enum as unknown[]).some((item) => JSON.stringify(item) === JSON.stringify(value)));
  }
  if (type === "array") {
    return Array.isArray(value) &&
      value.length <= (schema.maxItems as number) &&
      value.length >= (schema.minItems as number | undefined ?? 0) &&
      value.every((item) => matches(schema.items as JsonSchema, item)) &&
      (schema.enum === undefined || (schema.enum as unknown[]).some((item) => JSON.stringify(item) === JSON.stringify(value)));
  }
  if (type === "string") {
    return typeof value === "string" &&
      value.length <= (schema.maxLength as number | undefined ?? Number.MAX_SAFE_INTEGER) &&
      value.length >= (schema.minLength as number | undefined ?? 0) &&
      (schema.enum === undefined || (schema.enum as unknown[]).includes(value));
  }
  if (type === "number" || type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value) || (type === "integer" && !Number.isInteger(value))) return false;
    if (typeof schema.minimum === "number" && value < schema.minimum) return false;
    if (typeof schema.maximum === "number" && value > schema.maximum) return false;
    return schema.enum === undefined || (schema.enum as unknown[]).includes(value);
  }
  if (type === "boolean") return typeof value === "boolean" &&
    (schema.enum === undefined || (schema.enum as unknown[]).includes(value));
  return false;
}

export function validateStructuredOutput(schema: JsonSchema, content: string): string {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    fail(502, "AI_OUTPUT_INVALID_JSON");
  }
  if (!matches(schema, value)) fail(502, "AI_OUTPUT_SCHEMA_INVALID");
  return JSON.stringify(value);
}
