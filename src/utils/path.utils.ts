export function validatePathSegment(segment: string): void {
  if (
    !segment ||
    segment === "." ||
    segment === ".." ||
    // eslint-disable-next-line no-control-regex -- Reject control characters in resource names.
    /[/\\\u0000-\u001F\u007F]/.test(segment)
  ) {
    throw new TypeError("Invalid resource path segment.");
  }
}

/** Inputs are decoded paths. Percent signs are literal and encoded exactly once. */
export function normalizePath(path: string): string {
  const segments = path.split("/").filter(Boolean);
  for (const segment of segments) validatePathSegment(segment);
  return segments.join("/");
}

export function spaceRelativePath(folder: string, file?: string): string {
  const path = normalizePath(folder);
  if (file !== undefined) validatePathSegment(file);
  return [
    ...(path ? path.split("/") : []),
    ...(file === undefined ? [] : [file]),
  ]
    .map(encodeURIComponent)
    .join("/");
}

export function resourcePath(
  space: string,
  folder = "",
  file?: string,
): string {
  validatePathSegment(space);
  const relative = spaceRelativePath(folder, file);
  return `/dav/spaces/${encodeURIComponent(space)}${relative ? `/${relative}` : ""}`;
}
