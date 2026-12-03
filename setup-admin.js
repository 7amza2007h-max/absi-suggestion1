'use strict';
// أداة إعداد حساب المالك: بتولّد hash قوي لكلمة السر + مفتاح سري عشوائي
const readline = require('readline');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl.stdoutMuted = false;
rl._writeToOutput = function (s) { if (rl.stdoutMuted) rl.output.write('*'); else rl.output.write(s); };

function ask(q, hidden) {
  return new Promise((res) => {
    process.stdout.write(q);
    rl.stdoutMuted = !!hidden;
    rl.question('', (a) => { rl.stdoutMuted = false; process.stdout.write('\n'); res(a); });
  });
}

(async () => {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const a = (await ask('.env موجود. تستبدله؟ (yes/no): ')).trim().toLowerCase();
    if (a !== 'yes') { console.log('تم الإلغاء.'); process.exit(0); }
  }
  const user = (await ask('اسم المستخدم للمالك: ')).trim();
  if (user.length < 4) { console.log('اسم المستخدم لازم 4 أحرف على الأقل'); process.exit(1); }
  const p1 = await ask('كلمة السر (14 حرف على الأقل): ', true);
  const p2 = await ask('أعد كتابتها: ', true);
  if (p1 !== p2) { console.log('كلمتين السر مش متطابقتين'); process.exit(1); }
  if (p1.length < 14) { console.log('كلمة السر قصيرة - لازم 14 حرف على الأقل'); process.exit(1); }

  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(p1, salt, 64, { N: 16384, r: 8, p: 1 });
  const env = [
    `ADMIN_USER=${user}`,
    `ADMIN_PASS_HASH=${salt.toString('hex')}:${hash.toString('hex')}`,
    `SESSION_SECRET=${crypto.randomBytes(48).toString('hex')}`,
    'PORT=3000',
    'TRUST_PROXY=0',
    'NODE_ENV=development',
    ''
  ].join('\n');
  fs.writeFileSync(envPath, env, { mode: 0o600 });
  console.log('\n✔ تم إنشاء .env — الآن شغّل: npm start');
  console.log('عند النشر: خلّي NODE_ENV=production و TRUST_PROXY=1 إذا الموقع ورا proxy.');
  rl.close();
})();
