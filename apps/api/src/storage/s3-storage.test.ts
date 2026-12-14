import { describe, expect, it } from 'vitest';
import { S3Storage } from './s3-storage.js';

const cfg = {
  endpoint: 'http://garage-x:3900',
  publicEndpoint: 'https://s3-pm.example.com',
  region: 'garage',
  bucket: 'artifacts',
  accessKeyId: 'GKtest',
  secretAccessKey: 'secret-s3-value',
  forcePathStyle: true,
};

describe('S3Storage: presigned URL ký theo endpoint public, path-style (ADR-002)', () => {
  const s = new S3Storage(cfg);

  it('presignPut: PUT tới https://s3-pm…/artifacts/<key>, hết hạn đúng số giây, không lộ secret', async () => {
    const url = new URL(
      await s.presignPut('projects/p/requirements/f/a.pdf', 'application/pdf', 900),
    );
    expect(url.origin).toBe('https://s3-pm.example.com');
    expect(url.pathname).toBe('/artifacts/projects/p/requirements/f/a.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-Credential')).toMatch(
      /^GKtest\/\d{8}\/garage\/s3\/aws4_request$/,
    );
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
    expect(url.toString()).not.toContain('secret-s3-value');
  });

  it('presignGet: có Content-Disposition attachment với tên gốc (mã hoá RFC 5987)', async () => {
    const url = new URL(await s.presignGet('k/a.pdf', 'Yêu cầu.pdf', 300));
    expect(url.pathname).toBe('/artifacts/k/a.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    const cd = url.searchParams.get('response-content-disposition') ?? '';
    expect(cd).toContain('attachment');
    expect(cd).toContain("filename*=UTF-8''Y%C3%AAu%20c%E1%BA%A7u.pdf");
  });
});

/**
 * Tích hợp với Garage thật: chỉ chạy khi có S3_TEST_ENDPOINT/S3_TEST_ACCESS_KEY/S3_TEST_SECRET_KEY
 * (bucket `artifacts`). Xem docs/runbook/API-03-projects.md.
 */
const it3 = process.env['S3_TEST_ENDPOINT'] ? it : it.skip;
describe('S3Storage trên Garage thật (tuỳ chọn)', () => {
  it3(
    'PUT qua presigned URL → stat (size, type, sha256) → GET → remove; sai Content-Type → 403',
    async () => {
      const { createHash } = await import('node:crypto');
      const endpoint = process.env['S3_TEST_ENDPOINT'] ?? '';
      const s = new S3Storage({
        ...cfg,
        endpoint,
        publicEndpoint: endpoint,
        accessKeyId: process.env['S3_TEST_ACCESS_KEY'] ?? '',
        secretAccessKey: process.env['S3_TEST_SECRET_KEY'] ?? '',
      });
      const key = `test/${Date.now()}/a.pdf`;
      const body = Buffer.from('%PDF-1.7 test');
      const put = await s.presignPut(key, 'application/pdf', 60);
      const bad = await fetch(put, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body,
      });
      expect(bad.status).toBe(403);
      const ok = await fetch(put, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body,
      });
      expect(ok.status).toBe(200);
      expect(await s.stat(key)).toEqual({
        size: body.length,
        contentType: 'application/pdf',
        sha256: createHash('sha256').update(body).digest('hex'),
      });
      const got = await fetch(await s.presignGet(key, 'Yêu cầu.pdf', 60));
      expect(Buffer.from(await got.arrayBuffer())).toEqual(body);
      await s.remove(key);
      expect(await s.stat(key)).toBeNull();
      await s.ensureCors(['https://pm.example.com']);
    },
  );
});
