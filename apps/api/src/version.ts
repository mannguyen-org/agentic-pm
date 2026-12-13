import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Version trong package.json của api (dist/ và src/ đều nằm ngay dưới thư mục package). */
export const API_VERSION: string = (() => {
  try {
    const pkg: unknown = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    return typeof pkg === 'object' &&
      pkg !== null &&
      'version' in pkg &&
      typeof pkg.version === 'string'
      ? pkg.version
      : 'unknown';
  } catch {
    return 'unknown';
  }
})();
