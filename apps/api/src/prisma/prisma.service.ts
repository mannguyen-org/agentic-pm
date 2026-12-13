import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../db/prisma.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/config.js';

/**
 * Giữ PrismaClient theo vòng đời Nest. Không có DATABASE_URL (preview) thì `client` là null:
 * API vẫn chạy, các route cần DB tự trả 503.
 * Kết nối lười (adapter pg mở pool khi có truy vấn đầu tiên) để /health không phụ thuộc DB.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly client: PrismaClient | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = config.databaseUrl ? createPrismaClient(config.databaseUrl) : null;
  }

  get isConfigured(): boolean {
    return this.client !== null;
  }

  /** Kiểm tra DB trả lời (SELECT 1). */
  async ping(): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.client.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.$disconnect();
  }
}
