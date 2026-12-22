import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { S3Config } from '../config/config.js';
import type { ObjectRead, ObjectStat, ObjectStorage } from './object-storage.js';

const client = (cfg: S3Config, endpoint: string) =>
  new S3Client({
    endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // Garage không cần checksum mặc định của SDK mới; tắt để presigned URL gọn và tương thích.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

/** Content-Disposition có tên gốc (RFC 6266/5987) + tên ASCII dự phòng. */
export function attachmentDisposition(name: string): string {
  const ascii =
    name
      .normalize('NFD')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\]/g, '') || 'file';
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export class S3Storage implements ObjectStorage {
  private readonly internal: S3Client;
  /** Ký URL bằng host public: chữ ký gắn với Host mà trình duyệt gọi tới. */
  private readonly signer: S3Client;

  constructor(private readonly cfg: S3Config) {
    this.internal = client(cfg, cfg.endpoint);
    this.signer = client(cfg, cfg.publicEndpoint);
  }

  presignPut(key: string, contentType: string, expiresS: number): Promise<string> {
    return getSignedUrl(
      this.signer,
      new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, ContentType: contentType }),
      { expiresIn: expiresS, signableHeaders: new Set(['content-type']) },
    );
  }

  presignGet(key: string, downloadName: string, expiresS: number): Promise<string> {
    return getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: this.cfg.bucket,
        Key: key,
        ResponseContentDisposition: attachmentDisposition(downloadName),
      }),
      { expiresIn: expiresS },
    );
  }

  async stat(key: string): Promise<ObjectStat | null> {
    try {
      const res = await this.internal.send(
        new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }),
      );
      const hash = createHash('sha256');
      let size = 0;
      for await (const chunk of res.Body as Readable) {
        const buf = chunk as Buffer;
        size += buf.length;
        hash.update(buf);
      }
      return { size, contentType: res.ContentType ?? null, sha256: hash.digest('hex') };
    } catch (e) {
      if (e instanceof S3ServiceException && e.$metadata.httpStatusCode === 404) return null;
      throw e;
    }
  }

  async read(key: string, maxBytes: number): Promise<ObjectRead | null> {
    try {
      const res = await this.internal.send(
        new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }),
      );
      const stream = res.Body as Readable;
      const size = res.ContentLength ?? 0;
      const contentType = res.ContentType ?? null;
      if (size > maxBytes) {
        stream.destroy();
        return { size, contentType, body: null };
      }
      const chunks: Buffer[] = [];
      let read = 0;
      for await (const chunk of stream) {
        const buf = chunk as Buffer;
        read += buf.length;
        if (read > maxBytes) {
          stream.destroy();
          return { size: Math.max(size, read), contentType, body: null };
        }
        chunks.push(buf);
      }
      return { size: read, contentType, body: Buffer.concat(chunks) };
    } catch (e) {
      if (e instanceof S3ServiceException && e.$metadata.httpStatusCode === 404) return null;
      throw e;
    }
  }

  async remove(key: string): Promise<void> {
    await this.internal.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }

  /**
   * CORS của bucket: chỉ Console (CORS_ORIGINS) được PUT/GET bằng presigned URL từ trình duyệt.
   * Ghi đè toàn bộ rule, chạy lại nhiều lần an toàn.
   */
  async ensureCors(origins: readonly string[]): Promise<void> {
    if (origins.length === 0) return;
    await this.internal.send(
      new PutBucketCorsCommand({
        Bucket: this.cfg.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: [...origins],
              AllowedMethods: ['PUT', 'GET'],
              AllowedHeaders: ['content-type'],
              ExposeHeaders: ['etag'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );
  }
}
