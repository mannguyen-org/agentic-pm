/**
 * Tạo hoặc đặt lại tài khoản PM (API-02, lựa chọn 1a). Chạy tương tác:
 *   production: `node dist/auth/pm-setup-cli.js` trong Terminal của container pm-api (Coolify)
 *   dev:        `pnpm --filter @agentic-pm/api pm:setup`
 * Đặt lại = mật khẩu + TOTP mới, mở khoá, thu hồi mọi phiên cũ.
 * Không in mật khẩu; secret TOTP chỉ hiện dưới dạng QR/chuỗi để thêm vào app 2FA.
 */
import { createInterface } from 'node:readline/promises';
import { generateSecret, generateURI } from 'otplib';
import qrcode from 'qrcode-terminal';
import { loadConfig } from '../config/config.js';
import { createPrismaClient } from '../db/prisma.js';
import { MIN_PASSWORD_LENGTH, normalizeEmail, upsertPmUser } from './pm-user.js';
import { verifyTotp } from './totp.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Đọc một dòng không hiện ký tự (mật khẩu). Cần TTY. */
function askHidden(prompt: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error('Cần chạy trong terminal tương tác (TTY)');
  // Bật raw mode trước khi in lời nhắc: không để terminal tự echo phím gõ sớm.
  stdin.setRawMode(true);
  stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = '';
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          done();
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          done();
          reject(new Error('Đã huỷ'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    const done = (): void => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };
    stdin.on('data', onData);
  });
}

/** Hỏi một dòng có hiện chữ. Mỗi lần một readline riêng để không giành stdin với askHidden. */
async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  if (!config.databaseUrl) throw new Error('Thiếu DATABASE_URL');
  const db = createPrismaClient(config.databaseUrl);
  try {
    const email = normalizeEmail(await ask('Email PM: '));
    if (!EMAIL_RE.test(email)) throw new Error('Email không hợp lệ');

    const others = await db.pmUser.findMany({ where: { email: { not: email } } });
    if (others.length > 0) {
      console.log(
        `Lưu ý: đã có ${others.length} tài khoản PM khác (${others.map((u) => u.email).join(', ')}).`,
      );
    }
    const existing = await db.pmUser.findUnique({ where: { email } });
    if (existing) {
      const ok = await ask(
        'Email này đã có. Đặt lại mật khẩu + 2FA và đăng xuất mọi phiên? (yes/no): ',
      );
      if (ok.trim() !== 'yes') throw new Error('Đã huỷ');
    }

    const password = await askHidden(`Mật khẩu (≥ ${MIN_PASSWORD_LENGTH} ký tự): `);
    if (password.length < MIN_PASSWORD_LENGTH) throw new Error('Mật khẩu quá ngắn');
    if ((await askHidden('Nhập lại mật khẩu: ')) !== password)
      throw new Error('Hai lần nhập không khớp');

    const totpSecret = generateSecret();
    const uri = generateURI({ issuer: 'Agentic PM', label: email, secret: totpSecret });
    console.log('\nQuét QR bằng app 2FA (Google Authenticator, 1Password, Aegis…):\n');
    qrcode.generate(uri, { small: true }, (qr) => console.log(qr));
    console.log(`Không quét được thì nhập tay khoá: ${totpSecret}\n`);

    for (let attempt = 1; ; attempt++) {
      const code = (await ask('Nhập mã 6 số trong app để xác nhận: ')).trim();
      if (verifyTotp(totpSecret, code, null).ok) break;
      if (attempt >= 3) throw new Error('Mã sai 3 lần, chưa lưu gì. Chạy lại lệnh.');
      console.log('Mã không đúng, thử lại.');
    }

    const result = await upsertPmUser(
      db,
      { email, password, totpSecret },
      config.authEncryptionKey,
    );
    await db.auditLog.create({
      data: {
        actor: 'cli:pm-setup',
        action: 'auth.pm.setup',
        entity: 'pm_user',
        entityId: result.id,
        payload: { email, created: result.created },
      },
    });
    console.log(
      result.created ? `Đã tạo tài khoản PM ${email}.` : `Đã đặt lại tài khoản PM ${email}.`,
    );
    console.log('Xoá màn hình Terminal này (khoá 2FA vừa hiện trên đó).');
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
