import type { AxiosResponse } from "axios";
import type { JsonData } from "../types/json.types.js";
import {
  getChildElements,
  getFirstChildElement,
  parseHttpStatus,
} from "./webdav-elements.js";
import { failure, success } from "../core/result.js";
import type { OpenCloudResult, ResourceChange } from "../types/result.types.js";
/** A mutation's 207 is not successful if any reported child operation failed. */
export function parseMutationResponse(
  response: AxiosResponse<JsonData>,
  data: ResourceChange,
): OpenCloudResult<ResourceChange> {
  if (response.status !== 207) return success(response, data);
  const roots = getChildElements(response.data, "multistatus", {});
  const entries =
    roots.length === 1 && roots[0]
      ? getChildElements(roots[0].value, "response", roots[0].namespaces)
      : [];
  if (!entries.length)
    return failure(
      response,
      "INVALID_RESPONSE",
      "Unrecognized WebDAV mutation status response.",
      response.data,
    );
  for (const entry of entries) {
    const direct = getFirstChildElement(
      entry.value,
      "status",
      entry.namespaces,
    );
    const groups = getChildElements(entry.value, "propstat", entry.namespaces);
    const codes = [
      ...(direct ? [parseHttpStatus(direct.value)] : []),
      ...groups.map((group) =>
        parseHttpStatus(
          getFirstChildElement(group.value, "status", group.namespaces)?.value,
        ),
      ),
    ];
    if (!codes.length || codes.some((code) => code === null))
      return failure(
        response,
        "INVALID_RESPONSE",
        "Incomplete WebDAV mutation status information.",
        response.data,
      );
    if (codes.some((code) => code !== null && (code < 200 || code >= 300))) {
      return failure(
        response,
        "PARTIAL_FAILURE",
        "One or more WebDAV resource operations failed. Inspect the details before retrying.",
        response.data,
      );
    }
  }
  return success(response, data);
}
