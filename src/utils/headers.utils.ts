import { AxiosHeaders, type AxiosResponse } from "axios";
export function responseContentType(headers: AxiosResponse["headers"]): string {
  if (headers instanceof AxiosHeaders)
    return String(headers.get("content-type") ?? "");
  const entry = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "content-type",
  );
  return typeof entry?.[1] === "string" ? entry[1] : "";
}

export function responseHeader(
  response: AxiosResponse,
  name: string,
): string | null {
  const headers = response.headers;
  const value =
    headers instanceof AxiosHeaders
      ? headers.get(name)
      : Object.entries(headers).find(
          ([key]) => key.toLowerCase() === name.toLowerCase(),
        )?.[1];
  return typeof value === "string" ? value : null;
}
