# Open Cloud Spaces

A typed JavaScript and TypeScript SDK for OpenCloud Spaces. Upload and download files, manage folders, read metadata, and retrieve storage statistics through WebDAV and Graph APIs.

- Consistent success and failure results for HTTP and network errors.
- Original file bytes preserved, including XML, JSON, and binary content.
- Automatic XML parsing and URL encoding for spaces, Unicode, `#`, and `%`.
- ESM and CommonJS builds with TypeScript declarations.

**Requires Node.js 22 or later.**

[Quick start](#quick-start) · [Configuration](#configuration) · [API](#api) · [Paths](#paths) · [Error handling](#error-handling) · [Source](https://github.com/hey-sourav/open-cloud-spaces) · [Issues](https://github.com/hey-sourav/open-cloud-spaces/issues)

## Install

```sh
npm install open-cloud-spaces
```

ES modules:

```js
import { OpenCloudSpaces } from "open-cloud-spaces";
```

CommonJS:

```js
const { OpenCloudSpaces } = require("open-cloud-spaces");
```

## Quick start

Set `OPENCLOUD_BASE_URL`, `OPENCLOUD_USER`, `OPENCLOUD_TOKEN`, and `OPENCLOUD_SPACE` in your environment. Use an OpenCloud app token for authentication and the ID of the space you want to access.

```ts
import { OpenCloudSpaces } from "open-cloud-spaces";

const spaces = new OpenCloudSpaces({
  base_url: process.env.OPENCLOUD_BASE_URL!,
  user: process.env.OPENCLOUD_USER!,
  token: process.env.OPENCLOUD_TOKEN!,
  space: process.env.OPENCLOUD_SPACE!,
});

// Create any missing destination folders and upload a file.
const uploaded = await spaces.file.upload({
  destination: "Documents/Reports",
  fileName: "hello.txt",
  buffer: Buffer.from("Hello, OpenCloud!"),
  ensureDestination: true,
  overwrite: false,
});

if (!uploaded.success) {
  throw new Error(`${uploaded.error.code}: ${uploaded.error.message}`);
}

// Download the original bytes and metadata in one request.
const downloaded = await spaces.file.download("Documents/Reports/hello.txt");
if (!downloaded.success) {
  throw new Error(`${downloaded.error.code}: ${downloaded.error.message}`);
}

console.log(downloaded.data.bytes.toString("utf8")); // Hello, OpenCloud!
console.log(downloaded.data.resource.size); // Byte length
```

`overwrite: false` rejects an existing target. See [upload options](#upload-options) for concurrency behavior. Keep credentials in environment variables or a secret manager.

## Configuration

The constructor accepts an exported `OpenCloudConfig` object.

| Option               | Type      | Default   | Description                                                          |
| -------------------- | --------- | --------- | -------------------------------------------------------------------- |
| `base_url`           | `string`  | Required  | OpenCloud server URL, such as `https://cloud.example.com`.           |
| `user`               | `string`  | Required  | Username for HTTP Basic authentication.                              |
| `token`              | `string`  | Required  | App token, sent as the Basic authentication password.                |
| `space`              | `string`  | Required  | Target space ID; encoded automatically, including `$`.               |
| `rejectUnauthorized` | `boolean` | `true`    | Verify TLS certificates. Disable only for local self-signed servers. |
| `timeout`            | `number`  | `30000`   | Request timeout in milliseconds.                                     |
| `maxContentLength`   | `number`  | `5242880` | Maximum response size in bytes (5 MiB).                              |
| `maxBodyLength`      | `number`  | `5242880` | Maximum upload size in bytes (5 MiB).                                |

```ts
const spaces = new OpenCloudSpaces({
  base_url: "https://cloud.example.com",
  user: "your-username",
  token: "your-app-token",
  space: "your-space-id",
  timeout: 60_000,
  maxContentLength: 20 * 1024 * 1024,
  maxBodyLength: 20 * 1024 * 1024,
});
```

Requests do not follow redirects. Uploads and downloads use `Buffer`; streaming is not supported. Structured metadata conversion has separate limits of 8 MiB, 128 nesting levels, and 100,000 XML elements/JSON values. File downloads bypass conversion limits but still use the configured response size limit.

## API

All methods return a `Promise`. Except for `file.read()`, they resolve to an `OpenCloudResult<T>`; check `success` before reading `data`.

### Folders

| Method                             | Success data     | Behavior                                                              |
| ---------------------------------- | ---------------- | --------------------------------------------------------------------- |
| `folder.list(path?)`               | `FolderListData` | List immediate children. Omit the path to list the space root.        |
| `folder.exists(path)`              | `ExistsData`     | Check for a folder and retrieve its metadata.                         |
| `folder.create(path)`              | `ResourceChange` | Create one folder; its parent must exist.                             |
| `folder.rename(path, destination)` | `ResourceChange` | Rename or move a folder using a full space-relative destination path. |
| `folder.delete(path)`              | `ResourceChange` | Delete a folder and all its contents.                                 |

```ts
const listing = await spaces.folder.list("Documents");
if (listing.success) {
  console.log(listing.data.path); // /Documents/
  for (const item of listing.data.items) {
    console.log(item.name, item.type, item.path, item.size);
  }
}

await spaces.folder.create("Documents/Archive");
await spaces.folder.rename("Documents/Reports", "Documents/Reports 2026");
```

Listing items contain `id`, `name`, `type` (`"file"` or `"folder"`), `path`, `size`, `mimeType`, `etag`, `lastModified`, and `permissions`. Unavailable metadata is `null`; an empty folder returns `items: []`. The directory itself is excluded. Listing paths can be passed directly to other SDK methods.

### Files

| Method                                    | Success data       | Behavior                                                   |
| ----------------------------------------- | ------------------ | ---------------------------------------------------------- |
| `file.upload(options)`                    | `ResourceChange`   | Upload a `Buffer`; see options below.                      |
| `file.download(path)`                     | `FileDownload`     | Return bytes and response-header metadata in a result.     |
| `file.read(path)`                         | `Buffer`           | Return bytes directly; throws `OpenCloudError` on failure. |
| `file.read(path, { withMetadata: true })` | `FileDownload`     | Return bytes and metadata directly; throws on failure.     |
| `file.exists(path)`                       | `ExistsData`       | Check for a file and retrieve its metadata.                |
| `file.stat(path)`                         | `ResourceMetadata` | Read metadata without downloading content.                 |
| `file.rename(path, newFileName)`          | `ResourceChange`   | Rename within the same parent folder.                      |
| `file.delete(path)`                       | `ResourceChange`   | Delete a file.                                             |

```ts
const metadata = await spaces.file.stat("Documents/hello.txt");
if (metadata.success) {
  console.log(
    metadata.data.name,
    metadata.data.size,
    metadata.data.contentType,
  );
}

await spaces.file.rename("Documents/hello.txt", "greeting.txt");
```

`FileDownload` contains `{ bytes: Buffer, resource: FileMetadata }`. Download metadata includes `name`, `path`, `extension`, `mimeType`, `charset`, `id`, `size`, `etag`, and `lastModified`, without an extra request. `size` is the downloaded byte length. Because it contains a `Buffer`, a download result is not JSON-only.

`ResourceMetadata`, returned by `stat()` and existence checks, includes `name`, `path`, `type`, `id`, `size`, `etag`, `lastModified`, and `contentType`. Its size can be `null`; its type can be `"unknown"` if the server omits it. Downloads use `mimeType`, `charset`, and `extension` instead of `contentType`.

### Upload options

| Option              | Type      | Default  | Description                                                 |
| ------------------- | --------- | -------- | ----------------------------------------------------------- |
| `destination`       | `string`  | Required | Decoded destination folder path; `""` means the space root. |
| `fileName`          | `string`  | Required | One nonempty filename, without path separators.             |
| `buffer`            | `Buffer`  | Required | File content.                                               |
| `overwrite`         | `boolean` | `true`   | Replace an existing file.                                   |
| `ensureDestination` | `boolean` | `false`  | Create missing destination folders, including parents.      |

With `overwrite: false`, the SDK checks for an existing resource before uploading and also sends `If-None-Match: *`. Existing resources return `FILE_ALREADY_EXISTS` with the lookup status (usually `207`); a server-side precondition failure retains HTTP `412`. On servers that ignore conditional PUT, another upload can still create the target between the check and the upload.

With `ensureDestination: true`, lookup failures, creation failures, or a non-folder in the destination path stop the upload. Folders created before a later failure remain.

### Space statistics

`stats()` returns `OpenCloudResult<SpaceStats>` containing quota and a recursive inventory of the configured space.

```ts
const result = await spaces.stats();
if (result.success) {
  console.log(result.data.storage.usedBytes);
  console.log(result.data.storage.usagePercentage);
  console.log(result.data.statistics.totalFiles);
  console.log(result.data.statistics.totalFolders);
  console.log(result.data.fileTypes.images); // { count, sizeBytes }
}
```

| Field                                               | Contents                                                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `spaceId`, `spaceName`, `spaceType`, `lastModified` | Drive identity and metadata.                                                                           |
| `storage`                                           | `totalBytes`, `usedBytes`, `remainingBytes`, `usagePercentage`, and `status`.                          |
| `statistics`                                        | `totalFiles` and `totalFolders`, excluding the space root.                                             |
| `fileTypes`                                         | `images`, `videos`, `documents`, `audio`, `archives`, and `others`, each with `count` and `sizeBytes`. |
| `lastSyncedAt`                                      | ISO timestamp when scanning completed.                                                                 |

Unknown quota values and unavailable or unsafe byte totals are `null`, with warnings. Folder sizes are excluded from file category totals. Statistics require one Graph request plus one WebDAV request per directory; large spaces take longer. A request failure returns a failure without partial totals. Results reflect the traversal period, so concurrent changes can affect counts.

## Paths

Pass **decoded paths relative to the space root**. The SDK encodes each segment for HTTP requests.

```ts
await spaces.file.download("Documents/Annual Report #1.pdf");
await spaces.folder.list("/Documents/"); // Surrounding slashes are ignored.
```

A literal `%20` in an input stays literal: `literal%20name` becomes `literal%2520name` in the request URL. Do not pre-encode inputs.

Response paths retain these formats:

| Response data                                        | Path format                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------- |
| `FolderListData`, `FolderListItem`                   | Decoded, with a leading slash; folders also have a trailing slash.  |
| `ResourceMetadata`, `FileMetadata`, `ResourceChange` | Encoded, relative to the root, without leading or trailing slashes. |

Decode metadata or mutation paths **per segment** before reusing them as inputs:

```ts
const result = await spaces.file.stat("Documents/Annual Report.pdf");
if (result.success) {
  const path = result.data.path.split("/").map(decodeURIComponent).join("/");
  await spaces.file.download(path);
}
```

- `.` and `..` segments, backslashes, and control characters throw `TypeError` before requests are sent. A filename must be one nonempty segment.
- Creating, deleting, or renaming the space root returns `ROOT_OPERATION_NOT_ALLOWED`. A rename destination cannot be the root either.
- Delete and rename first check metadata and require a known matching resource type. These lookups add a request and cannot prevent concurrent server changes.
- Renames send `Overwrite: F`; an existing destination normally returns `PRECONDITION_FAILED` with HTTP `412`.

## Error handling

HTTP and network failures resolve to results for every method except `file.read()`. Invalid arguments and unexpected programming errors still throw.

```ts
const result = await spaces.file.download("Documents/missing.txt");
if (!result.success) {
  console.error(result.error.code, result.error.message);
  console.error(result.status, result.requestId);
}
```

Every result has these fields:

| Field       | Meaning                                                                        |
| ----------- | ------------------------------------------------------------------------------ |
| `success`   | Discriminant: `true` for success, `false` for failure.                         |
| `data`      | Typed operation data on success; `null` on failure.                            |
| `error`     | `null` on success; `{ code, message, retryable, details }` on failure.         |
| `status`    | Outer HTTP status, or `null` when no HTTP response was received.               |
| `warnings`  | Array of `{ code, message, status, property }` describing incomplete metadata. |
| `requestId` | Server request ID, when available.                                             |

### Missing resources

`file.exists()` and `folder.exists()` return a successful negative check when the path is missing or contains the other known resource type:

```ts
const found = await spaces.file.exists("Documents/hello.txt");
if (!found.success) {
  console.error(found.error.message);
} else if (!found.data.exists) {
  console.log("File not found");
} else {
  console.log(found.data.resource?.size);
}
```

`stat()`, `download()`, and delete/rename operations return `NOT_FOUND` failures for missing resources. `read()` throws `OpenCloudError`. An existence check can retain HTTP `207` when absence is reported inside a WebDAV multi-status response.

### Throwing reads

Use `read()` when you prefer raw bytes and exceptions:

```ts
import { OpenCloudError } from "open-cloud-spaces";

try {
  const bytes = await spaces.file.read("Documents/hello.txt");
  console.log(bytes.toString("utf8"));
} catch (error) {
  if (!(error instanceof OpenCloudError)) throw error;
  console.error(error.code, error.status, error.result);
}
```

Both read overloads preserve original file bytes. Folder targets return `RESOURCE_TYPE_MISMATCH` through the corresponding result or exception.

### Error codes and warnings

Use the exported `ERROR_CODE` constants or `OpenCloudErrorCode` type instead of parsing error messages.

| Codes                                                  | Meaning                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| `BAD_REQUEST`, `VALIDATION_ERROR`                      | Invalid request or server validation failure.                        |
| `UNAUTHORIZED`, `FORBIDDEN`                            | Authentication or permission failure.                                |
| `NOT_FOUND`, `CONFLICT`, `METHOD_NOT_ALLOWED`          | Missing resource, conflicting state, or unsupported operation.       |
| `FILE_ALREADY_EXISTS`, `PRECONDITION_FAILED`           | Existing upload target or failed request precondition.               |
| `RESOURCE_TYPE_MISMATCH`, `ROOT_OPERATION_NOT_ALLOWED` | Wrong resource kind or a prohibited root mutation.                   |
| `PAYLOAD_TOO_LARGE`, `LOCKED`, `RATE_LIMITED`          | Server upload limit, resource lock, or rate limit.                   |
| `TIMEOUT`, `CANCELED`, `NETWORK_ERROR`                 | Transport timeout, cancellation, or connectivity failure.            |
| `SERVER_ERROR`, `HTTP_ERROR`                           | Server failure or another HTTP error.                                |
| `INVALID_RESPONSE`, `PARTIAL_FAILURE`                  | Unusable response or a WebDAV mutation with failed child operations. |

Successful results can include `PROPERTY_UNAVAILABLE`, `MISSING_RESOURCE_TYPE`, or `INVALID_PROPERTY_VALUE` warnings. Check `warnings` when complete metadata matters.

The SDK does not retry automatically. `retryable` is a hint; after a timeout, network failure, or partial mutation failure, check server state before retrying because some work may have completed. SDK results omit Axios request/configuration objects and authentication internals; server-provided bodies remain in `error.details`.

## TypeScript

Both module formats include declarations. Results narrow automatically after checking `success`.

```ts
import type {
  OpenCloudConfig,
  OpenCloudResult,
  OpenCloudErrorCode,
  UploadOptions,
  FileDownload,
  ResourceMetadata,
  FolderListData,
  SpaceStats,
} from "open-cloud-spaces";
```

See the [public exports](https://github.com/hey-sourav/open-cloud-spaces/blob/main/src/index.ts) for all available types and the [response guide](https://github.com/hey-sourav/open-cloud-spaces/blob/main/RESPONSE_FORMAT.md) for XML/JSON conversion, limits, and migration details.

## Development

```sh
npm ci
npm run check
```

`check` runs typechecking, lint, formatting checks, runtime tests, and ESM/CommonJS consumer type tests. Use `npm run build` to build both module formats, `npm run format` to format source and tests, and `npm run test:integration` for live testing.

Live tests use the four `OPENCLOUD_*` connection variables from the quick start and skip when any are missing. They create uniquely named resources and clean them up afterward. Set `OPENCLOUD_KEEP_TEST_RESOURCES=true` to retain them. For local self-signed servers, explicitly set `OPENCLOUD_REJECT_UNAUTHORIZED=false`.

[Report an issue](https://github.com/hey-sourav/open-cloud-spaces/issues) · [Browse the source](https://github.com/hey-sourav/open-cloud-spaces)

## License

[ISC](https://github.com/hey-sourav/open-cloud-spaces/blob/main/LICENSE)
