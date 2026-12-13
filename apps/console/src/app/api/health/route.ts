/** Healthcheck của Console cho Coolify (GH-01, design mục 3). */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json(
    { status: 'ok', app: 'console' },
    { headers: { 'cache-control': 'no-store' } },
  );
}
