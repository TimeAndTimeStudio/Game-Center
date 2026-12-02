const crypto = require('crypto');

// USERS=alice:pass1,bob:pass2  (แยกชื่อ/รหัสผ่านที่ ":" ตัวแรก, รหัสผ่านห้ามมี ",")
const users = new Map();
for (const entry of (process.env.USERS || '').split(',')) {
  const i = entry.indexOf(':');
  if (i < 1) continue;
  users.set(entry.slice(0, i).trim(), entry.slice(i + 1));
}

const admins = new Set(
  (process.env.ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean)
);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

function verify(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return false;
  const expected = users.get(username.trim());
  if (expected === undefined) {
    // ทำงานเท่ากันแม้ไม่มีผู้ใช้ เพื่อลดการเดาชื่อจากเวลาตอบ
    crypto.timingSafeEqual(sha(password), sha('x'));
    return false;
  }
  return crypto.timingSafeEqual(sha(password), sha(expected));
}

const isAdmin = (name) => admins.has(name);

module.exports = { verify, isAdmin, userCount: users.size };
