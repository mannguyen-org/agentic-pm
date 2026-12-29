/**
 * SKL-06: kiểm mock UI của một thư mục (build CSS, chụp màn, độ phủ story), in MockCheck (JSON).
 * Eval của repo skills và bước smoke của Dockerfile gọi lệnh này trong image runner:
 *   node /app/dist/mock-cli.js <thư mục repo>
 */
import { checkMock, defaultMockTools } from './mock.js';

const dir = process.argv[2];
if (!dir) {
  process.stderr.write('Cách dùng: node dist/mock-cli.js <thư mục repo>\n');
  process.exit(2);
}
const check = await checkMock(dir, defaultMockTools());
process.stdout.write(`${JSON.stringify(check)}\n`);
