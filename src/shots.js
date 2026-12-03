const crypto = require('crypto');
const fs = require('fs');
const { HttpError } = require('./errors');

const MB = 1024 * 1024;
const n = Number(process.env.MAX_SHOT_MB);
const m = Number(process.env.MAX_SHOTS);
const limits = {
  bytes: (Number.isFinite(n) && n > 0 ? n : 5) * MB,
  count: Number.isFinite(m) && m > 0 ? Math.floor(m) : 6,
};

// ตรวจชนิดรูปจาก magic bytes (ไม่เชื่อชื่อไฟล์/mimetype จากผู้ใช้) - ไม่รับ SVG เพราะฝัง script ได้
function sniff(buf) {
  if (buf.length > 12 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// uploaded = req.files.shots จาก multer -> [{ ext, buffer }]
function readShots(uploaded) {
  const out = [];
  for (const f of uploaded || []) {
    if (f.size > limits.bytes) throw new HttpError(413, `รูปสกรีนช็อตใหญ่เกิน ${limits.bytes / MB} MB`);
    const buffer = fs.readFileSync(f.path);
    const ext = sniff(buffer);
    if (!ext) throw new HttpError(400, 'สกรีนช็อตต้องเป็นรูป PNG, JPG หรือ WEBP เท่านั้น');
    out.push({ ext, buffer });
  }
  if (out.length > limits.count) throw new HttpError(400, `อัพโหลดสกรีนช็อตได้ไม่เกิน ${limits.count} รูป`);
  return out;
}

// ชื่อไฟล์จากเนื้อหา: รูปซ้ำจะได้ path เดิม ไม่อัพซ้ำ
const shotPath = (slug, s) =>
  `shots/${slug}/${crypto.createHash('sha1').update(s.buffer).digest('hex').slice(0, 10)}.${s.ext}`;

const SHOT_RE = /^shots\/[a-z0-9-]+\/[0-9a-f]{10}\.(png|jpg|webp)$/;

module.exports = { readShots, shotPath, SHOT_RE, limits };
