'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';
import { useSession } from '@/lib/auth/auth-context';
import { safeNext } from '@/lib/auth/safe-next';

function LoginScreen() {
  const session = useSession();
  const router = useRouter();
  const params = useSearchParams();
  return (
    <LoginForm
      expired={params.get('expired') === '1'}
      onSubmit={(input) => session.login(input)}
      onSuccess={() => router.replace(safeNext(params.get('next')))}
    />
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Suspense>
        <LoginScreen />
      </Suspense>
    </main>
  );
}
