import type { AxiosResponse } from "axios";
import type { JsonData } from "../types/json.types.js";
import {
  getChildElements,
  getFirstChildElement,
  getElementText,
  parseHttpStatus,
} from "./webdav-elements.js";
import { failure, success } from "../core/result.js";
import { httpFailure } from "../core/result.js";
import {
  normalizeDavPath,
  parseByteSize,
  type Element,
} from "./webdav-elements.js";
import { asJsonObject } from "../utils/validation.utils.js";
import {
  DAV_NAMESPACE,
  OWNCLOUD_NAMESPACE,
} from "../constants/webdav.constants.js";
import type { JsonValue } from "../types/json.types.js";
import type {
  ExistsData,
  OpenCloudResult,
  OpenCloudWarning,
  ResourceMetadata,
} from "../types/result.types.js";
type ObjectValue = { [key: string]: JsonValue };
/** Project WebDAV properties by namespace URI rather than a hardcoded prefix. */
export function parseResourceMetadata(
  response: AxiosResponse<JsonData>,
  path: string,
  name: string,
  relativePath: string,
): OpenCloudResult<ExistsData> {
  const invalid = (reason: string) =>
    failure(response, "INVALID_RESPONSE", reason, response.data);
  if (response.status !== 207)
    return invalid("Expected a WebDAV 207 response for an existence check.");
  const roots = getChildElements(response.data, "multistatus", {});
  if (roots.length !== 1 || !roots[0])
    return invalid(
      "OpenCloud returned an unrecognized WebDAV response structure.",
    );
  const root = roots[0];
  const entries = getChildElements(root.value, "response", root.namespaces);
  const matching = entries.filter(
    (entry) =>
      normalizeDavPath(
        getElementText(
          getFirstChildElement(entry.value, "href", entry.namespaces)?.value,
        ) ?? "",
      ) === normalizeDavPath(path),
  );
  const selected =
    entries.length === 1
      ? entries[0]
      : matching.length === 1
        ? matching[0]
        : undefined;
  if (!selected)
    return invalid("WebDAV response does not identify the requested resource.");
  return metadataResult(response, selected, name, relativePath);
}

export function metadataResult(
  response: AxiosResponse<JsonData>,
  selected: Element,
  name: string,
  relativePath: string,
): OpenCloudResult<ExistsData> {
  const invalid = (reason: string) =>
    failure(response, "INVALID_RESPONSE", reason, response.data);
  const scope = selected.namespaces;
  const resourceStatus = parseHttpStatus(
    getFirstChildElement(selected.value, "status", scope)?.value,
  );
  if (resourceStatus === 404)
    return success(response, { exists: false, resource: null });
  if (
    resourceStatus !== null &&
    (resourceStatus < 200 || resourceStatus >= 300)
  )
    return httpFailure(response, resourceStatus);
  const groups = getChildElements(selected.value, "propstat", scope);
  if (!groups.length)
    return invalid("WebDAV response has no property status information.");
  const properties: ObjectValue = {};
  const warnings: OpenCloudWarning[] = [];
  const successful: Element[] = [];
  let firstFailedStatus: number | null = null;
  for (const group of groups) {
    const code = parseHttpStatus(
      getFirstChildElement(group.value, "status", group.namespaces)?.value,
    );
    if (code === null)
      return invalid("WebDAV property group has an invalid or missing status.");
    const prop = getFirstChildElement(group.value, "prop", group.namespaces);
    if (!prop)
      return invalid("WebDAV property group has no properties element.");
    if (!asJsonObject(prop.value) && prop.value !== "")
      return invalid("WebDAV properties have an unexpected structure.");
    if (code >= 200 && code < 300) {
      successful.push(prop);
      for (const [key, value] of Object.entries(
        asJsonObject(prop.value) ?? {},
      )) {
        if (
          Object.hasOwn(properties, key) &&
          JSON.stringify(properties[key]) !== JSON.stringify(value)
        ) {
          return invalid(
            "WebDAV returned conflicting values for the same property.",
          );
        }
        Object.defineProperty(properties, key, {
          value,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    } else {
      firstFailedStatus ??= code;
      const names = Object.keys(asJsonObject(prop.value) ?? {}).filter(
        (key) => !key.startsWith("@_"),
      );
      for (const property of names.length ? names : [null])
        warnings.push({
          code: "PROPERTY_UNAVAILABLE",
          message: "A WebDAV property could not be retrieved.",
          status: code,
          property,
        });
    }
  }
  if (!successful.length) {
    const result =
      firstFailedStatus === 404
        ? invalid(
            "WebDAV returned only unavailable properties; resource existence could not be confirmed.",
          )
        : httpFailure(response, firstFailedStatus ?? 500);
    result.warnings = warnings;
    return result;
  }
  function property(local: string, uri = DAV_NAMESPACE): Element | undefined {
    for (const group of successful) {
      const value = getFirstChildElement(
        group.value,
        local,
        group.namespaces,
        uri,
      );
      if (value) return value;
    }
    return undefined;
  }
  const resourceType = property("resourcetype");
  const kind = resourceType
    ? getFirstChildElement(
        resourceType.value,
        "collection",
        resourceType.namespaces,
      )
      ? "folder"
      : "file"
    : "unknown";
  const contentLength = parseByteSize(
    getElementText(property("getcontentlength")?.value),
  );
  const owncloudSize = parseByteSize(
    getElementText(property("size", OWNCLOUD_NAMESPACE)?.value),
  );
  const size =
    kind === "folder"
      ? (owncloudSize ?? contentLength)
      : (contentLength ?? owncloudSize);
  if (kind === "unknown")
    warnings.push({
      code: "MISSING_RESOURCE_TYPE",
      message: "The server did not provide the resource type.",
      status: null,
      property: "resourcetype",
    });
  if (
    size === null &&
    (property("getcontentlength") || property("size", OWNCLOUD_NAMESPACE))
  ) {
    warnings.push({
      code: "INVALID_PROPERTY_VALUE",
      message:
        "Resource size is unavailable or outside safe numeric precision.",
      status: null,
      property: "size",
    });
  }
  const resource: ResourceMetadata = {
    name: getElementText(property("displayname")?.value) ?? name,
    path: relativePath,
    type: kind,
    id:
      getElementText(property("fileid", OWNCLOUD_NAMESPACE)?.value) ??
      getElementText(property("id", OWNCLOUD_NAMESPACE)?.value),
    size,
    etag: getElementText(property("getetag")?.value),
    lastModified: getElementText(property("getlastmodified")?.value),
    contentType: getElementText(property("getcontenttype")?.value),
  };
  return success(response, { exists: true, resource }, warnings);
}
