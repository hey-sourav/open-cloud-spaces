import { createClient } from "./core/client.js";
import { FileService } from "./services/file.service.js";
import { FolderService } from "./services/folder.service.js";
import { ResourceService } from "./services/resource.service.js";
import { StatsService } from "./services/stats.service.js";
import type { OpenCloudConfig } from "./types/config.types.js";

export class OpenCloudSpaces {
  private readonly client;
  public folder: FolderService;
  public file: FileService;
  private readonly statsService: StatsService;
  public readonly rejectUnauthorized: boolean;

  constructor(config: OpenCloudConfig) {
    this.rejectUnauthorized = config.rejectUnauthorized ?? true;
    this.client = createClient(config);
    const resource = new ResourceService(this.client, config.space);
    this.folder = new FolderService(this.client, config.space, resource);
    this.file = new FileService(
      this.client,
      config.space,
      resource,
      this.folder,
    );
    this.statsService = new StatsService(
      this.client,
      config.space,
      this.folder,
    );
  }

  stats() {
    return this.statsService.get();
  }
}
