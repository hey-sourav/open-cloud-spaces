export interface OpenCloudConfig {
  base_url: string;
  user: string;
  token: string;
  space: string;
  rejectUnauthorized?: boolean;
  timeout?: number;
  maxContentLength?: number;
  maxBodyLength?: number;
}
