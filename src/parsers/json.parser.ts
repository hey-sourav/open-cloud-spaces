import type { JsonData, JsonValue } from "../types/json.types.js";
import {
  MAX_RESPONSE_DEPTH as MAX_DEPTH,
  MAX_RESPONSE_NODES as MAX_NODES,
} from "../constants/limits.constants.js";
export function asJsonObject(value: JsonValue): JsonData {
  return value !== null && typeof value === "object" ? value : { value };
}

/** Clone without invoking getters/toJSON; reject data that cannot safely be JSON. */
export function toJsonValue(input: unknown): JsonValue {
  const ancestors = new Set<object>();
  let nodes = 0;
  function visit(value: unknown, depth: number): JsonValue {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH)
      throw new Error("Structured response exceeds conversion limits.");
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "boolean"
    )
      return value;
    if (typeof value === "number") {
      if (
        !Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value))
      ) {
        throw new Error(
          "A JSON number exceeds safe numeric precision; the original body was retained.",
        );
      }
      return value;
    }
    if (typeof value !== "object" || value === null)
      throw new Error("Unsupported non-JSON response value.");
    if (ancestors.has(value))
      throw new Error("Circular response data cannot be converted to JSON.");
    const prototype = Object.getPrototypeOf(value);
    if (
      !Array.isArray(value) &&
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      throw new Error("Unsupported response object type.");
    }
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length > MAX_NODES)
          throw new Error("Structured response exceeds conversion limits.");
        return Array.from({ length: value.length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(
            value,
            String(index),
          );
          if (!descriptor) return null;
          if (!descriptor || !("value" in descriptor))
            throw new Error("Response accessors are not supported.");
          return visit(descriptor.value, depth + 1);
        });
      }
      const result: { [key: string]: JsonValue } = {};
      for (const key of Object.keys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !("value" in descriptor))
          throw new Error("Response accessors are not supported.");
        // Defining an own property also safely preserves a literal __proto__ key.
        Object.defineProperty(result, key, {
          value: visit(descriptor.value, depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return result;
    } finally {
      ancestors.delete(value);
    }
  }
  return visit(input, 0);
}

/** Bound JSON nesting before JSON.parse allocates its object tree. */
export function checkJsonDepth(text: string) {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const char of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{" || char === "[") {
      if (++depth > MAX_DEPTH)
        throw new Error("JSON nesting exceeds conversion limits.");
    } else if (char === "}" || char === "]") depth--;
  }
}
