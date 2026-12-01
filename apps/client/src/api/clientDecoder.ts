import { isRecord } from "../shared/isRecord";
import type { ClientMethod } from "./requests.generated";
import {
  CLIENT_EVENT_SCHEMAS, CLIENT_RESPONSE_SCHEMAS, CLIENT_SCHEMA_DEFINITIONS,
  type ClientEventMap, type ClientEventMethod, type ClientResponseMap,
} from "./responses.generated";

/** Only the schema vocabulary emitted by the backend generator is supported. */
const schemaKeys = new Set(["$ref", "anyOf", "const", "enum", "type", "properties", "required", "additionalProperties", "items", "minimum", "title", "description", "default"]);

function json(value: unknown, depth: number): boolean {
  if (depth > 64) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => json(item, depth + 1));
  return isRecord(value) && Object.values(value).every(item => json(item, depth + 1));
}

function definition(name: string): unknown {
  return Object.entries(CLIENT_SCHEMA_DEFINITIONS).find(([key]) => key === name)?.[1];
}

function validate(schema: unknown, value: unknown, depth = 0): boolean {
  if (depth > 64 || !isRecord(schema) || Object.keys(schema).some(key => !schemaKeys.has(key))) return false;
  if (typeof schema.$ref === "string") {
    if (!schema.$ref.startsWith("#/$defs/")) return false;
    return validate(definition(schema.$ref.slice(8)), value, depth + 1);
  }
  if (Array.isArray(schema.anyOf)) return schema.anyOf.some(item => validate(item, value, depth + 1));
  if ("const" in schema && value !== schema.const) return false;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.type === "null") return value === null;
  if (schema.type === "string") return typeof value === "string";
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "integer" || schema.type === "number") return typeof value === "number" && Number.isFinite(value)
    && (schema.type !== "integer" || Number.isSafeInteger(value))
    && (typeof schema.minimum !== "number" || value >= schema.minimum);
  if (schema.type === "array") return Array.isArray(value) && value.every(item => validate(schema.items, item, depth + 1));
  if (schema.type !== "object" || !isRecord(value)) return false;
  const properties = isRecord(schema.properties) ? schema.properties : {};
  if (schema.required !== undefined && (!Array.isArray(schema.required)
    || schema.required.some(key => typeof key !== "string" || !Object.hasOwn(value, key)))) return false;
  return Object.entries(value).every(([key, item]) => {
    if (Object.hasOwn(properties, key)) return validate(properties[key], item, depth + 1);
    if (schema.additionalProperties === false) return false;
    if (schema.additionalProperties === true) return json(item, depth + 1);
    return validate(schema.additionalProperties, item, depth + 1);
  });
}

/** Generated types and validators share the backend model registry. No host projects DTOs. */
export function isClientResponse<M extends ClientMethod>(method: M, value: unknown): value is ClientResponseMap[M] {
  return validate(definition(CLIENT_RESPONSE_SCHEMAS[method]), value);
}

/** Registered events carry one connection-wide cursor, independent of the selected role. */
export type ClientEvent = { [M in ClientEventMethod]: {
  method: M; payload: ClientEventMap[M]; epoch: string; watermark: number; connection_id: string;
} }[ClientEventMethod];

/** Private desktop events have their own owner and do not occupy the business cursor. */
export function isClientEventMethod(method: string): method is ClientEventMethod {
  return Object.hasOwn(CLIENT_EVENT_SCHEMAS, method);
}

/** Validate the complete registered event before any state or cursor changes. */
export function isClientEvent(value: unknown): value is ClientEvent {
  if (!isRecord(value) || typeof value.method !== "string" || !isClientEventMethod(value.method)
    || typeof value.epoch !== "string" || !value.epoch || typeof value.connection_id !== "string" || !value.connection_id
    || typeof value.watermark !== "number" || !Number.isSafeInteger(value.watermark) || value.watermark < 1) return false;
  return validate(definition(CLIENT_EVENT_SCHEMAS[value.method]), value.payload);
}
