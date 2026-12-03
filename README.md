# Open Cloud Spaces

A JavaScript and TypeScript client for OpenCloud Spaces WebDAV operations and
Graph storage statistics.

- **Predictable results.** Every method except `file.read()` resolves to the same
  `{ success, status, data, error, warnings, requestId }` shape — no thrown
  exceptions for ordinary HTTP or network failures.
- **No WebDAV XML in your code.** Responses are converted centrally, so you never
  parse `d:multistatus` or juggle namespace prefixes.
- **Safe by construction.** Results never leak Axios request objects, credentials,
  or raw error internals.
- **Typed.** Ships ESM and CommonJS builds with full type declarations for both.

Requires **Node.js 22 or newer**.

## Table of contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Paths](#paths)
- [The result contract](#the-result-contract)
- [API reference](#api-reference)
  - [Space statistics](#space-statistics)
  - [Folder methods](#folder-methods)
  - [File methods](#file-methods)
- [Error codes](#error-codes)
- [Warnings](#warnings)
- [Recipes](#recipes)
- [TypeScript](#typescript)
- [Security notes](#security-notes)
- [Development](#development)
- [License](#license)

## Installation

```sh
npm install open-cloud-spaces
```

```ts
// ESM
import { OpenCloudSpaces, OpenCloudError } from "open-cloud-spaces";
```

```js
// CommonJS
const { OpenCloudSpaces, OpenCloudError } = require("open-cloud-spaces");
```

## Quick start

```ts
import { OpenCloudSpaces, OpenCloudError } from "open-cloud-spaces";

const spaces = new OpenCloudSpaces({
  base_url: "https://cloud.example.com",
  user: process.env.OPENCLOUD_USER!,
  token: process.env.OPENCLOUD_TOKEN!,
  space: process.env.OPENCLOUD_SPACE!,
});

// 1. Create a folder.
const created = await spaces.folder.create("Reports");
if (!created.success)
  throw new Error(`${created.error.code}: ${created.error.message}`);

// 2. Upload a file into it.
await spaces.file.upload({
  destination: "Reports",
  fileName: "hello.txt",
  buffer: Buffer.from("Hello, OpenCloud!"),
});

// 3. Check that it is there, and read its metadata.
const found = await spaces.file.exists("Reports/hello.txt");
if (found.success) {
  console.log(found.data.resource?.size, found.data.resource?.contentType);
}

// 4. Download the bytes and metadata. This is the one method that throws.
try {
  const { bytes, resource } = await spaces.file.read("Reports/hello.txt", {
    withMetadata: true,
  });
  console.log(bytes.toString("utf8"));
  console.log(resource.name);      // "hello.txt"
  console.log(resource.extension); // ".txt"
  console.log(resource.mimeType);  // e.g. "text/plain"
  console.log(resource.size);      // File size in bytes
} catch (error) {
  if (!(error instanceof OpenCloudError)) throw error;
  console.error(error.code, error.status, error.result.error.message);
}
```

## Configuration

The constructor takes a single object. The four connection fields are required;
`rejectUnauthorized` is optional and defaults to `true`.

```ts
const spaces = new OpenCloudSpaces({
  base_url: "https://cloud.example.com",
  user: "admin",
  token: "an-opencloud-app-token",
  space: "a5e65938-…$c8857d73-…",
});
```

| Field      | Type     | Description                                           |
| ---------- | -------- | ----------------------------------------------------- |
| `base_url` | `string` | Server origin. The DAV prefix is added for you.       |
| `user`     | `string` | Username, sent via HTTP Basic auth.                   |
| `token`    | `string` | OpenCloud app token, used as the password.            |
| `space`    | `string` | Target space ID. Encoded automatically, `$` included. |
| `rejectUnauthorized` | `boolean` | Verify TLS certificates. Defaults to `true`; use `false` only for local development with self-signed certificates. |

Requests time out after 30 seconds and do not follow redirects. Upload bodies
and response bodies are limited to 5 MiB (5,242,880 bytes).

Keep credentials in environment variables or a secret manager — never commit them.

The instance exposes exactly two namespaces:

```ts
spaces.folder; // folder operations
spaces.file; // file operations
```

## Paths

Pass **one full path relative to the space root** for every method except
`file.upload()`.

```ts
await spaces.file.exists("Reports/2026/summary.pdf"); // ✅
await spaces.folder.exists("Reports/2026"); // ✅
await spaces.folder.exists(""); // ✅ the space root
```

`file.upload()` is the single exception, because the file does not exist yet and
the destination folder and filename are distinct inputs:

```ts
await spaces.file.upload({
  destination: "Reports/2026",
  fileName: "summary.pdf",
  buffer: buffer,
});
```

Rename takes the **full current path** and the **new name only** — a rename does
not move a resource to a different parent:

```ts
await spaces.file.rename("Reports/old.txt", "new.txt"); // → Reports/new.txt
await spaces.folder.rename("Reports/2025", "Archive"); // → Reports/Archive
```

File and folder renames send `Overwrite: F` to preserve an existing destination.
If the destination already exists, the server normally returns HTTP `412`,
reported as a `PRECONDITION_FAILED` result.

Rules the client enforces for you:

- Every segment is URL-encoded, so spaces, `#`, `%`, and non-ASCII names are safe.
- Leading and trailing slashes are ignored.
- `.` and `..` segments throw a `TypeError` **before** any request is sent.
- Returned `path` values are encoded and relative to the space root — no DAV
  prefix, no space ID — so they are safe to store and reuse.

## The result contract

Every method except `file.read()` resolves to an `OpenCloudResult<T>`:

```ts
{
  success: boolean;
  status: number | null;   // HTTP status; null when no response arrived
  data: T | null;          // non-null only when success is true
  error: { code, message, retryable, details } | null;
  warnings: Array<{ code, message, status, property }>;
  requestId: string | null; // from x-request-id / oc-request-id
}
```

`success` is a TypeScript discriminant — check it first and the compiler narrows
`data` and `error` for you:

```ts
const result = await spaces.folder.exists("Reports");
if (result.success) {
  result.data.resource; // ✅ data is non-null here
} else {
  result.error.code; // ✅ error is non-null here
}
```

An existence check succeeds even when the resource is absent: check
`result.data.exists` after checking `result.success`. Missing resources return
`{ exists: false, resource: null }`; permission, network, and server errors remain
failures. An existence check does not guarantee the resource will still exist
when a later operation runs.

`file.read()` is the deliberate exception: it returns a `Buffer` directly and
rejects with `OpenCloudError` on failure. That error carries the identical
failure object on `error.result`, plus `error.code` and `error.status` shortcuts.

### Missing resources

| Method | Behavior when absent |
| --- | --- |
| `file.exists()`, `folder.exists()` | Resolves with `success: true`, `data: { exists: false, resource: null }`, and `error: null`. |
| `file.read()` (with or without metadata) | Rejects with `OpenCloudError` whose `code` is `NOT_FOUND`. |
| `file.stat()` | Resolves with `success: false`, `data: null`, and `error.code: "NOT_FOUND"`. |
| `file.delete()`, `folder.delete()` | Resolves with a `NOT_FOUND` failure; absence is not treated as a successful deletion. |

`status` preserves the server's HTTP status: normally `404` for absence, or `207`
when an existence/stat response contains a resource-level `404` inside WebDAV
multi-status. Property-level failures do not establish absence; they produce
metadata warnings or `INVALID_RESPONSE` if existence cannot be determined.

**Migration:** `exists()` previously returned `NOT_FOUND` failures for missing
resources or the other resource kind. Now use `result.success && !result.data.exists`
to detect a negative check.

## API reference

### Space statistics

#### `stats(): Promise<OpenCloudResult<SpaceStats>>`

Returns storage quota and recursive file and folder counts for the configured
`space`, excluding the root folder from the count.

```ts
const result = await spaces.stats();
if (result.success) {
  console.log(result.data.statistics.totalFiles);
  console.log(result.data.statistics.totalFolders);
  console.log(result.data.storage.usedBytes);
  console.log(result.data.storage.usagePercentage);
  console.log(result.data.fileTypes.images); // { count, sizeBytes }
} else {
  console.error(result.error.code, result.error.message);
}
```

Example `result.data` from a successful live test against a local OpenCloud
server (the space ID is replaced with a placeholder):

```json
{
  "spaceId": "YOUR_SPACE_ID",
  "spaceName": "MeraDhan",
  "spaceType": "project",
  "lastModified": "2026-11-19T19:17:28.603478505Z",
  "storage": {
    "totalBytes": 1000000000,
    "usedBytes": 175175,
    "remainingBytes": 999824825,
    "usagePercentage": 0.0175175,
    "status": "normal"
  },
  "statistics": {
    "totalFiles": 120,
    "totalFolders": 33
  },
  "fileTypes": {
    "images": { "count": 1, "sizeBytes": 170823 },
    "videos": { "count": 0, "sizeBytes": 0 },
    "documents": { "count": 61, "sizeBytes": 3330 },
    "audio": { "count": 0, "sizeBytes": 0 },
    "archives": { "count": 0, "sizeBytes": 0 },
    "others": { "count": 58, "sizeBytes": 1022 }
  },
  "lastSyncedAt": "2026-12-03T10:44:26.464Z"
}
```

`data` includes `spaceId`, `spaceName`, `spaceType`, `lastModified`, `storage`
(`totalBytes`, `usedBytes`, `remainingBytes`, `usagePercentage`, `status`),
`statistics` (`totalFiles`, `totalFolders`), `fileTypes`, and `lastSyncedAt`.
File types are grouped by MIME type into `images`, `videos`, `documents`, `audio`,
`archives`, and `others`; missing or unrecognized MIME types go into `others`.
Each category has a numeric `count` and a nullable `sizeBytes`. Folder sizes are excluded.
Unavailable or invalid quota fields and category byte totals are `null`, with
warnings. Graph JSON containing unsafe numeric literals is rejected by the
response decoder. Percentage is `null` when total quota is zero or unavailable,
or used quota is unavailable. All byte values use bytes.

A successful result can still include `PROPERTY_UNAVAILABLE` warnings. In the
live test, some WebDAV resources returned property-level `404` responses for
`d:displayname`, `d:getcontentlength`, or `d:getcontenttype`; the overall call
succeeded with HTTP `200`. Names can fall back to resource paths, and sizes can
fall back to `oc:size`. If a file's size remains unknown, its category's
`sizeBytes` is `null`, while its file count is still included. Missing MIME
types are counted under `others`. Warnings from multiple resources can repeat.

The method requests `/graph/v1.0/drives/{spaceId}`, then lists each directory
with `Depth: 1` using the configured credentials. It makes one Graph request
plus one WebDAV request per directory, so large spaces take longer. Any request
failure returns a failure with no partial totals. On success, `status` and
`requestId` refer to the Graph response; warnings include all listings.
Results reflect the traversal time, rather than an atomic snapshot. Membership,
pending uploads, and deleted items are not counted.

### Folder methods

#### `folder.list(path?): Promise<OpenCloudResult<FolderListData>>`

Lists the immediate files and folders in a directory using `PROPFIND` with
`Depth: 1`. Omit the path or pass `""` or `"/"` to list the space root.
The current directory itself is excluded.

```ts
// Root directory: these calls are equivalent.
await spaces.folder.list();
await spaces.folder.list("");
await spaces.folder.list("/");

// Nested directories accept paths with or without surrounding slashes.
const result = await spaces.folder.list("/Documents/");
if (result.success) {
  console.log(result.data.path); // "/Documents/"
  for (const item of result.data.items) {
    console.log(item.name, item.type, item.size, item.mimeType);
  }
} else {
  console.error(result.error.message);
}
```

`data` contains `{ path, items }`. Each item includes `id`, `name`, `type`,
`path`, `size`, `mimeType`, `etag`, `lastModified`, and `permissions`.
Listing paths are decoded, start with `/`, and end with `/` for folders.
Pass them directly to client methods; do not URL-encode them first.
Unavailable metadata is `null`. Each item's `type` is `"file"` or `"folder"`;
if the server omits the resource type, the listing returns `INVALID_RESPONSE`.
Empty directories return `items: []`. Missing directories return
a `NOT_FOUND` failure, and file targets return `RESOURCE_TYPE_MISMATCH`.
Authentication uses the client's configured credentials.

Example response for `/Documents/`:

```json
{
  "success": true,
  "status": 207,
  "data": {
    "path": "/Documents/",
    "items": [
      {
        "id": "FOLDER_ID",
        "name": "Images",
        "type": "folder",
        "path": "/Documents/Images/",
        "size": 204800,
        "mimeType": null,
        "etag": null,
        "lastModified": null,
        "permissions": "R"
      },
      {
        "id": "FILE_ID",
        "name": "profile.png",
        "type": "file",
        "path": "/Documents/profile.png",
        "size": 102400,
        "mimeType": "image/png",
        "etag": "\"v1\"",
        "lastModified": null,
        "permissions": "R"
      }
    ]
  },
  "error": null,
  "warnings": [],
  "requestId": null
}
```

Use `type` to choose a folder or file icon in your frontend. On a folder click,
pass its `path` back to `list()` to load that directory:

```ts
import type { FolderListItem } from "open-cloud-spaces";

async function onFolderClick(item: FolderListItem) {
  if (item.type !== "folder") return;

  const result = await spaces.folder.list(item.path);
  if (!result.success) {
    console.error(result.error.message);
    return;
  }

  // Render result.data.items and use result.data.path as the current directory.
  return result.data;
}
```

Names containing spaces, Unicode, `#`, or `%` are encoded automatically in
requests. Folder sizes use `oc:size` when available; file sizes use
`getcontentlength`, with `oc:size` as a fallback. Sizes are in bytes.

#### `folder.exists(path): Promise<OpenCloudResult<ExistsData>>`

Checks whether a **folder** exists at `path`.

```ts
const result = await spaces.folder.exists("Reports");
if (result.success) {
  console.log(result.data.exists); // true or false
  console.log(result.data.resource?.type); // "folder" when present
}
```

Returns `success: true` with `exists: false` and `resource: null` when nothing is
there or a file occupies the path. If the server omits the resource type, a
present resource is returned with type `"unknown"` and a warning.

#### `folder.create(path): Promise<OpenCloudResult<ResourceChange>>`

Creates a collection. The parent folder must already exist, otherwise the server
replies `409` → `CONFLICT`.

```ts
const created = await spaces.folder.create("Reports/2026");
console.log(created.data?.path); // "Reports/2026"
```

#### `folder.rename(path, newName): Promise<OpenCloudResult<ResourceChange>>`

```ts
const renamed = await spaces.folder.rename("Reports/2025", "Archive");
console.log(renamed.data?.path); // "Reports/Archive"
console.log(renamed.data?.previousPath); // "Reports/2025"
```

#### `folder.delete(path): Promise<OpenCloudResult<ResourceChange>>`

Deletes the folder **and its contents**. A successful delete typically returns
HTTP `204` with `data.body` as `{}`. A missing folder returns a `NOT_FOUND` failure.

### File methods

#### `file.exists(path): Promise<OpenCloudResult<ExistsData>>`

Checks whether a **file** exists at `path`. A missing path or a folder at that
path returns `success: true`, `exists: false`, and `resource: null`. If the server
omits the resource type, a present resource is returned with type `"unknown"`
and a warning.

```ts
const found = await spaces.file.exists("Reports/hello.txt");
if (found.success && found.data.exists) {
  const { name, size, etag, lastModified, contentType, id } =
    found.data.resource!;
}
```

#### `file.stat(path): Promise<OpenCloudResult<ResourceMetadata>>`

Returns file metadata without downloading content, using one PROPFIND request.
Unlike `exists()`, a missing file returns a `NOT_FOUND` failure. A folder at the
path returns `RESOURCE_TYPE_MISMATCH`. Permission, network, and server errors
remain failures; unavailable metadata properties produce warnings.

```ts
const result = await spaces.file.stat("Reports/hello.txt");
if (result.success) {
  console.log(result.data.name, result.data.size, result.data.contentType);
} else {
  console.error(result.error.code, result.error.message);
}
```

`stat()` returns `ResourceMetadata` with `contentType` (the server's full content
type), rather than the download-only `FileMetadata` fields `mimeType`, `charset`,
and `extension`. Size may be `null` when the server does not provide a usable value.

#### `file.upload({ destination, fileName, buffer, overwrite?, ensureDestination? }): Promise<OpenCloudResult<ResourceChange>>`

Uploads bytes, creating or overwriting the file. `destination` is the folder
path relative to the space root (use `""` for the root). By default, the destination
folder must already exist and existing files are overwritten.

```ts
await spaces.file.upload({
  destination: "Reports",
  fileName: "report.pdf",
  buffer: await fs.readFile("./report.pdf"),
});
```

`buffer` must be a `Buffer`. Content-Length and a binary content type are
set for you.

To create missing destination folders and protect existing files:

```ts
const result = await spaces.file.upload({
  destination: "Reports/2026/November",
  fileName: "hello.txt",
  buffer: Buffer.from("Hello, OpenCloud!"),
  overwrite: false,
  ensureDestination: true,
});

if (!result.success) {
  if (result.error.code === "FILE_ALREADY_EXISTS") {
    console.log("The file already exists; choose another name.");
  } else {
    console.error(result.error.code, result.error.message);
  }
}
```

| Option | Default | Behavior |
| --- | --- | --- |
| `overwrite` | `true` | Set to `false` to reject an upload when the target already exists. |
| `ensureDestination` | `false` | Set to `true` to check the destination folder and create it and any missing parents before uploading. |

`overwrite: false` sends `If-None-Match: *` with the PUT, so the server checks
existence atomically, including concurrent uploads. A rejected condition returns
`success: false`, `status: 412`, and `error.code: "FILE_ALREADY_EXISTS"`.
This relies on the server honoring HTTP conditional requests
([HTTP semantics](https://www.rfc-editor.org/rfc/rfc9110.html#name-if-none-match)).

`ensureDestination: true` checks folders from the space root down and creates missing
ones in order. Existing folders are reused; a file occupying a folder path returns
`RESOURCE_TYPE_MISMATCH`. Permission, network, or folder-creation failures stop
the operation before uploading. The space root itself is never created. Folders
created before a later failure remain in place; the operation is not transactional.

TypeScript consumers can import `UploadOptions` to reuse the options type.

#### `file.read(path): Promise<Buffer>`

Downloads the original bytes for any file type, up to the 5 MiB response limit.
XML and JSON files are **not** parsed.

```ts
try {
  const bytes = await spaces.file.read("Reports/report.pdf");
} catch (error) {
  if (!(error instanceof OpenCloudError)) throw error; // real bugs still surface
  console.error(error.code, error.status);
}
```

Pointing this at a folder throws `RESOURCE_TYPE_MISMATCH` rather than silently
handing back a directory listing as if it were file content.

To also get the file name, extension, MIME type, and size, pass
`{ withMetadata: true }` as shown below. Without that option, the result is only
a `Buffer`.

#### `file.read(path, { withMetadata: true }): Promise<FileDownload>`

Returns the bytes **and** the file's metadata. The metadata comes from the
download response headers, so this costs **no extra request**.
The name and extension come from the requested path; size is the actual
downloaded byte length. MIME type comes from the server's `Content-Type` header
and may be `null` when that header is unavailable.

```ts
const { bytes, resource } = await spaces.file.read("Reports/report.pdf", {
  withMetadata: true,
});

resource.extension; // ".pdf"
resource.mimeType; // "application/pdf"
resource.charset; // "utf-8" for text types, otherwise null
resource.size; // 51_234 (byte length of the downloaded content)
resource.etag; // '"abc123"'
resource.lastModified; // "Thu, 19 Nov 2026 00:00:00 GMT"
resource.id; // OpenCloud file ID, when the server sends one
resource.name; // "report.pdf"
resource.path; // "Reports/report.pdf"
```

```ts
interface FileDownload {
  bytes: Buffer;
  resource: FileMetadata;
}

interface FileMetadata {
  name: string;
  path: string;
  extension: string | null; // lowercase, including the dot
  mimeType: string | null; // media type without parameters
  charset: string | null;
  id: string | null;
  size: number; // always known: the actual byte length
  etag: string | null;
  lastModified: string | null;
}
```

Use `file.stat()` for metadata without downloading the file, or `file.exists()`
when absence should be a successful negative check. Both use PROPFIND to obtain
the server's display name and resource type.

#### `file.rename(path, newFileName): Promise<OpenCloudResult<ResourceChange>>`

#### `file.delete(path): Promise<OpenCloudResult<ResourceChange>>`

A missing file returns `success: false` with `error.code: "NOT_FOUND"`.

### Returned data shapes

```ts
interface ExistsData {
  // exists()
  exists: boolean;
  resource: ResourceMetadata | null;
}

interface ResourceMetadata {
  name: string;
  path: string; // encoded, relative to the space root
  type: "folder" | "file" | "unknown";
  id: string | null;
  size: number | null; // null when absent or not a safe integer
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
}

interface ResourceChange {
  // create / upload / rename / delete
  name: string;
  path: string;
  type: "folder" | "file";
  previousPath: string | null; // set on rename only
  body: JsonData; // converted server body, usually {}
}
```

Raw WebDAV properties are intentionally omitted; unavailable ones become
[warnings](#warnings) instead.

## Error codes

`error.code` is stable — switch on it rather than parsing messages. `error.message`
prefers the server's own message when one is present. `error.retryable` marks the
transient cases.

| Code                     | Meaning                                              | Retryable |
| ------------------------ | ---------------------------------------------------- | --------- |
| `NOT_FOUND`              | Required resource is missing; `exists()` returns false instead | no        |
| `BAD_REQUEST`            | Malformed request (400)                              | no        |
| `UNAUTHORIZED`           | Bad or expired credentials (401)                     | no        |
| `FORBIDDEN`              | Authenticated but not permitted (403)                | no        |
| `METHOD_NOT_ALLOWED`     | Unsupported operation (405)                          | no        |
| `CONFLICT`               | Parent missing or target conflict (409)              | no        |
| `PRECONDITION_FAILED`    | Precondition failed (412)                            | no        |
| `FILE_ALREADY_EXISTS`    | Upload target exists with `overwrite: false` (412)   | no        |
| `PAYLOAD_TOO_LARGE`      | Upload exceeds server limits (413)                   | no        |
| `VALIDATION_ERROR`       | Server rejected the payload (422)                    | no        |
| `LOCKED`                 | Resource is locked (423)                             | no        |
| `RATE_LIMITED`           | Too many requests (429)                              | **yes**   |
| `TIMEOUT`                | Request timed out (408 or transport)                 | **yes**   |
| `SERVER_ERROR`           | Any 5xx                                              | **yes**   |
| `HTTP_ERROR`             | Unmapped 4xx                                         | no        |
| `NETWORK_ERROR`          | Connection failed                                    | **yes**   |
| `CANCELED`               | Request was canceled                                 | no        |
| `RESOURCE_TYPE_MISMATCH` | Wrong resource kind for a read, stat, or upload folder path | no        |
| `PARTIAL_FAILURE`        | A `207` reported a failed child operation            | no        |
| `INVALID_RESPONSE`       | Unparseable or ambiguous server body                 | no        |

Two codes deserve special care:

- **`PARTIAL_FAILURE`** — a multi-status response where some child operations
  failed. Part of the work may have completed, so inspect `error.details` and
  reconcile state before retrying.
- **`NETWORK_ERROR` / `TIMEOUT`** on a mutation — the operation may still have
  succeeded server-side. Verify with `exists()` before blindly retrying.

## Warnings

`warnings` is always an array and may be populated on **successful** results. It
never indicates failure — it explains incomplete metadata.

| Code                     | Meaning                                                         |
| ------------------------ | --------------------------------------------------------------- |
| `PROPERTY_UNAVAILABLE`   | The server could not return a property (`property` names it)    |
| `MISSING_RESOURCE_TYPE`  | No `resourcetype`, so `resource.type` is `"unknown"`            |
| `INVALID_PROPERTY_VALUE` | A value was unusable, e.g. a size beyond safe integer precision |

```ts
const result = await spaces.folder.exists("Reports");
if (result.success && result.warnings.length) {
  console.warn("incomplete metadata:", result.warnings);
}
```

## Recipes

**Create a folder only when it is absent**

```ts
const found = await spaces.folder.exists("Reports");
if (found.success && !found.data.exists) {
  await spaces.folder.create("Reports");
} else if (!found.success) {
  throw new Error(found.error.message);
}
```

**Read a file safely, without exceptions**

```ts
async function readOrNull(path: string): Promise<Buffer | null> {
  try {
    return await spaces.file.read(path);
  } catch (error) {
    if (error instanceof OpenCloudError && error.code === "NOT_FOUND")
      return null;
    throw error;
  }
}
```

**Retry only what is worth retrying**

```ts
async function withRetry<T>(operation: () => Promise<OpenCloudResult<T>>) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await operation();
    if (result.success || !result.error.retryable) return result;
    await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 250));
  }
  return operation();
}
```

**Log failures without leaking secrets**

Results are already free of credentials and Axios internals, so they are safe to
serialize:

```ts
if (!result.success) {
  console.error(
    JSON.stringify({ requestId: result.requestId, ...result.error }),
  );
}
```

## TypeScript

```ts
import type {
  OpenCloudResult,
  OpenCloudSuccess,
  OpenCloudFailure,
  OpenCloudErrorDetails,
  OpenCloudWarning,
  ExistsData,
  FolderListData,
  FolderListItem,
  SpaceStats,
  FileTypeStats,
  FileDownload,
  FileMetadata,
  ResourceMetadata,
  ResourceChange,
  JsonData,
  JsonValue,
} from "open-cloud-spaces";
```

`OpenCloudResult<T>` is a discriminated union of `OpenCloudSuccess<T>` and
`OpenCloudFailure`, so a `success` check is all the narrowing you need. Both ESM
and CommonJS consumers get matching declaration files.

## Security notes

- Credentials are sent via HTTP Basic auth and never appear in results or errors.
- XML bodies declaring a DTD or custom entities are rejected as `INVALID_RESPONSE`
  rather than parsed, so hostile bodies cannot trigger entity-expansion attacks.
- TLS certificates are verified by default. Setting `rejectUnauthorized: false`
  in the constructor disables verification for local self-signed servers; keep
  verification enabled in production.

## Development

```sh
npm ci
npm run check
```

| Script                     | Purpose                                           |
| -------------------------- | ------------------------------------------------- |
| `npm run build`            | Build ESM and CommonJS bundles with `tsup`        |
| `npm run typecheck`        | Type-check without emitting                       |
| `npm test`                 | Build, then run API-contract and conversion tests |
| `npm run check`            | `typecheck` + `test`                              |
| `npm run test:integration` | Live suite against a local OpenCloud server       |

See [RESPONSE_FORMAT.md](./RESPONSE_FORMAT.md) for response formats, edge cases,
limits, and migration notes.

## License

[ISC](./LICENSE).
