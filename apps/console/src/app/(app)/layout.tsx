'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuthControllerMe } from '@/api/generated/auth/auth';
import { PhoneTabBar, Sidebar, TabletRail } from '@/components/shell/app-nav';
import { Skeleton } from '@/components/ui/empty-state';
import { useSession, useSignedIn } from '@/lib/auth/auth-context';

/** Khung mọi màn sau đăng nhập: kiểm phiên (refresh bằng cookie) rồi mới vẽ nội dung. */
export default function AppLayout({ children }: { children: ReactNode }) {
  const session = useSession();
  const signedIn = useSignedIn();
  const router = useRouter();
  const pathname = usePathname();
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    void session.ensure().then((ok) => {
      if (!alive) return;
      if (ok) setChecked(true);
      else router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    });
    return () => {
      alive = false;
    };
    // Chỉ kiểm một lần khi vào khung; hết phiên giữa chừng do AuthSession.onExpired xử lý.
  }, [session, router, pathname]);

  const me = useAuthControllerMe({ query: { enabled: checked && signedIn } });
  const name = me.data?.name ?? 'PM';

  async function logout(): Promise<void> {
    await session.logout();
    router.replace('/login');
  }

  if (!checked) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <Skeleton rows={3} />
      </main>
    );
  }

  return (
    <div className="flex items-start gap-4 p-4 pb-32 md:pb-4">
      <Sidebar name={name} role="PM · 2FA bật" onLogout={() => void logout()} />
      <TabletRail name={name} role="PM" onLogout={() => void logout()} />
      <main className="flex min-w-0 flex-1 flex-col gap-4">{children}</main>
      <PhoneTabBar />
    </div>
  );
}
