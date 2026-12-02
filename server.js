require('dotenv').config();
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieSession = require('cookie-session');
const rateLimit = require('express-rate-limit');
const multer = require('multer');

const auth = require('./src/auth');
const github = require('./src/github');
const { collect, slugify, SLUG_RE, limits } = require('./src/upload');
const { HttpError } = require('./src/errors');

const isProd = process.env.NODE_ENV === 'production';
let secret = process.env.SESSION_SECRET;
if (!secret) {
  if (isProd) {
    console.error('ต้องตั้ง SESSION_SECRET');
    process.exit(1);
  }
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('[dev] ไม่ได้ตั้ง SESSION_SECRET ใช้ค่าสุ่ม (restart แล้วทุกคนจะ logout)');
}
if (!auth.userCount) console.warn('คำเตือน: USERS ว่าง ไม่มีใคร login ได้');
if (!github.configured()) console.warn('คำเตือน: ยังตั้งค่า GITHUB_* ไม่ครบ');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

const pagesOrigin = (() => {
  try {
    return new URL(github.pagesBase()).origin;
  } catch {
    return 'https://*.github.io';
  }
})();
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'frame-src': [pagesOrigin],
        'object-src': ["'none'"],
        'upgrade-insecure-requests': isProd ? [] : null,
      },
    },
  })
);

app.use(express.json({ limit: '10kb' }));
app.use(
  cookieSession({
    name: 'gc',
    keys: [secret],
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 7 * 24 * 3600 * 1000,
  })
);

app.get('/healthz', (req, res) => res.type('text').send('ok'));

// ---- helpers ----
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const today = () => new Date().toISOString().slice(0, 10);
const cleanup = (files) => (files || []).forEach((f) => fs.unlink(f.path, () => {}));
const err = (s, m) => new HttpError(s, m);

function cleanTitle(t) {
  const s = String(t || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 60) throw err(400, 'ชื่อเกมต้องยาว 1–60 ตัวอักษร');
  return s;
}

const publicGame = (slug, g) => ({
  slug,
  title: g.title,
  owner: g.owner,
  updated: g.updated,
  files: g.files,
  bytes: g.bytes,
  url: github.gameUrl(slug),
});
const listGames = (registry) =>
  Object.entries(registry)
    .map(([slug, g]) => publicGame(slug, g))
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || '') || a.title.localeCompare(b.title));

// ---- middleware ----
app.use('/api', (req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const user = (req.session && req.session.user) || 'guest';
    console.log(`[API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - start}ms) user=${user}`);
  });
  res.set('Cache-Control', 'no-store');
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) {
        console.warn(`[ORIGIN] blocked origin=${origin} host=${req.get('host')}`);
        return res.status(403).json({ error: 'origin ไม่ถูกต้อง' });
      }
    } catch {
      console.warn(`[ORIGIN] invalid origin=${origin}`);
      return res.status(403).json({ error: 'origin ไม่ถูกต้อง' });
    }
  }
  next();
});
app.use(
  '/api',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, message: { error: 'คำขอมากเกินไป' } })
);
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'ลองรหัสผิดหลายครั้งเกินไป รอ 15 นาทีแล้วลองใหม่' },
});
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `u:${req.session.user}`,
  message: { error: 'อัพโหลดถี่เกินไป รอสักครู่' },
});

const requireAuth = (req, res, next) =>
  req.session && req.session.user ? next() : res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
const requireGithub = (req, res, next) =>
  github.configured() ? next() : res.status(503).json({ error: 'ระบบยังตั้งค่า GitHub ไม่ครบ' });

const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: Math.max(limits.zip, limits.file), files: limits.files },
});

// ---- auth routes ----
app.post('/api/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  if (!auth.verify(username, password)) return res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
  const user = username.trim();
  req.session = { user };
  res.json({ user, admin: auth.isAdmin(user) });
});
app.post('/api/logout', (req, res) => {
  req.session = null;
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  const user = (req.session && req.session.user) || null;
  res.json({ user, admin: user ? auth.isAdmin(user) : false });
});

// ---- games ----
app.get('/api/games', requireAuth, requireGithub, wrap(async (req, res) => {
  res.json({ games: listGames(await github.readRegistry()) });
}));

app.get('/api/my/games', requireAuth, requireGithub, wrap(async (req, res) => {
  const all = listGames(await github.readRegistry());
  // admin เห็นและจัดการเกมของทุกคนที่หน้านี้
  const user = req.session.user;
  res.json({ games: auth.isAdmin(user) ? all : all.filter((g) => g.owner === user) });
}));

app.post('/api/games', requireAuth, requireGithub, uploadLimiter, upload.array('files'), wrap(async (req, res) => {
  try {
    const user = req.session.user;
    const title = cleanTitle(req.body.title);
    let slug = req.body.slug ? slugify(req.body.slug) : slugify(title);
    if (!slug) slug = 'game-' + crypto.randomBytes(3).toString('hex');
    if (!SLUG_RE.test(slug)) throw err(400, 'slug ไม่ถูกต้อง');
    const { files, bytes } = await collect(req.files, req.body.paths);
    console.log(`[UPLOAD] user=${user} slug=${slug} title="${title}" files=${files.length} bytes=${bytes}`);

    await github.transact(({ registry }) => {
      if (registry[slug]) {
        throw err(409, registry[slug].owner === user ? 'คุณมีเกมชื่อนี้อยู่แล้ว ใช้ปุ่ม "อัปเดต" แทน' : 'ชื่อนี้ถูกใช้แล้ว ลองชื่ออื่น');
      }
      registry[slug] = { owner: user, title, updated: today(), files: files.length, bytes };
      return {
        files: files.map((f) => ({ path: `games/${slug}/${f.path}`, buffer: f.buffer })),
        removePrefix: `games/${slug}/`,
        registry,
        message: `upload: ${slug} by ${user}`,
      };
    });
    res.status(201).json({ slug, url: github.gameUrl(slug) });
  } finally {
    cleanup(req.files);
  }
}));

function ownedOrThrow(registry, slug, user) {
  const g = registry[slug];
  if (!g) throw err(404, 'ไม่พบเกมนี้');
  if (g.owner !== user && !auth.isAdmin(user)) throw err(403, 'ไม่ใช่เกมของคุณ');
  return g;
}
const checkSlug = (slug) => {
  if (!SLUG_RE.test(slug)) throw err(400, 'slug ไม่ถูกต้อง');
};

app.put('/api/games/:slug', requireAuth, requireGithub, uploadLimiter, upload.array('files'), wrap(async (req, res) => {
  try {
    const user = req.session.user;
    const slug = req.params.slug;
    checkSlug(slug);
    const newTitle = req.body.title ? cleanTitle(req.body.title) : null;
    const pack = req.files && req.files.length ? await collect(req.files, req.body.paths) : null;
    if (!pack && !newTitle) throw err(400, 'ไม่มีอะไรให้อัปเดต');

    await github.transact(({ registry }) => {
      const g = ownedOrThrow(registry, slug, user);
      if (newTitle) g.title = newTitle;
      g.updated = today();
      if (pack) {
        g.files = pack.files.length;
        g.bytes = pack.bytes;
      }
      return {
        files: pack ? pack.files.map((f) => ({ path: `games/${slug}/${f.path}`, buffer: f.buffer })) : [],
        removePrefix: pack ? `games/${slug}/` : null,
        registry,
        message: `update: ${slug} by ${user}`,
      };
    });
    res.json({ slug, url: github.gameUrl(slug) });
  } finally {
    cleanup(req.files);
  }
}));

app.delete('/api/games/:slug', requireAuth, requireGithub, wrap(async (req, res) => {
  const user = req.session.user;
  const slug = req.params.slug;
  checkSlug(slug);
  await github.transact(({ registry }) => {
    ownedOrThrow(registry, slug, user);
    delete registry[slug];
    return { files: [], removePrefix: `games/${slug}/`, registry, message: `delete: ${slug} by ${user}` };
  });
  res.json({ ok: true });
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'ไม่พบ endpoint' }));

app.use(express.static(path.join(__dirname, 'public')));

// ---- errors ----
app.use((e, req, res, next) => {
  const user = (req.session && req.session.user) || 'guest';
  if (e instanceof HttpError) {
    console.warn(`[ERR ${e.status}] ${req.method} ${req.originalUrl} user=${user}: ${e.message}`);
    return res.status(e.status).json({ error: e.message });
  }
  if (e instanceof multer.MulterError) {
    const big = e.code === 'LIMIT_FILE_SIZE';
    const msg = big ? 'ไฟล์ใหญ่เกินกำหนด' : `อัพโหลดไม่ถูกต้อง (${e.code})`;
    console.warn(`[MULTER ${big ? 413 : 400}] ${req.method} ${req.originalUrl} user=${user}: ${msg}`);
    return res.status(big ? 413 : 400).json({ error: msg });
  }
  if (e.status && e.status < 500) {
    console.warn(`[ERR ${e.status}] ${req.method} ${req.originalUrl} user=${user}: ${e.message}`);
    return res.status(e.status).json({ error: 'คำขอไม่ถูกต้อง' });
  }
  console.error(`[ERR 500] ${req.method} ${req.originalUrl} user=${user}:`, e.message);
  res.status(e.gh ? 502 : 500).json({ error: e.gh ? 'ติดต่อ GitHub ไม่สำเร็จ ลองใหม่อีกครั้ง' : 'เซิร์ฟเวอร์ผิดพลาด' });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Game Center listening on :${port}`));
