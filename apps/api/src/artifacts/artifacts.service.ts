import { Injectable } from '@nestjs/common';
import { ProjectsService } from '../projects/projects.service.js';
import type { ArtifactSummaryDto } from './dto.js';

@Injectable()
export class ArtifactsService {
  constructor(private readonly projects: ProjectsService) {}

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
