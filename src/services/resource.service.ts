import type { AxiosInstance } from "axios";
import type {
  ExistsData,
  OpenCloudResult,
  ResourceChange,
  OpenCloudFailure,
} from "../types/result.types.js";
import { executeRequest } from "../core/request.js";
import {
  parseResourceMetadata,
  parseMutationResponse,
} from "../parsers/webdav.parser.js";
import {
  resourcePath,
  spaceRelativePath,
  normalizePath,
} from "../utils/path.utils.js";
import { failure } from "../core/result.js";

import { RESOURCE_PROPERTIES_XML } from "../constants/webdav.constants.js";

/** PROPFIND a path and project its metadata, treating 404 as a clean "missing". */
function fetchResourceMetadata(
  client: AxiosInstance,
  space: string,
  folder: string,
  file?: string,
): Promise<OpenCloudResult<ExistsData>> {
  const path = resourcePath(space, folder, file);
  const name = file ?? folder.split("/").filter(Boolean).at(-1) ?? "";
  return executeRequest(
    client,
    {
      method: "PROPFIND",
      url: path,
      headers: { Depth: "0", "Content-Type": "application/xml" },
      data: RESOURCE_PROPERTIES_XML,
    },
    (response) =>
      parseResourceMetadata(
        response,
        path,
        name,
        spaceRelativePath(folder, file),
      ),
    { exists: false, resource: null },
  );
}

/** Absence or a known different resource kind is a successful negative check. */
export function existsAs(
  kind: "file" | "folder",
  result: OpenCloudResult<ExistsData>,
): OpenCloudResult<ExistsData> {
  if (!result.success) return result;
  const type = result.data.resource?.type;
  const found = result.data.exists && (type === kind || type === "unknown");
  if (found) return result;
  return { ...result, data: { exists: false, resource: null } };
}

type ResourceMutation = { path: string; type: "file" | "folder" } & (
  | { method: "PUT"; content: Buffer; overwrite: boolean }
  | { method: "DELETE" | "MKCOL" }
  | { method: "MOVE"; destination: string }
);

export class ResourceService {
  constructor(
    private client: AxiosInstance,
    private space: string,
  ) {}

  fetchMetadata(path: string, file?: string) {
    return fetchResourceMetadata(this.client, this.space, path, file);
  }

  mutate(options: ResourceMutation): Promise<OpenCloudResult<ResourceChange>> {
    // Validate both paths before any metadata request or mutation.
    const url = resourcePath(this.space, options.path);
    const destination =
      options.method === "MOVE"
        ? resourcePath(this.space, options.destination)
        : null;
    if (
      !normalizePath(options.path) ||
      (options.method === "MOVE" && !normalizePath(options.destination))
    ) {
      return Promise.resolve(
        failure(
          undefined,
          "ROOT_OPERATION_NOT_ALLOWED",
          "The space root cannot be created, deleted, or renamed.",
          null,
        ),
      );
    }
    return this.performMutation(options, url, destination);
  }

  private async validateResourceType(
    path: string,
    expected: "file" | "folder",
  ): Promise<OpenCloudFailure | null> {
    const result = await this.fetchMetadata(path);
    if (!result.success) return result;
    const actual = result.data.resource?.type;
    const failed = !result.data.exists
      ? failure(
          undefined,
          "NOT_FOUND",
          `No resource exists at '${spaceRelativePath(path)}'.`,
          null,
        )
      : actual !== expected
        ? failure(
            undefined,
            "RESOURCE_TYPE_MISMATCH",
            `Expected a ${expected} at '${spaceRelativePath(path)}'.`,
            { expected, actual: actual ?? null },
          )
        : null;
    return failed
      ? {
          ...failed,
          status: result.status,
          requestId: result.requestId,
          warnings: result.warnings,
        }
      : null;
  }

  private async performMutation(
    options: ResourceMutation,
    url: string,
    destination: string | null,
  ): Promise<OpenCloudResult<ResourceChange>> {
    if (options.method === "DELETE" || options.method === "MOVE") {
      const failed = await this.validateResourceType(
        options.path,
        options.type,
      );
      if (failed) return failed;
    }
    const headers =
      options.method === "MOVE"
        ? {
            Destination: destination ?? "",
            Overwrite: "F",
            "Content-Length": "0",
          }
        : options.method === "PUT"
          ? {
              "Content-Length": String(options.content.length),
              "Content-Type": "application/octet-stream",
              ...(!options.overwrite ? { "If-None-Match": "*" } : {}),
            }
          : options.method === "MKCOL"
            ? { "Content-Length": "0" }
            : {};
    const resultPath =
      options.method === "MOVE" ? options.destination : options.path;
    return executeRequest(
      this.client,
      {
        method: options.method,
        url,
        headers,
        ...(options.method === "PUT" ? { data: options.content } : {}),
      },
      (response) =>
        parseMutationResponse(response, {
          name: normalizePath(resultPath).split("/").at(-1) ?? "",
          path: spaceRelativePath(resultPath),
          type: options.type,
          previousPath:
            options.method === "MOVE" ? spaceRelativePath(options.path) : null,
          body: response.data,
        }),
    );
  }
}
