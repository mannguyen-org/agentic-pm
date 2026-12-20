'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { setApiSession } from '@/api/fetcher';
import { AuthSession } from './session';

const SessionContext = createContext<AuthSession | null>(null);

/** Gắn phiên đăng nhập + TanStack Query cho toàn Console. */
export function Providers({ apiUrl, children }: { apiUrl: string; children: ReactNode }) {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const [session] = useState(() => {
    const s = new AuthSession({
      baseUrl: apiUrl,
      fetch: (url, init) => fetch(url, init),
      onExpired: () => {
        const here = window.location.pathname + window.location.search;
        routerRef.current.replace(`/login?expired=1&next=${encodeURIComponent(here)}`);
      },
    });
    setApiSession(s);
    return s;
  });
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
      }),
  );
  useEffect(() => {
    setApiSession(session);
    return () => setApiSession(null);
  }, [session]);

  return (
    <SessionContext.Provider value={session}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </SessionContext.Provider>
  );
}

export function useSession(): AuthSession {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession phải nằm trong <Providers>');
  return s;
}

/** true khi đang có access token còn hạn; cập nhật khi đăng nhập/đăng xuất. */
export function useSignedIn(): boolean {
  const s = useSession();
  return useSyncExternalStore(
    (fn) => s.subscribe(fn),
    () => s.accessToken !== null,
    () => false,
  );
}
