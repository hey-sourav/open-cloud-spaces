import type { AxiosResponse } from "axios";
import type { FileMetadata } from "../types/result.types.js";
import { responseContentType, responseHeader } from "../utils/headers.utils.js";
import { spaceRelativePath } from "../utils/path.utils.js";
/** Project download metadata from response headers, avoiding a second request. */
export function parseFileMetadata(
  response: AxiosResponse<Buffer>,
  filePath: string,
): FileMetadata {
  const name = filePath.split("/").filter(Boolean).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  const contentType = responseContentType(response.headers);
  const [media, ...parameters] = contentType.split(";");
  const charset = parameters
    .map((parameter) => /^\s*charset\s*=\s*"?([^";]+)"?/i.exec(parameter)?.[1])
    .find((value) => value !== undefined);
  return {
    name,
    path: spaceRelativePath(filePath),
    extension: dot > 0 ? name.slice(dot).toLowerCase() : null,
    mimeType: media?.trim() ? media.trim().toLowerCase() : null,
    charset: charset?.trim().toLowerCase() ?? null,
    id: responseHeader(response, "oc-fileid"),
    size: response.data.length,
    etag: responseHeader(response, "etag"),
    lastModified: responseHeader(response, "last-modified"),
  };
}
