import { Suspense } from 'react';
import { RunsScreen } from '@/components/runs/runs-screen';
import { Skeleton } from '@/components/ui/empty-state';

export const metadata = { title: 'Agent Runs' };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton rows={5} />}>
      <RunsScreen />
    </Suspense>
  );
}
