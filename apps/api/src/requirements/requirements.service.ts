import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Principal } from '../auth/policy.js';
import { writeAudit } from '../common/audit.js';
import type { RequirementFile } from '../generated/prisma/client.js';
import { ProjectsService } from '../projects/projects.service.js';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.js';
import { checkUpload, displayFilename, requirementObjectKey } from './upload-policy.js';

export const UPLOAD_URL_TTL_S = 15 * 60;
export const DOWNLOAD_URL_TTL_S = 5 * 60;

const view = (f: RequirementFile) => ({
  id: f.id,
  projectId: f.projectId,
  filename: f.filename,
  contentType: f.contentType,
  size: f.size,
  sha256: f.sha256,
  status: f.status,
  createdAt: f.createdAt,
  uploadedAt: f.uploadedAt,
});

@Injectable()
export class RequirementsService {
  constructor(
    private readonly projects: ProjectsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage | null,
  ) {}

  private store(): ObjectStorage {
    if (!this.storage) throw new ServiceUnavailableException('Chưa cấu hình kho file (S3)');
    return this.storage;
  }

  private db() {
    return this.projects.db();
  }

  /** Bước 1: tạo bản ghi pending + presigned PUT URL. */
  async createUpload(
    projectId: string,
    input: { filename: string; contentType: string; size: number },
    actor: Principal,
  ) {
    const store = this.store();
    await this.projects.assertExists(projectId);
    const check = checkUpload(input);
    if (!check.ok) throw new BadRequestException([check.reason]);
    const id = randomUUID();
    const objectKey = requirementObjectKey(projectId, id, check.safeName);
    const file = await this.db().$transaction(async (tx) => {
      const f = await tx.requirementFile.create({
        data: {
          id,
          projectId,
          filename: displayFilename(input.filename),
          contentType: check.contentType,
          size: input.size,
          objectKey,
        },
      });
      await writeAudit(tx, actor, 'requirement.request_upload', 'requirement_file', f.id, {
        projectId,
        filename: f.filename,
        size: f.size,
      });
      return f;
    });
    const url = await store.presignPut(objectKey, check.contentType, UPLOAD_URL_TTL_S);
    return {
      file: view(file),
      upload: {
        url,
        method: 'PUT' as const,
        headers: { 'Content-Type': check.contentType },
        expiresAt: new Date(Date.now() + UPLOAD_URL_TTL_S * 1000),
      },
    };
  }

  private async find(projectId: string, id: string) {
    const f = await this.db().requirementFile.findFirst({ where: { id, projectId } });
    if (!f) throw new NotFoundException('Không tìm thấy file trong dự án này');
    return f;
  }

  /** Bước 2: kiểm file thật trên kho (có, đúng size/type), băm sha256, đánh dấu uploaded. */
  async complete(projectId: string, id: string, actor: Principal) {
    const store = this.store();
    const f = await this.find(projectId, id);
    if (f.status === 'uploaded') return view(f);
    const stat = await store.stat(f.objectKey);
    if (!stat) throw new ConflictException('Chưa thấy file trên kho, hãy upload trước');
    const type = stat.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (stat.size !== f.size || type !== f.contentType) {
      await store.remove(f.objectKey);
      throw new UnprocessableEntityException(
        'File đã upload khác thông tin khai báo (dung lượng hoặc loại file); đã xoá, hãy upload lại',
      );
    }
    const updated = await this.db().$transaction(async (tx) => {
      const u = await tx.requirementFile.update({
        where: { id },
        data: { status: 'uploaded', sha256: stat.sha256, uploadedAt: new Date() },
      });
      await writeAudit(tx, actor, 'requirement.upload', 'requirement_file', id, {
        projectId,
        filename: u.filename,
        size: u.size,
        sha256: stat.sha256,
      });
      return u;
    });
    return view(updated);
  }

  async list(projectId: string) {
    await this.projects.assertExists(projectId);
    const rows = await this.db().requirementFile.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(view);
  }

  async download(projectId: string, id: string) {
    const store = this.store();
    const f = await this.find(projectId, id);
    if (f.status !== 'uploaded') throw new ConflictException('File chưa upload xong');
    return {
      url: await store.presignGet(f.objectKey, f.filename, DOWNLOAD_URL_TTL_S),
      expiresAt: new Date(Date.now() + DOWNLOAD_URL_TTL_S * 1000),
    };
  }
}
