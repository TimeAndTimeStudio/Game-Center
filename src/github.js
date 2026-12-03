const crypto = require('crypto');
const { HttpError } = require('./errors');

const API = (process.env.GITHUB_API || 'https://api.github.com').replace(/\/$/, '');
const cfg = () => ({
  token: process.env.GITHUB_TOKEN,
  owner: process.env.GITHUB_OWNER,
  repo: process.env.GITHUB_REPO,
  branch: process.env.GITHUB_BRANCH || 'main',
});

const configured = () => {
  const c = cfg();
  return Boolean(c.token && c.owner && c.repo);
};

function pagesBase() {
  if (process.env.PAGES_BASE) return process.env.PAGES_BASE.replace(/\/$/, '');
  const { owner, repo } = cfg();
  if (!owner || !repo) return '';
  return repo.toLowerCase() === `${owner}.github.io`.toLowerCase()
    ? `https://${owner}.github.io`
    : `https://${owner}.github.io/${repo}`;
}
// รูป (โลโก้/พื้นหลัง/สกรีนช็อต) ดึงจาก raw.githubusercontent.com เพราะไม่ต้องเปิด GitHub Pages
function rawBase() {
  if (process.env.RAW_BASE) return process.env.RAW_BASE.replace(/\/$/, '');
  const { owner, repo, branch } = cfg();
  if (!owner || !repo) return '';
  return `https://raw.githubusercontent.com/${owner}/${repo}/refs/heads/${branch}`;
}
const gameUrl = (slug) => `${pagesBase()}/games/${slug}/`;

async function gh(method, path, body, accept) {
  const c = cfg();
  const url = `${API}/repos/${c.owner}/${c.repo}${path}`;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${c.token}`,
          Accept: accept || 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'game-center',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      if (attempt < 2) continue;
      const err = new Error(`GitHub ${method} ${path} network error`);
      err.gh = true;
      throw err;
    }
    if ([502, 503, 504].includes(res.status) && attempt < 2) continue;
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {}
    if (!res.ok) {
      const err = new Error(`GitHub ${method} ${path} -> ${res.status} ${(data && data.message) || ''}`);
      err.gh = true;
      err.status = res.status;
      throw err;
    }
    return data;
  }
}

const gitBlobSha = (buf) =>
  crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

// ---- อ่าน registry (cache สั้นๆ) ----
let cache = { at: 0, data: null };
async function readRegistry() {
  if (cache.data && Date.now() - cache.at < 10_000) return cache.data;
  let data = {};
  try {
    data = await gh('GET', `/contents/registry.json?ref=${encodeURIComponent(cfg().branch)}`, null, 'application/vnd.github.raw+json');
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  cache = { at: Date.now(), data };
  return data;
}

// ---- commit เดียวผ่าน Git Data API (เข้าคิวทีละงาน) ----
let chain = Promise.resolve();
function transact(fn) {
  const run = () => attempt(fn);
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

async function attempt(fn) {
  for (let n = 0; ; n++) {
    try {
      return await once(fn);
    } catch (e) {
      if (e.gh && e.stage === 'ref' && [409, 422].includes(e.status) && n < 2) continue; // commit ชน -> อ่านใหม่แล้วทำซ้ำ
      throw e;
    }
  }
}

async function once(fn) {
  const { branch } = cfg();
  const ref = await gh('GET', `/git/ref/heads/${encodeURIComponent(branch)}`);
  const parent = ref.object.sha;
  const commit = await gh('GET', `/git/commits/${parent}`);
  const tree = await gh('GET', `/git/trees/${commit.tree.sha}?recursive=1`);
  if (tree.truncated) throw new Error('repo tree ใหญ่เกินกว่าจะอ่านทั้งหมด');
  const blobs = new Map(tree.tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));

  let registry = {};
  if (blobs.has('registry.json')) {
    const b = await gh('GET', `/git/blobs/${blobs.get('registry.json')}`);
    try {
      registry = JSON.parse(Buffer.from(b.content, 'base64').toString('utf8'));
    } catch {
      registry = {};
    }
  }

  // fn ตรวจสิทธิ์/แก้ registry ภายในคิว จึงไม่มี race
  const plan = await fn({ registry });
  const newPaths = new Set(plan.files.map((f) => f.path));
  const entries = [];

  await mapLimit(plan.files, 4, async (f) => {
    const sha = gitBlobSha(f.buffer);
    if (blobs.get(f.path) === sha) return; // ไฟล์เดิมไม่เปลี่ยน ไม่ต้องอัพ
    const b = await gh('POST', '/git/blobs', { content: f.buffer.toString('base64'), encoding: 'base64' });
    entries.push({ path: f.path, mode: '100644', type: 'blob', sha: b.sha });
  });

  const prefixes = [].concat(plan.removePrefix || []);
  const removePaths = new Set(plan.removePaths || []);
  const removed = new Set();
  for (const p of blobs.keys()) {
    if (newPaths.has(p) || removed.has(p)) continue;
    if (removePaths.has(p) || prefixes.some((x) => p.startsWith(x))) {
      removed.add(p);
      entries.push({ path: p, mode: '100644', type: 'blob', sha: null });
    }
  }
  entries.push({
    path: 'registry.json',
    mode: '100644',
    type: 'blob',
    content: JSON.stringify(plan.registry, null, 2) + '\n',
  });

  const newTree = await gh('POST', '/git/trees', { base_tree: commit.tree.sha, tree: entries });
  const newCommit = await gh('POST', '/git/commits', {
    message: plan.message,
    tree: newTree.sha,
    parents: [parent],
  });
  try {
    await gh('PATCH', `/git/refs/heads/${encodeURIComponent(branch)}`, { sha: newCommit.sha, force: false });
  } catch (e) {
    e.stage = 'ref';
    throw e;
  }
  cache = { at: Date.now(), data: plan.registry };
  return plan.result;
}

module.exports = { configured, readRegistry, transact, gameUrl, pagesBase, rawBase, HttpError };
