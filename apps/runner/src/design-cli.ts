/**
 * SKL-05: kiểm docs/02-design của một thư mục, in DesignCheck (JSON) ra stdout.
 * Eval của repo skills gọi lệnh này trong image runner để dùng đúng bộ kiểm của runner:
 *   node /app/dist/design-cli.js <thư mục repo>
 */
import { checkDesign, defaultDesignTools } from './design.js';

const dir = process.argv[2];
if (!dir) {
  process.stderr.write('Cách dùng: node dist/design-cli.js <thư mục repo>\n');
  process.exit(2);
}
const check = await checkDesign(dir, defaultDesignTools());
process.stdout.write(`${JSON.stringify(check)}\n`);
