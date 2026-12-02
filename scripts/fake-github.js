// GitHub Git Data API จำลอง (in-memory) สำหรับทดสอบในเครื่องโดยไม่ต้องมี repo จริง
// รัน:  node scripts/fake-github.js   แล้วตั้ง GITHUB_API=http://localhost:4010
const http = require('http');
const crypto = require('crypto');

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const blobs = new Map(); // sha -> Buffer
const trees = new Map(); // id  -> Map(path -> {sha, mode})
const commits = new Map(); // id -> {tree, parents, message}
const refs = { main: null };

const put = (buf) => {
  const s = sha1(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf]));
  blobs.set(s, buf);
  return s;
};
const readme = put(Buffer.from('# games\n'));
trees.set('t0', new Map([['README.md', { sha: readme, mode: '100644' }]]));
commits.set('c0', { tree: 't0', parents: [], message: 'init' });
refs.main = 'c0';

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};

http
  .createServer((req, res) => {
    let raw = [];
    req.on('data', (c) => raw.push(c));
    req.on('end', () => {
      const body = raw.length ? JSON.parse(Buffer.concat(raw).toString()) : {};
      const url = new URL(req.url, 'http://x');
      const m = url.pathname.match(/^\/repos\/[^/]+\/[^/]+(\/.*)$/);
      if (!m) return json(res, 404, { message: 'Not Found' });
      const p = m[1];
      let g;
      if (req.method === 'GET' && (g = p.match(/^\/git\/ref\/heads\/(.+)$/))) {
        return refs[g[1]] ? json(res, 200, { object: { sha: refs[g[1]] } }) : json(res, 404, { message: 'Not Found' });
      }
      if (req.method === 'GET' && (g = p.match(/^\/git\/commits\/(.+)$/))) {
        return json(res, 200, { sha: g[1], tree: { sha: commits.get(g[1]).tree } });
      }
      if (req.method === 'GET' && (g = p.match(/^\/git\/trees\/(.+)$/))) {
        const t = trees.get(g[1]);
        return json(res, 200, {
          truncated: false,
          tree: [...t].map(([path, v]) => ({ path, mode: v.mode, type: 'blob', sha: v.sha })),
        });
      }
      if (req.method === 'GET' && (g = p.match(/^\/git\/blobs\/(.+)$/))) {
        return json(res, 200, { encoding: 'base64', content: blobs.get(g[1]).toString('base64') });
      }
      if (req.method === 'POST' && p === '/git/blobs') {
        return json(res, 201, { sha: put(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8')) });
      }
      if (req.method === 'POST' && p === '/git/trees') {
        const t = new Map(trees.get(body.base_tree));
        for (const e of body.tree) {
          if (e.sha === null) t.delete(e.path);
          else if (e.content !== undefined) t.set(e.path, { sha: put(Buffer.from(e.content)), mode: e.mode });
          else t.set(e.path, { sha: e.sha, mode: e.mode });
        }
        const id = 't' + sha1(JSON.stringify([...t])).slice(0, 12);
        trees.set(id, t);
        return json(res, 201, { sha: id });
      }
      if (req.method === 'POST' && p === '/git/commits') {
        const id = 'c' + sha1(JSON.stringify(body) + Date.now()).slice(0, 12);
        commits.set(id, { tree: body.tree, parents: body.parents, message: body.message });
        return json(res, 201, { sha: id });
      }
      if (req.method === 'PATCH' && (g = p.match(/^\/git\/refs\/heads\/(.+)$/))) {
        if (!commits.get(body.sha).parents.includes(refs[g[1]])) return json(res, 422, { message: 'Update is not a fast forward' });
        refs[g[1]] = body.sha;
        console.log('commit:', commits.get(body.sha).message);
        return json(res, 200, { ref: g[1] });
      }
      if (req.method === 'GET' && p === '/contents/registry.json') {
        const f = trees.get(commits.get(refs.main).tree).get('registry.json');
        if (!f) return json(res, 404, { message: 'Not Found' });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(blobs.get(f.sha));
      }
      json(res, 404, { message: 'Not Found ' + p });
    });
  })
  .listen(4010, () => console.log('fake GitHub on http://localhost:4010'));
