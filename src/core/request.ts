import {
  isAxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from "axios";
import type { JsonData } from "../types/json.types.js";
import type { OpenCloudResult } from "../types/result.types.js";
import {
  success,
  httpFailure,
  conversionFailure,
  axiosFailure,
} from "./result.js";
/** Run JSON endpoints without leaking Axios request/configuration objects. */
export async function executeRequest<T>(
  client: AxiosInstance,
  config: AxiosRequestConfig,
  project: (response: AxiosResponse<JsonData>) => OpenCloudResult<T>,
  missing?: T,
): Promise<OpenCloudResult<T>> {
  try {
    const response = await client.request<JsonData>(config);
    if (missing !== undefined && response.status === 404)
      return success(response, missing);
    if (response.status < 200 || response.status >= 300)
      return httpFailure(response);
    return conversionFailure(response) ?? project(response);
  } catch (error) {
    if (!isAxiosError<JsonData>(error)) throw error;
    if (missing !== undefined && error.response?.status === 404)
      return success(error.response, missing);
    return axiosFailure(error);
  }
}
