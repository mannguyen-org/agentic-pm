import { Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { artifactObjectKey } from '@agentic-pm/shared';
import { ProjectsService } from '../projects/projects.service.js';
import { OBJECT_STORAGE, type ObjectStorage } from '../storage/object-storage.js';
import {
  ARTIFACT_CONTENT_MAX_BYTES,
  type ArtifactContentDto,
  type ArtifactSummaryDto,
} from './dto.js';

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Văn bản UTF-8 không có byte 0; ngược lại coi là nhị phân. */
function asText(body: Buffer): string | null {
  if (body.includes(0)) return null;
  try {
    return utf8.decode(body);
  } catch {
    return null;
  }
}

@Injectable()
export class ArtifactsService {
  constructor(
    private readonly projects: ProjectsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage | null,
  ) {}

  /** UI-05: nội dung văn bản của một artifact cho viewer ở màn hình duyệt. */
  async content(id: string): Promise<ArtifactContentDto> {
    if (!this.storage) throw new ServiceUnavailableException('Chưa cấu hình kho file (S3_*)');
    const a = await this.projects.db().artifact.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Không tìm thấy artifact');
    const base = { id: a.id, path: a.pathOrUri, type: a.type, version: a.version };
    const obj = a.runId
      ? await this.storage.read(
          artifactObjectKey(a.projectId, a.runId, a.pathOrUri),
          ARTIFACT_CONTENT_MAX_BYTES,
        )
      : null;
    if (!obj) return { ...base, size: null, content: null, unavailable: 'missing' };
    if (!obj.body) return { ...base, size: obj.size, content: null, unavailable: 'too_large' };
    const text = asText(obj.body);
    return text === null
      ? { ...base, size: obj.size, content: null, unavailable: 'binary' }
      : { ...base, size: obj.size, content: text, unavailable: null };
  }

  /** Bản mới nhất của mỗi đường dẫn, sắp theo đường dẫn (cây thư mục ở Console). */
  async list(projectId: string): Promise<ArtifactSummaryDto[]> {
    await this.projects.assertExists(projectId);
    const rows = await this.projects.db().artifact.findMany({
      where: { projectId },
      orderBy: [{ pathOrUri: 'asc' }, { version: 'desc' }],
      include: {
        run: {
          select: {
            task: { select: { id: true, title: true, phase: { select: { code: true } } } },
          },
        },
      },
    });
    const out: ArtifactSummaryDto[] = [];
    for (const a of rows) {
      const last = out.at(-1);
      if (last && last.path === a.pathOrUri) {
        last.versions += 1;
        continue;
      }
      const task = a.run?.task ?? null;
      out.push({
        id: a.id,
        path: a.pathOrUri,
        type: a.type,
        version: a.version,
        versions: 1,
        approved: a.approved,
        createdAt: a.createdAt,
        phase: task?.phase.code ?? null,
        taskId: task?.id ?? null,
        taskTitle: task?.title ?? null,
      });
    }
    return out;
  }
}
