import type { Buffer } from "node:buffer";
import type { JsonData } from "./json.types.js";
import type { OpenCloudErrorCode } from "../constants/error.constants.js";
export interface OpenCloudWarning {
  code: string;
  message: string;
  status: number | null;
  property: string | null;
}

export interface OpenCloudErrorDetails {
  code: OpenCloudErrorCode;
  message: string;
  retryable: boolean;
  details: JsonData | null;
}

interface ResultMetadata {
  /** HTTP status; null when no HTTP response was received. */
  status: number | null;
  requestId: string | null;
  warnings: OpenCloudWarning[];
}

export interface OpenCloudSuccess<T> extends ResultMetadata {
  success: true;
  status: number;
  data: T;
  error: null;
}

export interface OpenCloudFailure extends ResultMetadata {
  success: false;
  data: null;
  error: OpenCloudErrorDetails;
}

/** Discriminated union: check success before accessing data or error. */
export type OpenCloudResult<T> = OpenCloudSuccess<T> | OpenCloudFailure;

export interface ResourceMetadata {
  name: string;
  /** Encoded path relative to the space root, without a leading slash. */
  path: string;
  type: "folder" | "file" | "unknown";
  id: string | null;
  size: number | null;
  etag: string | null;
  lastModified: string | null;
  contentType: string | null;
}

export interface ExistsData {
  exists: boolean;
  resource: ResourceMetadata | null;
}

export interface FolderListItem {
  id: string | null;
  name: string;
  type: "folder" | "file";
  /** Decoded path from the space root; folders end with a slash. */
  path: string;
  size: number | null;
  mimeType: string | null;
  etag: string | null;
  lastModified: string | null;
  permissions: string | null;
}

export interface FolderListData {
  /** Decoded directory path, with leading and trailing slashes. */
  path: string;
  items: FolderListItem[];
}

export interface FileTypeStats {
  count: number;
  /** Null if any file in this category has an unavailable size, or the sum is unsafe. */
  sizeBytes: number | null;
}

export interface SpaceStats {
  spaceId: string;
  spaceName: string | null;
  spaceType: string | null;
  lastModified: string | null;
  storage: {
    totalBytes: number | null;
    usedBytes: number | null;
    remainingBytes: number | null;
    usagePercentage: number | null;
    status: string | null;
  };
  statistics: { totalFiles: number; totalFolders: number };
  fileTypes: Record<
    "images" | "videos" | "documents" | "audio" | "archives" | "others",
    FileTypeStats
  >;
  lastSyncedAt: string;
}

/** Metadata derived from a download response, without a second request. */
export interface FileMetadata {
  name: string;
  /** Encoded path relative to the space root, without a leading slash. */
  path: string;
  /** Lowercase extension including the dot, such as ".txt"; null when absent. */
  extension: string | null;
  /** Media type without parameters, such as "text/plain". */
  mimeType: string | null;
  /** Charset from the content type, such as "utf-8". */
  charset: string | null;
  id: string | null;
  /** Byte length of the downloaded content. */
  size: number;
  etag: string | null;
  lastModified: string | null;
}

export interface FileDownload {
  bytes: Buffer;
  resource: FileMetadata;
}

export interface ResourceChange {
  name: string;
  /** Encoded path relative to the space root, without a leading slash. */
  path: string;
  type: "folder" | "file";
  previousPath: string | null;
  /** Converted server body; usually {} for successful mutations. */
  body: JsonData;
}
