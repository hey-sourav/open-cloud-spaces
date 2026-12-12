import { parseFileMetadata } from "../parsers/file.parser.js";
import { normalizeResponseData } from "../parsers/response.parser.js";
import type { AxiosInstance, AxiosResponse } from "axios";
import { isAxiosError } from "axios";
import type { JsonData } from "../types/json.types.js";
import type {
  FileDownload,
  OpenCloudResult,
  ResourceChange,
  ExistsData,
  ResourceMetadata,
} from "../types/result.types.js";
import { failure, axiosFailure, httpFailure, success } from "../core/result.js";
import { OpenCloudError } from "../errors/opencloud.error.js";
import { responseContentType } from "../utils/headers.utils.js";
import {
  resourcePath,
  spaceRelativePath,
  normalizePath,
  validatePathSegment,
} from "../utils/path.utils.js";
import type { ResourceService } from "./resource.service.js";
import { existsAs } from "./resource.service.js";
import type { UploadOptions } from "../types/file.types.js";
import type { FolderService } from "./folder.service.js";
import { DIRECTORY_CONTENT_TYPE } from "../constants/webdav.constants.js";
function isDirectoryResponse(response: AxiosResponse): boolean {
  return responseContentType(response.headers)
    .toLowerCase()
    .includes(DIRECTORY_CONTENT_TYPE);
}

export class FileService {
  constructor(
    private client: AxiosInstance,
    private space: string,
    private resource: ResourceService,
    private folders: FolderService,
  ) {}

  /** Download original file bytes; failures throw OpenCloudError with a JSON result. */
  read(filePath: string): Promise<Buffer>;
  read(
    filePath: string,
    options: { withMetadata: true },
  ): Promise<FileDownload>;
  async read(
    filePath: string,
    options?: { withMetadata?: boolean },
  ): Promise<Buffer | FileDownload> {
    const result = await this.download(filePath);
    if (!result.success) throw new OpenCloudError(result);
    return options?.withMetadata ? result.data : result.data.bytes;
  }

  /** Download bytes and response metadata; HTTP/transport failures are results. */
  async download(filePath: string): Promise<OpenCloudResult<FileDownload>> {
    const url = resourcePath(this.space, filePath);
    if (!normalizePath(filePath))
      return failure(
        undefined,
        "RESOURCE_TYPE_MISMATCH",
        "The space root is a folder.",
        { expected: "file", actual: "folder" },
      );
    try {
      const response = await this.client.request<Buffer>({
        method: "GET",
        url,
        responseType: "arraybuffer",
      });
      if (response.status < 200 || response.status >= 300) {
        return httpFailure({
          ...response,
          data: normalizeResponseData(
            response.data,
            responseContentType(response.headers),
          ),
        });
      }
      if (isDirectoryResponse(response))
        return failure(
          response,
          "RESOURCE_TYPE_MISMATCH",
          `Expected a file at '${spaceRelativePath(filePath)}', but the server returned a folder.`,
          { expected: "file", actual: "folder" },
        );
      return success(response, {
        bytes: response.data,
        resource: parseFileMetadata(response, filePath),
      });
    } catch (error) {
      if (!isAxiosError<JsonData>(error)) throw error;
      return axiosFailure(error);
    }
  }

  async upload({
    buffer,
    fileName,
    destination,
    overwrite = true,
    ensureDestination = false,
  }: UploadOptions): Promise<OpenCloudResult<ResourceChange>> {
    // Validate the complete path before creating any folders.
    resourcePath(this.space, destination, fileName);
    if (!overwrite) {
      // Some OpenCloud deployments ignore conditional PUT headers. Check first,
      // while retaining If-None-Match for servers that enforce it atomically.
      const existing = await this.resource.fetchMetadata(destination, fileName);
      if (!existing.success) return existing;
      if (existing.data.exists) {
        return {
          ...failure(
            undefined,
            "FILE_ALREADY_EXISTS",
            `A resource already exists at '${spaceRelativePath(destination, fileName)}'; overwrite is disabled.`,
            null,
          ),
          status: existing.status,
          requestId: existing.requestId,
          warnings: existing.warnings,
        };
      }
    }
    if (ensureDestination) {
      const failed = await this.folders.ensureDestination(destination);
      if (failed) return failed;
    }
    const result = await this.resource.mutate({
      method: "PUT",
      path: [destination, fileName].filter(Boolean).join("/"),
      content: buffer,
      overwrite,
      type: "file",
    });
    if (!overwrite && !result.success && result.status === 412) {
      return {
        ...result,
        error: {
          ...result.error,
          code: "FILE_ALREADY_EXISTS",
          message: `A resource already exists at '${spaceRelativePath(destination, fileName)}'; overwrite is disabled.`,
        },
      };
    }
    return result;
  }

  delete(filePath: string): Promise<OpenCloudResult<ResourceChange>> {
    return this.resource.mutate({
      method: "DELETE",
      path: filePath,
      type: "file",
    });
  }

  rename(
    filePath: string,
    newFileName: string,
  ): Promise<OpenCloudResult<ResourceChange>> {
    validatePathSegment(newFileName);
    const parent = normalizePath(filePath).split("/").slice(0, -1).join("/");
    return this.resource.mutate({
      method: "MOVE",
      path: filePath,
      destination: [parent, newFileName].filter(Boolean).join("/"),
      type: "file",
    });
  }

  exists(filePath: string): Promise<OpenCloudResult<ExistsData>> {
    return this.resource
      .fetchMetadata(filePath)
      .then((result) => existsAs("file", result));
  }

  /** Read file metadata without downloading content; absence returns NOT_FOUND. */
  async stat(filePath: string): Promise<OpenCloudResult<ResourceMetadata>> {
    const result = await this.resource.fetchMetadata(filePath);
    if (!result.success) return result;
    const resource = result.data.resource;
    if (result.data.exists && resource && resource.type !== "folder") {
      return { ...result, data: resource };
    }
    const mismatch = result.data.exists;
    const failed = failure(
      undefined,
      mismatch ? "RESOURCE_TYPE_MISMATCH" : "NOT_FOUND",
      mismatch
        ? `Expected a file at '${spaceRelativePath(filePath)}', but the server reported a folder.`
        : `No file exists at '${spaceRelativePath(filePath)}'.`,
      mismatch ? { expected: "file", actual: resource?.type ?? null } : null,
    );
    return {
      ...failed,
      status: result.status,
      requestId: result.requestId,
      warnings: result.warnings,
    };
  }
}
