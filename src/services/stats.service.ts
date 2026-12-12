import type { AxiosInstance } from "axios";
import type {
  OpenCloudResult,
  SpaceStats,
  FolderListItem,
  OpenCloudWarning,
} from "../types/result.types.js";
import { executeRequest } from "../core/request.js";
import { parseDriveMetadata } from "../parsers/graph.parser.js";
import { classifyMimeType } from "../utils/mime.utils.js";
import type { FolderService } from "./folder.service.js";
export class StatsService {
  constructor(
    private client: AxiosInstance,
    private space: string,
    private folder: FolderService,
  ) {}
  /** Read quota and recursively count the configured space's files and folders. */
  async get(): Promise<OpenCloudResult<SpaceStats>> {
    const result = await executeRequest(
      this.client,
      {
        method: "GET",
        url: `/graph/v1.0/drives/${encodeURIComponent(this.space)}`,
        // Explicitly opt out of the binary-download interceptor branch.
        responseType: "text",
        headers: { Accept: "application/json" },
      },
      (response) => parseDriveMetadata(response, this.space),
    );
    if (!result.success) return result;

    const inventory = await this.scanInventory(result.data);
    if (!inventory.success)
      return {
        ...inventory,
        warnings: [...result.warnings, ...inventory.warnings],
      };
    return {
      ...result,
      warnings: [...result.warnings, ...inventory.warnings],
      data: { ...inventory.data, lastSyncedAt: new Date().toISOString() },
    };
  }

  private async scanInventory(
    inventory: SpaceStats,
  ): Promise<OpenCloudResult<SpaceStats>> {
    const pendingFolders = [""];
    const warnings: OpenCloudWarning[] = [];
    for (const path of pendingFolders) {
      const listing = await this.folder.list(path);
      if (!listing.success)
        return { ...listing, warnings: [...warnings, ...listing.warnings] };
      warnings.push(...listing.warnings);
      for (const item of listing.data.items) {
        if (item.type === "folder") {
          inventory.statistics.totalFolders++;
          pendingFolders.push(item.path);
        } else {
          this.addFile(inventory, item, listing.status, warnings);
        }
      }
    }
    return {
      success: true,
      status: 200,
      requestId: null,
      warnings,
      error: null,
      data: inventory,
    };
  }

  private addFile(
    inventory: SpaceStats,
    item: FolderListItem,
    status: number,
    warnings: OpenCloudWarning[],
  ): void {
    inventory.statistics.totalFiles++;
    const category = classifyMimeType(item.mimeType);
    const bucket = inventory.fileTypes[category];
    bucket.count++;
    if (item.size === null) {
      bucket.sizeBytes = null;
      warnings.push({
        code: "PROPERTY_UNAVAILABLE",
        message: `Size unavailable for '${item.path}'; category byte total is unknown.`,
        status: status,
        property: `fileTypes.${category}.sizeBytes`,
      });
    } else if (bucket.sizeBytes !== null) {
      const sum = bucket.sizeBytes + item.size;
      bucket.sizeBytes = Number.isSafeInteger(sum) ? sum : null;
      if (bucket.sizeBytes === null)
        warnings.push({
          code: "INVALID_PROPERTY_VALUE",
          message: "Category byte total exceeds safe integer precision.",
          status: status,
          property: `fileTypes.${category}.sizeBytes`,
        });
    }
  }
}
