/** Existing private SDK config schema type; public forms consume the generated safe projection. */
export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  title?: string;
  description?: string;
  anyOf?: JsonSchema[];
  items?: JsonSchema;
  format?: string;
  writeOnly?: boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  /** Display unit declared through pydantic `json_schema_extra`. */
  unit?: string;
};
