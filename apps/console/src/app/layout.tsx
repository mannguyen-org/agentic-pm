import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from '@/lib/auth/auth-context';
import { apiBaseUrl } from '@/lib/config';
import './globals.css';

// Đọc API_PUBLIC_URL lúc chạy: một image dùng cho cả preview và production.
// Preview: {pr} trong API_PUBLIC_URL lấy từ Host của request (lib/config.ts).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { default: 'Agentic PM Studio', template: '%s · Agentic PM' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const host = (await headers()).get('host');
  return (
    <html lang="vi">
      <body>
        <Providers apiUrl={apiBaseUrl(process.env, host)}>{children}</Providers>
      </body>
    </html>
  );
}
