import type { JsonValue } from "../types/json.types.js";
type ObjectValue = { [key: string]: JsonValue };
export function asJsonObject(value: JsonValue | undefined): ObjectValue | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}
