import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { AppConfig } from '../config/config.js';

const REQUEST_ID = /^[\w.-]{1,100}$/;

/** Dùng X-Request-Id của client nếu hợp lệ, không thì sinh UUID. Luôn trả lại trong response. */
export function requestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', id);
  return id;
}

/** Không bao giờ ghi các trường này ra log. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.secret',
  '*.apiKey',
];

export function loggerModule(config: AppConfig): DynamicModule {
  return LoggerModule.forRoot({
    pinoHttp: {
      level: config.logLevel,
      genReqId: requestId,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      // /health bị Coolify gọi mỗi 5 giây: không ghi log request thành công của nó.
      autoLogging: { ignore: (req) => req.url === '/health' },
      customProps: () => ({ commit: config.commit }),
    },
  });
}
