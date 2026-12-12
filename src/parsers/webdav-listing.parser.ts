import type { AxiosResponse } from "axios";
import type { JsonData } from "../types/json.types.js";
import {
  getChildElements,
  getFirstChildElement,
  getElementText,
  parseHttpStatus,
} from "./webdav-elements.js";
import { failure, success } from "../core/result.js";
import { validatePathSegment } from "../utils/path.utils.js";
import { OWNCLOUD_NAMESPACE } from "../constants/webdav.constants.js";
import { metadataResult } from "./webdav-metadata.parser.js";
import type {
  FolderListData,
  OpenCloudResult,
  OpenCloudWarning,
} from "../types/result.types.js";
/** Compare decoded segments independently, preserving literal percent characters. */
function hrefSegments(href: string): string[] | null {
  try {
    const segments = new URL(href, "https://dav.invalid").pathname
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
    for (const segment of segments) validatePathSegment(segment);
    return segments;
  } catch {
    return null;
  }
}

export function parseFolderListing(
  response: AxiosResponse<JsonData>,
  path: string,
  spaceRoot: string,
): OpenCloudResult<FolderListData> {
  const invalid = (reason: string) =>
    failure(response, "INVALID_RESPONSE", reason, response.data);
  if (response.status !== 207)
    return invalid("Expected a WebDAV 207 response for a folder listing.");
  const roots = getChildElements(response.data, "multistatus", {});
  if (roots.length !== 1 || !roots[0])
    return invalid(
      "OpenCloud returned an unrecognized WebDAV response structure.",
    );
  const root = roots[0];
  const parent = hrefSegments(path);
  const space = hrefSegments(spaceRoot);
  if (!parent || !space) return invalid("Invalid WebDAV listing request path.");
  const folderPath =
    "/" +
    parent.slice(space.length).join("/") +
    (parent.length > space.length ? "/" : "");
  const items: FolderListData["items"] = [];
  const warnings: OpenCloudWarning[] = [];
  const seen = new Set<string>();
  for (const entry of getChildElements(
    root.value,
    "response",
    root.namespaces,
  )) {
    const href = getElementText(
      getFirstChildElement(entry.value, "href", entry.namespaces)?.value,
    );
    const segments = href ? hrefSegments(href) : null;
    if (!segments)
      return invalid(
        "WebDAV listing contains an invalid or missing resource href.",
      );
    const key = JSON.stringify(segments);
    if (seen.has(key))
      return invalid("WebDAV listing contains duplicate resources.");
    seen.add(key);
    if (
      !parent.every((part, index) => segments[index] === part) ||
      segments.length < parent.length ||
      segments.length > parent.length + 1
    ) {
      return invalid(
        "WebDAV listing contains a resource outside the requested directory's immediate children.",
      );
    }
    const self = segments.length === parent.length;
    const relative = segments
      .slice(space.length)
      .map(encodeURIComponent)
      .join("/");
    const parsed = metadataResult(
      response,
      entry,
      segments.at(-1) ?? "",
      relative,
    );
    if (!parsed.success) return parsed;
    warnings.push(...parsed.warnings);
    const resource = parsed.data.resource;
    if (!resource)
      return invalid("A resource in the WebDAV listing could not be found.");
    if (resource.type === "unknown")
      return invalid(
        "WebDAV listing is missing the resource type; file or folder could not be determined.",
      );
    if (self) {
      if (resource.type === "file")
        return failure(
          response,
          "RESOURCE_TYPE_MISMATCH",
          "Expected a folder, but the server reported a file.",
          { expected: "folder", actual: "file" },
        );
      continue;
    }
    let permissions: string | null = null;
    for (const group of getChildElements(
      entry.value,
      "propstat",
      entry.namespaces,
    )) {
      const code = parseHttpStatus(
        getFirstChildElement(group.value, "status", group.namespaces)?.value,
      );
      const prop = getFirstChildElement(group.value, "prop", group.namespaces);
      if (code !== null && code >= 200 && code < 300 && prop) {
        permissions =
          getElementText(
            getFirstChildElement(
              prop.value,
              "permissions",
              prop.namespaces,
              OWNCLOUD_NAMESPACE,
            )?.value,
          ) ?? permissions;
      }
    }
    items.push({
      id: resource.id,
      name: resource.name,
      type: resource.type,
      path:
        folderPath +
        (segments.at(-1) ?? "") +
        (resource.type === "folder" ? "/" : ""),
      size: resource.size,
      mimeType: resource.contentType,
      etag: resource.etag,
      lastModified: resource.lastModified,
      permissions,
    });
  }
  return success(response, { path: folderPath, items }, warnings);
}
