import { asJsonObject } from "../utils/validation.utils.js";
import type { AxiosResponse } from "axios";
import type { JsonData } from "../types/json.types.js";
import { failure, success } from "../core/result.js";
import type {
  OpenCloudResult,
  OpenCloudWarning,
  SpaceStats,
} from "../types/result.types.js";

/** Decode Graph metadata separately from the recursive WebDAV inventory. */
export function parseDriveMetadata(
  response: AxiosResponse<JsonData>,
  spaceId: string,
): OpenCloudResult<SpaceStats> {
  const drive = asJsonObject(response.data);
  if (!drive || drive.id !== spaceId) {
    return failure(
      response,
      "INVALID_RESPONSE",
      "Expected Graph metadata for the configured space.",
      null,
    );
  }
  const warnings: OpenCloudWarning[] = [];
  const quota = asJsonObject(drive.quota);
  function parseByteSize(property: string): number | null {
    const value = quota?.[property];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      return value;
    warnings.push({
      code: value == null ? "PROPERTY_UNAVAILABLE" : "INVALID_PROPERTY_VALUE",
      message:
        "Space quota is unavailable or is not a nonnegative safe integer.",
      status: response.status,
      property: `quota.${property}`,
    });
    return null;
  }
  const totalBytes = parseByteSize("total");
  const usedBytes = parseByteSize("used");
  const remainingBytes = parseByteSize("remaining");
  return success(
    response,
    {
      spaceId,
      spaceName: typeof drive.name === "string" ? drive.name : null,
      spaceType: typeof drive.driveType === "string" ? drive.driveType : null,
      lastModified:
        typeof drive.lastModifiedDateTime === "string"
          ? drive.lastModifiedDateTime
          : null,
      storage: {
        totalBytes,
        usedBytes,
        remainingBytes,
        usagePercentage:
          totalBytes !== null && totalBytes > 0 && usedBytes !== null
            ? (usedBytes / totalBytes) * 100
            : null,
        status: typeof quota?.state === "string" ? quota.state : null,
      },
      statistics: { totalFiles: 0, totalFolders: 0 },
      fileTypes: {
        images: { count: 0, sizeBytes: 0 },
        videos: { count: 0, sizeBytes: 0 },
        documents: { count: 0, sizeBytes: 0 },
        audio: { count: 0, sizeBytes: 0 },
        archives: { count: 0, sizeBytes: 0 },
        others: { count: 0, sizeBytes: 0 },
      },
      lastSyncedAt: new Date().toISOString(),
    },
    warnings,
  );
}
