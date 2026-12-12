import { Buffer } from "node:buffer";
import type { JsonData } from "../types/json.types.js";
import { MAX_RESPONSE_BYTES as MAX_BYTES } from "../constants/limits.constants.js";
import { asJsonObject, toJsonValue, checkJsonDepth } from "./json.parser.js";
import { parseXml } from "./xml.parser.js";
import { decodeResponseBytes } from "../utils/encoding.utils.js";
// Track diagnostics out of band so ordinary JSON fields named parseError cannot
// collide with the client's own conversion failures. No marker is serialized.
const conversionFailures = new WeakSet<JsonData>();
export function responseHasConversionFailure(data: JsonData): boolean {
  return conversionFailures.has(data);
}

function conversionDiagnostic(data: JsonData): JsonData {
  conversionFailures.add(data);
  return data;
}

function fallback(
  content: string,
  format: string,
  parseError: string,
): JsonData {
  return conversionDiagnostic({ content, format, parseError });
}

/** Never replace an HTTP error with a parser exception. Binary reads bypass this. */
export function normalizeResponseData(
  data: unknown,
  contentType = "",
): JsonData {
  let original = "";
  let format = "unknown";
  try {
    if (data === undefined || data === null || data === "") return {};
    if (
      Buffer.isBuffer(data) ||
      data instanceof ArrayBuffer ||
      ArrayBuffer.isView(data)
    ) {
      const bytes =
        data instanceof ArrayBuffer
          ? new Uint8Array(data)
          : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      if (bytes.byteLength > MAX_BYTES)
        return conversionDiagnostic({
          content: Buffer.from(bytes).toString("base64"),
          encoding: "base64",
          format: "binary",
          parseError: "Response exceeds the 8 MiB conversion limit.",
        });
      try {
        data = decodeResponseBytes(bytes, contentType);
      } catch {
        return conversionDiagnostic({
          content: Buffer.from(bytes).toString("base64"),
          encoding: "base64",
          format: "binary",
          parseError: "Unsupported charset or invalid encoded response bytes.",
        });
      }
    }
    if (typeof data !== "string") return asJsonObject(toJsonValue(data));
    original = data;
    const trimmed = data.trim();
    if (!trimmed) return {};
    const xml = trimmed.startsWith("<") || /(?:\b|\+)xml\b/i.test(contentType);
    const json = /^[[{]/.test(trimmed) || /(?:\b|\+)json\b/i.test(contentType);
    format = xml ? "xml" : json ? "json" : "text";
    if (Buffer.byteLength(data, "utf8") > MAX_BYTES)
      return fallback(
        data,
        format,
        "Response exceeds the 8 MiB conversion limit.",
      );

    // Trust a valid body over a missing or inaccurate Content-Type header.
    try {
      if (/^[[{]/.test(trimmed)) checkJsonDepth(trimmed);
      const parsed: unknown = JSON.parse(trimmed);
      try {
        return asJsonObject(toJsonValue(parsed));
      } catch (error) {
        return fallback(
          data,
          "json",
          error instanceof Error ? error.message : "Invalid JSON value.",
        );
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "JSON nesting exceeds conversion limits."
      )
        return fallback(data, "json", error.message);
      // A non-JSON body may be XML, HTML, or ordinary text.
    }
    if (
      /^<!doctype\s+html\b|^<html(?:\s|>)/i.test(trimmed) ||
      (/text\/html\b/i.test(contentType) && !trimmed.startsWith("<"))
    )
      return { content: data, format: "html" };
    if (xml) {
      return parseXml(trimmed);
    }
    if (json) return fallback(data, "json", "Invalid JSON response.");
    return { content: data };
  } catch (error) {
    return fallback(
      original,
      format,
      error instanceof Error
        ? error.message
        : "Unable to normalize response data.",
    );
  }
}
