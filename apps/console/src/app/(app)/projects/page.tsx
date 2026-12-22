import { Suspense } from 'react';
import { ProjectsScreen } from '@/components/projects/projects-screen';
import { Skeleton } from '@/components/ui/empty-state';

export const metadata = { title: 'Dự án' };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton rows={4} />}>
      <ProjectsScreen />
    </Suspense>
  );
}
