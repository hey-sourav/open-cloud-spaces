import { isAxiosError, type AxiosInstance } from "axios";
import { responseContentType } from "../utils/headers.utils.js";
import { normalizeResponseData } from "../parsers/response.parser.js";
export {
  normalizeResponseData,
  responseHasConversionFailure,
} from "../parsers/response.parser.js";
export function registerResponseInterceptors(client: AxiosInstance): void {
  client.interceptors.response.use(
    (response) => {
      // Binary file downloads keep their original bytes, even for XML/JSON files.
      const binaryDownload =
        response.config.method?.toUpperCase() === "GET" &&
        response.config.responseType === "arraybuffer";
      if (!binaryDownload) {
        response.data = normalizeResponseData(
          response.data,
          responseContentType(response.headers),
        );
      }
      return response;
    },
    (error: unknown) => {
      if (isAxiosError(error) && error.response) {
        error.response.data = normalizeResponseData(
          error.response.data,
          responseContentType(error.response.headers),
        );
      }
      return Promise.reject(error);
    },
  );
}
