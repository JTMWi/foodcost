/**
 * The part of JSON Schema this contract uses, and a checker for it, so that neither side needs a schema library:
 * type (also a list of types), enum, const, properties, required, additionalProperties: false, items, minimum,
 * maximum, minLength, maxLength, pattern, minItems, maxItems. A schema that uses anything else fails the package's
 * own test.
 */
export type JsonType = "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
export interface Schema {
  $id?: string;
  title?: string;
  description?: string;
  type: JsonType | JsonType[];
  enum?: readonly (string | number | boolean | null)[];
  const?: string | number | boolean | null;
  properties?: Record<string, Schema>;
  required?: readonly string[];
  additionalProperties?: false;
  items?: Schema;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
}

/** What is wrong and where, as "products[2].prices[0].vatCode: ...". */
export interface Problem {
  path: string;
  message: string;
}

function typeOf(v: unknown): JsonType {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  if (typeof v === "string" || typeof v === "boolean" || typeof v === "object") return typeof v as JsonType;
  return "null";
}

function walk(schema: Schema, value: unknown, path: string, out: Problem[]): void {
  if (value === undefined) {
    out.push({ path, message: "is missing" });
    return;
  }
  const is = typeOf(value);
  const wanted = Array.isArray(schema.type) ? schema.type : [schema.type];
  // A whole number is a number too.
  if (!wanted.includes(is) && !(is === "integer" && wanted.includes("number"))) {
    out.push({ path, message: `must be ${wanted.join(" or ")}, not ${is}` });
    return;
  }
  if (schema.const !== undefined && value !== schema.const) out.push({ path, message: `must be ${JSON.stringify(schema.const)}` });
  if (schema.enum && !schema.enum.includes(value as never)) out.push({ path, message: `must be one of ${schema.enum.join(", ")}` });
  if (typeof value === "number") {
    if (!Number.isFinite(value)) out.push({ path, message: "must be a finite number" });
    if (schema.minimum !== undefined && value < schema.minimum) out.push({ path, message: `must be at least ${schema.minimum}` });
    if (schema.maximum !== undefined && value > schema.maximum) out.push({ path, message: `must be at most ${schema.maximum}` });
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength)
      out.push({ path, message: `must have at least ${schema.minLength} characters` });
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      out.push({ path, message: `must have at most ${schema.maxLength} characters` });
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value))
      out.push({ path, message: `must match ${schema.pattern}` });
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      out.push({ path, message: `must have at least ${schema.minItems}` });
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      out.push({ path, message: `must have at most ${schema.maxItems}` });
    if (schema.items) value.forEach((v, i) => walk(schema.items!, v, `${path}[${i}]`, out));
    return;
  }
  if (is === "object") {
    const o = value as Record<string, unknown>;
    const props = schema.properties ?? {};
    const at = (key: string) => (path ? `${path}.${key}` : key);
    for (const key of schema.required ?? []) if (o[key] === undefined) out.push({ path: at(key), message: "is missing" });
    for (const [key, v] of Object.entries(o)) {
      if (v === undefined) continue;
      const sub = props[key];
      if (sub) walk(sub, v, at(key), out);
      else if (schema.additionalProperties === false) out.push({ path: at(key), message: "is not part of the contract" });
    }
  }
}

/** Everything that is wrong with `value` as a `schema`; an empty list means it fits. */
export function problems(schema: Schema, value: unknown): Problem[] {
  const out: Problem[] = [];
  walk(schema, value, "", out);
  return out;
}

/** True when `value` fits; then it may be used as the message's type. */
export function fits<T>(schema: Schema, value: unknown): value is T {
  return problems(schema, value).length === 0;
}
