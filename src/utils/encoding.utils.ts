import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";
export function decodeResponseBytes(
  bytes: Uint8Array,
  contentType: string,
): string {
  const charset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(contentType)?.[1];
  const declaration = /^\s*<\?xml\b[^?]*encoding\s*=\s*["']([^"']+)["']/i.exec(
    Buffer.from(bytes.subarray(0, 256)).toString("ascii"),
  )?.[1];
  let encoding = charset ?? declaration ?? "utf-8";
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    encoding = "utf-8";
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  else if (bytes[0] === 0 && bytes[1] === 0x3c) encoding = "utf-16be";
  else if (bytes[0] === 0x3c && bytes[1] === 0) encoding = "utf-16le";
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
