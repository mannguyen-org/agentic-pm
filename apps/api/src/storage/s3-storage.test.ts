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
