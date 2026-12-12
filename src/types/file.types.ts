import type { Buffer } from "node:buffer";
export interface UploadOptions {
  /** Destination folder relative to the space root; "" means root. */
  destination: string;
  fileName: string;
  buffer: Buffer;
  /** Replace an existing file. Defaults to true. */
  overwrite?: boolean;
  /** Check the destination and create missing folders, including parents, before uploading. Defaults to false. */
  ensureDestination?: boolean;
}
