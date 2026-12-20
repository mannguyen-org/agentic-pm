import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { NAV } from './nav';

/** Màn có trong sitemap nhưng code ở việc sau: giữ điều hướng đầy đủ ngay từ UI-01. */
export function ComingSoon({ href }: { href: string }) {
  const item = NAV.find((n) => n.href === href);
  const label = item?.label ?? 'Màn này';
  return (
    <>
      <PageHeader title={label} />
      <EmptyState
        title={`${label} chưa có trong bản này`}
        action={<Button href="/">Về Dashboard</Button>}
      >
        Mock đã duyệt; màn này được code ở {item?.task ?? 'việc UI tiếp theo'}.
      </EmptyState>
    </>
  );
}
