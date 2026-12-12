import type { JsonValue } from "../types/json.types.js";
import { asJsonObject } from "../utils/validation.utils.js";
import { DAV_NAMESPACE } from "../constants/webdav.constants.js";
type Namespaces = Record<string, string>;
export type Element = { value: JsonValue; namespaces: Namespaces };
function namespaces(value: JsonValue, inherited: Namespaces): Namespaces {
  const result = { ...inherited };
  for (const [key, uri] of Object.entries(asJsonObject(value) ?? {})) {
    if (
      typeof uri === "string" &&
      (key === "@_xmlns" || key.startsWith("@_xmlns:"))
    ) {
      Object.defineProperty(result, key === "@_xmlns" ? "" : key.slice(8), {
        value: uri,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return result;
}
export function getChildElements(
  parent: JsonValue,
  local: string,
  inherited: Namespaces,
  uri = DAV_NAMESPACE,
): Element[] {
  const matches: Element[] = [];
  for (const [key, value] of Object.entries(asJsonObject(parent) ?? {})) {
    if (
      key.startsWith("@_") ||
      key === "#text" ||
      key.split(":").at(-1) !== local
    )
      continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      const scope = namespaces(child, inherited);
      const prefix = key.includes(":") ? (key.split(":")[0] ?? "") : "";
      if (scope[prefix] === uri || (!prefix && !scope[prefix]))
        matches.push({ value: child, namespaces: scope });
    }
  }
  return matches;
}
export function getFirstChildElement(
  parent: JsonValue,
  name: string,
  scope: Namespaces,
  uri = DAV_NAMESPACE,
) {
  return getChildElements(parent, name, scope, uri)[0];
}
export function getElementText(value: JsonValue | undefined): string | null {
  if (typeof value === "string") return value;
  const node = asJsonObject(value);
  return typeof node?.["#text"] === "string" ? node["#text"] : null;
}
export function parseHttpStatus(value: JsonValue | undefined): number | null {
  const match = /^HTTP\/\d+(?:\.\d+)?\s+(\d{3})(?:\s|$)/i.exec(
    getElementText(value)?.trim() ?? "",
  );
  const code = match ? Number(match[1]) : 0;
  return code >= 100 && code <= 599 ? code : null;
}
export function normalizeDavPath(path: string): string {
  try {
    return decodeURIComponent(
      new URL(path, "https://dav.invalid").pathname,
    ).replace(/\/$/, "");
  } catch {
    return path.replace(/\/$/, "");
  }
}
export function parseByteSize(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  const result = Number(value);
  return Number.isSafeInteger(result) ? result : null;
}
