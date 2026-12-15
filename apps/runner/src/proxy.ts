import { EnvHttpProxyAgent, fetch as undiciFetch, type RequestInit as UndiciInit } from 'undici';
import type { FetchLike } from './api-client.js';

/**
 * RUN-05: fetch của runner đi qua proxy egress (upload artifact lên domain S3 public), trừ host
 * trong NO_PROXY (gateway nội bộ tới API). Node 22 không tự đọc HTTPS_PROXY cho fetch.
 */
export function proxiedFetch(o: { proxy: string; noProxy?: string | undefined }): FetchLike {
  const agent = new EnvHttpProxyAgent({
    httpProxy: o.proxy,
    httpsProxy: o.proxy,
    noProxy: o.noProxy ?? '',
  });
  return (url, init) =>
    undiciFetch(url, {
      ...(init as unknown as UndiciInit),
      dispatcher: agent,
    }) as unknown as Promise<Response>;
}
