import type { ProjectMetricsDto } from '@/api/generated/model';
import { formatUsd } from '@/components/dashboard/format';

export interface PilotTile {
  label: string;
  value: string;
  note: string;
  tone: 'default' | 'danger';
}

const hours = (h: number) => `${String(h).replace('.', ',')} giờ`;
const join = (parts: Array<string | false>) => parts.filter(Boolean).join(' · ');

/** QA-02: ba ô KPI pilot (design §15.1) từ GET /projects/:id/metrics. Trượt mục tiêu tô đỏ. */
export function pilotTiles(m: ProjectMetricsDto): PilotTile[] {
  const fp = m.firstPass;
  const w = m.reviewWait;
  const c = m.cost;
  return [
    {
      label: 'First-pass',
      value: fp.rate === null ? '–' : `${Math.round(fp.rate * 100)}%`,
      note: join([
        fp.decided === 0 ? 'chưa có quyết định' : `${fp.firstTime}/${fp.decided} task duyệt ngay`,
        'mục tiêu ≥ 60%',
      ]),
      tone: fp.meetsTarget === false ? 'danger' : 'default',
    },
    {
      label: 'Chờ duyệt (trung vị)',
      value: w.medianHours === null ? '–' : hours(w.medianHours),
      note:
        w.maxHours === null
          ? join(['chưa có', w.pending > 0 && `${w.pending} đang chờ`, 'mục tiêu < 12 giờ'])
          : join([
              `lâu nhất ${hours(w.maxHours)}`,
              w.overTarget > 0 && `${w.overTarget} lần quá 12 giờ`,
              w.pending > 0 && `${w.pending} đang chờ`,
            ]),
      tone: w.meetsTarget === false ? 'danger' : 'default',
    },
    {
      label: 'Chi phí',
      value: formatUsd(c.totalUsd),
      note:
        c.runs === 0
          ? 'chưa có run'
          : join([
              `${c.runs} run`,
              c.failedRuns > 0 && `${c.failedRuns} lỗi`,
              ...c.byPhase.map((p) => `${p.phase} ${formatUsd(p.usd)}`),
            ]),
      tone: 'default',
    },
  ];
}
