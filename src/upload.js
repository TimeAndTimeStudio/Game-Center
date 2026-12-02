const fs = require('fs');
const yauzl = require('yauzl');
const { HttpError } = require('./errors');

const MB = 1024 * 1024;
const num = (k, d) => {
  const n = Number(process.env[k]);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const L = {
  zip: num('MAX_ZIP_MB', 50) * MB,
  file: num('MAX_FILE_MB', 25) * MB,
  total: num('MAX_TOTAL_MB', 80) * MB,
  files: num('MAX_FILES', 500),
};

const ALLOWED = new Set(
  ('html htm js mjs css json png jpg jpeg gif webp svg ico mp3 ogg wav m4a mp4 webm wasm ' +
    'txt md xml woff woff2 ttf otf glb gltf bin atlas map data').split(' ')
);

const NAME_RE = /^[\p{L}\p{N}._\-+() @&,'!=~\[\]]+$/u;
const JUNK = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

// ตรวจชื่อ/พาธไฟล์ (กัน Zip Slip, dotfile, นามสกุลต้องห้าม) คืน null ถ้าเป็นไฟล์ขยะที่ข้ามได้
function checkName(raw) {
  const p = String(raw).replace(/\\/g, '/');
  if (JUNK.test(p)) return null;
  const bad = () => new HttpError(400, `ชื่อไฟล์ไม่ปลอดภัยหรือไม่อนุญาต: ${p.slice(0, 120)}`);
  if (p.includes('\0') || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.length > 300) throw bad();
  const segs = p.split('/');
  for (const s of segs) {
    if (!s || s === '.' || s === '..' || s.startsWith('.') || s.length > 150 || !NAME_RE.test(s)) throw bad();
  }
  const last = segs[segs.length - 1];
  const ext = last.includes('.') ? last.split('.').pop().toLowerCase() : '';
  if (!ALLOWED.has(ext)) throw new HttpError(400, `ชนิดไฟล์ไม่อนุญาต: ${p.slice(0, 120)}`);
  return segs.join('/');
}

function makeAcc() {
  let count = 0;
  let total = 0;
  return {
    add(size) {
      count++;
      total += size;
      if (size > L.file) throw new HttpError(413, `มีไฟล์ใหญ่เกิน ${L.file / MB} MB`);
      if (count > L.files) throw new HttpError(413, `จำนวนไฟล์เกิน ${L.files} ไฟล์`);
      if (total > L.total) throw new HttpError(413, `ขนาดรวมเกิน ${L.total / MB} MB`);
    },
  };
}

// แตก zip ทีละไฟล์ (lazyEntries) และเช็กขนาดก่อนอ่าน
function readZip(zipPath, acc) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, validateEntrySizes: true }, (err, zip) => {
      if (err) return reject(new HttpError(400, 'ไฟล์ zip เสียหรืออ่านไม่ได้'));
      const out = [];
      let done = false;
      const fail = (e) => {
        if (done) return;
        done = true;
        zip.close();
        reject(e instanceof HttpError ? e : new HttpError(400, 'อ่านไฟล์ zip ไม่สำเร็จ'));
      };
      zip.on('error', fail);
      zip.on('end', () => {
        if (!done) {
          done = true;
          resolve(out);
        }
      });
      zip.on('entry', (entry) => {
        try {
          if (entry.fileName.endsWith('/')) return zip.readEntry();
          const name = checkName(entry.fileName);
          if (!name) return zip.readEntry();
          acc.add(entry.uncompressedSize);
          zip.openReadStream(entry, (e, stream) => {
            if (e) return fail(e);
            const chunks = [];
            stream.on('data', (c) => chunks.push(c));
            stream.on('error', fail);
            stream.on('end', () => {
              out.push({ path: name, buffer: Buffer.concat(chunks) });
              zip.readEntry();
            });
          });
        } catch (e) {
          fail(e);
        }
      });
      zip.readEntry();
    });
  });
}

function finalize(files) {
  if (!files.length) throw new HttpError(400, 'ไม่พบไฟล์เกมที่ใช้ได้');
  // ถ้าทุกไฟล์อยู่ในโฟลเดอร์เดียว (zip ทั้งโฟลเดอร์) ให้ถอดโฟลเดอร์นั้นออก
  if (!files.some((f) => f.path === 'index.html')) {
    const root = files[0].path.split('/')[0];
    if (files.every((f) => f.path.includes('/') && f.path.split('/')[0] === root)) {
      files = files.map((f) => ({ ...f, path: f.path.slice(root.length + 1) }));
    }
  }
  if (!files.some((f) => f.path === 'index.html')) {
    throw new HttpError(400, 'ต้องมี index.html ที่รากของเกม');
  }
  const seen = new Set();
  let bytes = 0;
  for (const f of files) {
    const k = f.path.toLowerCase();
    if (seen.has(k)) throw new HttpError(400, `ไฟล์ซ้ำ: ${f.path}`);
    seen.add(k);
    bytes += f.buffer.length;
  }
  return { files, bytes };
}

// uploaded = req.files จาก multer, pathsField = JSON array ของพาธ (กรณีอัพทั้งโฟลเดอร์)
async function collect(uploaded, pathsField) {
  if (!uploaded || !uploaded.length) throw new HttpError(400, 'ไม่พบไฟล์ที่อัพโหลด');
  const acc = makeAcc();
  let out = [];
  if (uploaded.length === 1 && /\.zip$/i.test(uploaded[0].originalname)) {
    if (uploaded[0].size > L.zip) throw new HttpError(413, `ไฟล์ zip ใหญ่เกิน ${L.zip / MB} MB`);
    out = await readZip(uploaded[0].path, acc);
  } else {
    let paths = [];
    if (pathsField) {
      try {
        paths = JSON.parse(pathsField);
      } catch {
        throw new HttpError(400, 'paths ไม่ถูกต้อง');
      }
      if (!Array.isArray(paths) || paths.length !== uploaded.length) {
        throw new HttpError(400, 'paths ไม่ตรงกับจำนวนไฟล์');
      }
    }
    for (let i = 0; i < uploaded.length; i++) {
      const f = uploaded[i];
      const name = checkName(paths[i] ?? f.originalname);
      if (!name) continue;
      acc.add(f.size);
      out.push({ path: name, buffer: await fs.promises.readFile(f.path) });
    }
  }
  return finalize(out);
}

module.exports = { collect, slugify, SLUG_RE, limits: L };
