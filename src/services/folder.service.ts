import type { AxiosInstance } from "axios";
import type {
  OpenCloudResult,
  OpenCloudFailure,
  ResourceChange,
  ExistsData,
  FolderListData,
} from "../types/result.types.js";
import { executeRequest } from "../core/request.js";
import { resourcePath, spaceRelativePath } from "../utils/path.utils.js";
import type { ResourceService } from "./resource.service.js";
import { existsAs } from "./resource.service.js";
import { parseFolderListing } from "../parsers/webdav.parser.js";
import { RESOURCE_PROPERTIES_XML } from "../constants/webdav.constants.js";
export class FolderService {
  constructor(
    private client: AxiosInstance,
    private space: string,
    private resource: ResourceService,
  ) {}

  /** List immediate children; an omitted or empty path lists the space root. */
  list(folderPath = ""): Promise<OpenCloudResult<FolderListData>> {
    const path = resourcePath(this.space, folderPath) + "/";
    return executeRequest(
      this.client,
      {
        method: "PROPFIND",
        url: path,
        headers: { Depth: "1", "Content-Type": "application/xml" },
        data: RESOURCE_PROPERTIES_XML,
      },
      (response) =>
        parseFolderListing(response, path, resourcePath(this.space, "")),
    );
  }

  exists(folderName: string): Promise<OpenCloudResult<ExistsData>> {
    return this.resource
      .fetchMetadata(folderName)
      .then((result) => existsAs("folder", result));
  }

  create(folderName: string): Promise<OpenCloudResult<ResourceChange>> {
    return this.resource.mutate({
      method: "MKCOL",
      path: folderName,
      type: "folder",
    });
  }

  delete(folderName: string): Promise<OpenCloudResult<ResourceChange>> {
    return this.resource.mutate({
      method: "DELETE",
      path: folderName,
      type: "folder",
    });
  }

  rename(
    oldName: string,
    newName: string,
  ): Promise<OpenCloudResult<ResourceChange>> {
    return this.resource.mutate({
      method: "MOVE",
      path: oldName,
      destination: newName,
      type: "folder",
    });
  }

  async ensureDestination(
    destination: string,
  ): Promise<OpenCloudFailure | null> {
    const segments = destination.split("/").filter(Boolean);

    for (let index = 0; index < segments.length; index++) {
      const path = segments.slice(0, index + 1).join("/");
      let found = await this.resource.fetchMetadata(path);
      if (!found.success) return found;
      if (!found.data.exists) {
        const created = await this.create(path);
        if (created.success) continue;
        // Another client may have created the folder after our existence check.
        if (created.status !== 405 && created.status !== 409) return created;
        found = await this.resource.fetchMetadata(path);
        if (!found.success) return found;
        if (!found.data.exists) return created;
      }
      if (found.data.resource?.type !== "folder") {
        return {
          ...found,
          success: false as const,
          data: null,
          error: {
            code: "RESOURCE_TYPE_MISMATCH",
            message: `Expected a folder at '${spaceRelativePath(path)}'.`,
            retryable: false,
            details: {
              expected: "folder",
              actual: found.data.resource?.type ?? null,
            },
          },
        };
      }
    }
    return null;
  }
}
