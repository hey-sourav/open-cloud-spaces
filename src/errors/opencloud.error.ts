import type { OpenCloudFailure } from "../types/result.types.js";
/** Only file.read() throws this for HTTP/transport failures; other APIs return results. */
export class OpenCloudError extends Error {
  readonly result: OpenCloudFailure;
  constructor(result: OpenCloudFailure) {
    super(result.error.message);
    this.name = "OpenCloudError";
    this.result = result;
  }
  get code() {
    return this.result.error.code;
  }
  get status() {
    return this.result.status;
  }
  toJSON() {
    return this.result;
  }
}
