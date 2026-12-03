import type { AxiosResponse } from "axios";
import type { JsonData, JsonValue } from "./response.js";
import { failure, success, type OpenCloudResult, type OpenCloudWarning, type SpaceStats } from "./result.js";

function object(value: JsonValue | undefined) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

/** Decode Graph metadata separately from the recursive WebDAV inventory. */
export function statsResult(response: AxiosResponse<JsonData>, spaceId: string): OpenCloudResult<SpaceStats> {
  const drive = object(response.data);
  if (!drive || drive.id !== spaceId) {
    return failure(response, "INVALID_RESPONSE", "Expected Graph metadata for the configured space.", null);
  }
  const warnings: OpenCloudWarning[] = [];
  const quota = object(drive.quota);
  function bytes(property: string): number | null {
    const value = quota?.[property];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
    warnings.push({ code: value == null ? "PROPERTY_UNAVAILABLE" : "INVALID_PROPERTY_VALUE", message: "Space quota is unavailable or is not a nonnegative safe integer.", status: response.status, property: `quota.${property}` });
    return null;
  }
  const totalBytes = bytes("total");
  const usedBytes = bytes("used");
  const remainingBytes = bytes("remaining");
  return success(response, {
    spaceId,
    spaceName: typeof drive.name === "string" ? drive.name : null,
    spaceType: typeof drive.driveType === "string" ? drive.driveType : null,
    lastModified: typeof drive.lastModifiedDateTime === "string" ? drive.lastModifiedDateTime : null,
    storage: {
      totalBytes, usedBytes, remainingBytes,
      usagePercentage: totalBytes !== null && totalBytes > 0 && usedBytes !== null ? (usedBytes / totalBytes) * 100 : null,
      status: typeof quota?.state === "string" ? quota.state : null,
    },
    statistics: { totalFiles: 0, totalFolders: 0 },
    fileTypes: {
      images: { count: 0, sizeBytes: 0 }, videos: { count: 0, sizeBytes: 0 },
      documents: { count: 0, sizeBytes: 0 }, audio: { count: 0, sizeBytes: 0 },
      archives: { count: 0, sizeBytes: 0 }, others: { count: 0, sizeBytes: 0 },
    },
    lastSyncedAt: new Date().toISOString(),
  }, warnings);
}

/** Classify by MIME type; unknown or missing types belong to others. */
export function fileCategory(contentType: string | null): keyof SpaceStats["fileTypes"] {
  const mime = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("image/")) return "images";
  if (mime.startsWith("video/")) return "videos";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("text/") || mime === "application/pdf" || mime === "application/rtf" || mime === "application/msword" || mime === "application/vnd.ms-excel" || mime === "application/vnd.ms-powerpoint" || mime.startsWith("application/vnd.openxmlformats-officedocument.") || mime.startsWith("application/vnd.oasis.opendocument.")) return "documents";
  if (["application/zip", "application/x-zip-compressed", "application/gzip", "application/x-gzip", "application/x-tar", "application/x-7z-compressed", "application/vnd.rar", "application/x-rar-compressed", "application/x-bzip2", "application/x-xz"].includes(mime)) return "archives";
  return "others";
}
