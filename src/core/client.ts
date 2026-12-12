import axios from "axios";
import https from "node:https";
import type { OpenCloudConfig } from "../types/config.types.js";
import {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_CONTENT_LENGTH,
  DEFAULT_MAX_BODY_LENGTH,
} from "../constants/limits.constants.js";
import { registerResponseInterceptors } from "./response.js";
export function createClient(config: OpenCloudConfig) {
  const client = axios.create({
    baseURL: config.base_url,
    // Decode metadata centrally, preserving JSON null/numbers and XML charsets.
    responseType: "arraybuffer",
    auth: {
      username: config.user,
      password: config.token,
    },
    timeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
    maxRedirects: 0,
    maxContentLength: config.maxContentLength ?? DEFAULT_MAX_CONTENT_LENGTH,
    maxBodyLength: config.maxBodyLength ?? DEFAULT_MAX_BODY_LENGTH,
    httpsAgent: new https.Agent({
      rejectUnauthorized: config.rejectUnauthorized ?? true,
    }),
  });
  registerResponseInterceptors(client);
  return client;
}
