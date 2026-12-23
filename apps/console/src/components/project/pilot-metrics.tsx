'use client';

import { useMetricsControllerGet } from '@/api/generated/projects/projects';
import { KpiTile } from '@/components/ui/kpi-tile';
import { pilotTiles } from '@/lib/metrics/pilot';

/**
 * QA-02: KPI pilot của dự án (first-pass, thời gian chờ duyệt, chi phí) theo design §15.1.
 * API cũ chưa có endpoint hoặc lỗi → ẩn, không làm hỏng tab Tổng quan.
 */
export function PilotMetrics({ projectId }: { projectId: string }) {
  const metrics = useMetricsControllerGet(projectId, {
    query: { refetchInterval: 60_000, retry: false },
  });
  if (!metrics.data) return null;
  return (
    <section aria-labelledby="ov-pilot" className="flex flex-col gap-2">
      <h2 id="ov-pilot" className="m-0 text-lg font-bold">
        Chỉ số pilot
      </h2>
      <div className="grid grid-cols-1 gap-3 desk:grid-cols-3">
        {pilotTiles(metrics.data).map((t) => (
          <KpiTile key={t.label} label={t.label} value={t.value} note={t.note} tone={t.tone} />
        ))}
      </div>
    </section>
  );
}
