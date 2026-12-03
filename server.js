'use strict';
require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

/* ───────────── الإعدادات ───────────── */
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_PASS_HASH = process.env.ADMIN_PASS_HASH;
const SECRET = process.env.SESSION_SECRET;

if (!ADMIN_USER || !ADMIN_PASS_HASH || !SECRET || SECRET.length < 32) {
  console.error('✖ الإعدادات ناقصة. شغّل أولاً:  npm run setup');
  process.exit(1);
}

const COOKIE = isProd ? '__Host-absi' : 'absi_sid';
const IDLE_MS = 20 * 60 * 1000;      // خروج تلقائي بعد 20 دقيقة خمول
const ABS_MS = 2 * 60 * 60 * 1000;   // أقصى مدة جلسة ساعتين
const MAX_STORED = 5000;

/* ───────────── أدوات الأمان ───────────── */
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function verifyPass(pass) {
  const [saltHex, hashHex] = ADMIN_PASS_HASH.split(':');
  const d = crypto.scryptSync(pass, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const h = Buffer.from(hashHex, 'hex');
  return h.length === d.length && crypto.timingSafeEqual(d, h);
}

function clean(s, max, multiline) {
  if (typeof s !== 'string') return '';
  const re = multiline
    ? /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
    : /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
  s = s.normalize('NFC').replace(/\r\n?/g, '\n').replace(re, '').trim().replace(/\n{3,}/g, '\n\n');
  return s.slice(0, max);
}

function getCookie(req, name) {
  const c = req.headers.cookie || '';
  for (const p of c.split(';')) {
    const i = p.indexOf('=');
    if (i > 0 && p.slice(0, i).trim() === name) {
      try { return decodeURIComponent(p.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

/* ───────────── التخزين الدائم عبر Neon مع ترحيل JSON مرة واحدة ───────────── */
const DATA_DIR = path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'suggestions.json');
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
let list = [];
try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { list = []; }
const DATABASE_URL = process.env.DATABASE_URL;
const pool = DATABASE_URL ? new Pool({
  connectionString: DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
}) : null;

function saveLocal() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

async function initStorage() {
  if (!pool) {
    console.warn('⚠ DATABASE_URL غير موجود؛ التخزين المحلي JSON مستخدم (غير دائم على Render).');
    return;
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS suggestions (
    id TEXT PRIMARY KEY,
    idea TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    at BIGINT NOT NULL,
    read BOOLEAN NOT NULL DEFAULT FALSE,
    ip TEXT NOT NULL,
    h TEXT NOT NULL
  )`);
  const count = await pool.query('SELECT COUNT(*)::int AS n FROM suggestions');
  // استيراد ملف JSON القديم مرة واحدة فقط إذا كان الجدول فارغاً.
  if (count.rows[0].n === 0 && Array.isArray(list) && list.length) {
    for (const item of list.slice(-MAX_STORED)) {
      await pool.query(
        `INSERT INTO suggestions (id, idea, contact, at, read, ip, h)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
        [item.id, item.idea, item.contact || '', item.at, !!item.read, item.ip || '', item.h || '']
      );
    }
    console.log(`✔ تم استيراد ${Math.min(list.length, MAX_STORED)} اقتراح من ملف JSON إن كان موجوداً.`);
  }
  list = [];
  console.log('✔ Neon متصل؛ تخزين الاقتراحات دائم عبر PostgreSQL.');
}

async function findDuplicate(ideaH, ipH) {
  if (pool) {
    const r = await pool.query('SELECT 1 FROM suggestions WHERE h=$1 AND ip=$2 LIMIT 1', [ideaH, ipH]);
    return r.rowCount > 0;
  }
  return list.some((x) => x.h === ideaH && x.ip === ipH);
}
async function addSuggestion(item) {
  if (pool) {
    await pool.query(
      'INSERT INTO suggestions (id, idea, contact, at, read, ip, h) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [item.id, item.idea, item.contact, item.at, item.read, item.ip, item.h]
    );
    await pool.query('DELETE FROM suggestions WHERE id IN (SELECT id FROM suggestions ORDER BY at DESC OFFSET $1)', [MAX_STORED]);
    return;
  }
  list.push(item);
  if (list.length > MAX_STORED) list = list.slice(-MAX_STORED);
  saveLocal();
}
async function getSuggestions() {
  if (pool) {
    const r = await pool.query('SELECT id, idea, contact, at, read FROM suggestions ORDER BY at DESC LIMIT $1', [MAX_STORED]);
    return r.rows.map(x => ({ ...x, at: Number(x.at) }));
  }
  return list.slice().reverse().map(({ id, idea, contact, at, read }) => ({ id, idea, contact, at, read }));
}
async function toggleSuggestionRead(id) {
  if (pool) {
    const r = await pool.query('UPDATE suggestions SET read = NOT read WHERE id=$1 RETURNING read', [id]);
    return r.rows[0] ? r.rows[0].read : null;
  }
  const it = list.find(x => x.id === id);
  if (!it) return null;
  it.read = !it.read; saveLocal(); return it.read;
}
async function removeSuggestion(id) {
  if (pool) {
    const r = await pool.query('DELETE FROM suggestions WHERE id=$1', [id]);
    return r.rowCount > 0;
  }
  const i = list.findIndex(x => x.id === id);
  if (i < 0) return false;
  list.splice(i, 1); saveLocal(); return true;
}

/* ───────────── الجلسات و الـ knock و القفل ───────────── */
const sessions = new Map();   // sid -> {csrf, exp, last, ua}
const knocks = new Map();     // token -> exp (استخدام واحد)
const fails = new Map();      // ip -> {n, lvl, until}
const usedT = new Map();      // رموز النماذج المستعملة

const uaHash = (req) => sha(req.get('user-agent') || '').toString('hex');

function getSession(req) {
  const sid = getCookie(req, COOKIE);
  if (!sid || sid.length !== 64) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  const n = Date.now();
  if (n > s.exp || n - s.last > IDLE_MS || s.ua !== uaHash(req)) { sessions.delete(sid); return null; }
  s.last = n; s.sid = sid;
  return s;
}

// أي طلب للإدارة بدون جلسة صحيحة = 404 (ما في أي دليل إنو الصفحة موجودة)
function requireAdmin(req, res, next) {
  const s = getSession(req);
  if (!s) return res.status(404).json({});
  if (req.method !== 'GET' && !safeEq(req.get('x-csrf') || '', s.csrf)) return res.status(403).json({});
  req.sess = s;
  next();
}

setInterval(() => {
  const n = Date.now();
  for (const [k, v] of knocks) if (v < n) knocks.delete(k);
  for (const [k, v] of sessions) if (n > v.exp || n - v.last > IDLE_MS) sessions.delete(k);
  for (const [k, v] of fails) if (v.until < n && v.n === 0) fails.delete(k);
  for (const [k, v] of usedT) if (v < n) usedT.delete(k);
}, 60 * 1000).unref();

function makeT() {
  const ts = Date.now().toString(36);
  return ts + '.' + hmac('t:' + ts).slice(0, 24);
}
function checkT(t) {
  if (typeof t !== 'string' || t.length > 60) return 'bad';
  const [ts, sig] = t.split('.');
  if (!ts || !sig || !safeEq(sig, hmac('t:' + ts).slice(0, 24))) return 'bad';
  const age = Date.now() - parseInt(ts, 36);
  if (age < 3000) return 'fast';
  if (age > 2 * 60 * 60 * 1000) return 'old';
  if (usedT.has(t)) return 'bad';
  usedT.set(t, Date.now() + 2 * 60 * 60 * 1000);
  return 'ok';
}

/* ───────────── التطبيق ───────────── */
const app = express();
app.set('trust proxy', Number(process.env.TRUST_PROXY || 0));
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      ...(isProd ? { upgradeInsecureRequests: [] } : {})
    }
  },
  hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  referrerPolicy: { policy: 'no-referrer' },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  crossOriginOpenerPolicy: { policy: 'same-origin' }
}));
app.use((req, res, next) => {
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  next();
});

app.use('/api', express.json({ limit: '4kb', strict: true }));

// حماية CSRF + نوع الطلب لكل /api
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const deny = () => res.status(403).json({ m: 'denied' });
  if (req.method !== 'GET') {
    if (req.get('x-requested-with') !== 'absi') return deny();
    const o = req.get('origin');
    if (o) { try { if (new URL(o).host !== req.get('host')) return deny(); } catch { return deny(); } }
    if (req.method === 'POST' && !req.is('application/json')) return deny();
  }
  next();
});

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const mk = (windowMs, limit) => rateLimit({
  windowMs, limit, standardHeaders: false, legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ m: 'slow' })
});
const globalLimiter = mk(60 * 1000, 120);
app.use('/api', globalLimiter);

/* ── عام: رمز التوقيت + إرسال اقتراح ── */
app.post('/api/t', mk(10 * 60 * 1000, 40), (req, res) => res.json({ t: makeT() }));

app.post('/api/suggest', mk(10 * 60 * 1000, 4), asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (typeof b.hp === 'string' && b.hp.length) return res.json({ ok: true }); // فخ البوتات
  const chk = checkT(b.t);
  if (chk === 'fast') return res.status(400).json({ m: 'استنى كم ثانية قبل الإرسال' });
  if (chk !== 'ok') return res.status(400).json({ m: 'حدّث الصفحة وجرّب مرة ثانية' });

  const idea = clean(b.idea, 1000, true);
  const contact = clean(b.contact, 100, false);
  if (idea.length < 3) return res.status(400).json({ m: 'الفكرة قصيرة كثير' });

  const ipH = hmac('ip:' + req.ip).slice(0, 16);
  const ideaH = hmac('i:' + idea).slice(0, 16);
  if (await findDuplicate(ideaH, ipH)) return res.json({ ok: true }); // نفس الفكرة

  await addSuggestion({ id: crypto.randomUUID(), idea, contact, at: Date.now(), read: false, ip: ipH, h: ideaH });
  res.json({ ok: true });
}));

/* ── مخفي: knock ثم دخول المالك ── */
app.post('/api/k', mk(60 * 60 * 1000, 12), (req, res) => {
  const k = crypto.randomBytes(24).toString('hex');
  knocks.set(k, Date.now() + 90 * 1000);
  res.json({ k });
});

app.post('/api/login', mk(15 * 60 * 1000, 12), async (req, res) => {
  const ip = req.ip;
  const f = fails.get(ip) || { n: 0, lvl: 0, until: 0 };
  if (Date.now() < f.until) {
    return res.status(429).json({ m: 'locked', wait: Math.ceil((f.until - Date.now()) / 1000) });
  }
  const { u, p, k } = req.body || {};
  const kOk = typeof k === 'string' && knocks.has(k) && knocks.get(k) > Date.now();
  if (kOk) knocks.delete(k);
  const typesOk = typeof u === 'string' && typeof p === 'string' && u.length <= 64 && p.length <= 128;

  let good = false;
  if (kOk && typesOk) {
    const a = safeEq(u, ADMIN_USER);
    const b = verifyPass(p);
    good = a && b;
  } else {
    verifyPass('x'); // نفس زمن المعالجة
  }

  if (!good) {
    f.n += 1;
    if (f.n >= 5) {
      f.lvl += 1; f.n = 0;
      f.until = Date.now() + Math.min(60 * 60 * 1000, 15 * 60 * 1000 * 2 ** (f.lvl - 1));
    }
    fails.set(ip, f);
    console.warn(`[auth] فشل دخول من ${ip} @ ${new Date().toISOString()}`);
    await sleep(700 + Math.floor(Math.random() * 500));
    return res.status(401).json({ m: 'bad' });
  }

  fails.delete(ip);
  sessions.clear(); // جلسة واحدة فقط للمالك
  const sid = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(24).toString('hex');
  const n = Date.now();
  sessions.set(sid, { csrf, exp: n + ABS_MS, last: n, ua: uaHash(req) });
  res.cookie(COOKIE, sid, { httpOnly: true, sameSite: 'strict', secure: isProd, path: '/', maxAge: ABS_MS });
  console.log(`[auth] دخول المالك من ${ip} @ ${new Date().toISOString()}`);
  res.json({ ok: true, csrf });
});

/* ── المالك فقط ── */
app.get('/api/admin/suggestions', requireAdmin, asyncRoute(async (req, res) => {
  res.json({ items: await getSuggestions() });
}));
app.post('/api/admin/read/:id', requireAdmin, asyncRoute(async (req, res) => {
  const read = await toggleSuggestionRead(req.params.id);
  if (read === null) return res.status(404).json({});
  res.json({ ok: true, read });
}));
app.delete('/api/admin/suggestions/:id', requireAdmin, asyncRoute(async (req, res) => {
  if (!(await removeSuggestion(req.params.id))) return res.status(404).json({});
  res.json({ ok: true });
}));
app.post('/api/admin/logout', requireAdmin, (req, res) => {
  sessions.delete(req.sess.sid);
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: isProd, path: '/' });
  res.json({ ok: true });
});

/* ── الملفات الثابتة (مجلد public فقط) ── */
app.use(express.static(path.join(__dirname, 'public'), {
  dotfiles: 'deny', index: 'index.html', maxAge: '1h', redirect: false,
  setHeaders: (res, p) => { if (p.endsWith('.html')) res.set('Cache-Control', 'no-cache'); }
}));

app.use((req, res) => res.status(404).type('text/plain').send('Not found'));
app.use((err, req, res, next) => { // eslint-disable-line
  const code = err.status && err.status < 500 ? err.status : 500;
  res.status(code).json({ m: code === 500 ? 'error' : 'bad request' });
});

initStorage().then(() => {
  app.listen(PORT, HOST, () => console.log(`▶ absi suggestion شغّال على http://localhost:${PORT}`));
}).catch((err) => {
  console.error('✖ فشل الاتصال بقاعدة البيانات:', err.message);
  process.exit(1);
});
