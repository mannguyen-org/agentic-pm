import {
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';
import { OBJECT_STORAGE, type ObjectStorage } from './object-storage.js';
import { S3Storage } from './s3-storage.js';

/** Lúc khởi động: đặt CORS bucket theo CORS_ORIGINS. Lỗi chỉ ghi log, không chặn API chạy. */
@Injectable()
class BucketCorsInitializer implements OnApplicationBootstrap {
  private readonly log = new Logger('Storage');
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage | null,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!(this.storage instanceof S3Storage)) return;
    try {
      await this.storage.ensureCors(this.config.corsOrigins);
      this.log.log(`CORS bucket: ${this.config.corsOrigins.length} origin`);
    } catch (e) {
      this.log.warn(
        `Không đặt được CORS cho bucket: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}

@Global()
@Module({})
export class StorageModule {
  /** override: test truyền kho giả; không có thì dùng S3 nếu đã cấu hình, ngược lại null. */
  static forRoot(config: AppConfig, override?: ObjectStorage): DynamicModule {
    const value: ObjectStorage | null = override ?? (config.s3 ? new S3Storage(config.s3) : null);
    return {
      module: StorageModule,
      providers: [{ provide: OBJECT_STORAGE, useValue: value }, BucketCorsInitializer],
      exports: [OBJECT_STORAGE],
    };
  }
}
