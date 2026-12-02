(() => {
  const $ = (s) => document.querySelector(s);
  const state = { user: null, admin: false, tab: 'mine', edit: null };

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k);
    return e;
  }

  async function api(path, opts = {}) {
    const r = await fetch('/api' + path, { credentials: 'same-origin', ...opts });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 401 && state.user) {
        state.user = null;
        showLogin();
      }
      throw new Error(data.error || `ผิดพลาด (${r.status})`);
    }
    return data;
  }

  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = bad ? 'bad' : '';
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 5000);
  }

  const fmtBytes = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1024)) + ' KB');

  // ---------- login gate ----------
  function showLogin() {
    $('#app').hidden = true;
    $('#login-view').hidden = false;
    $('#login-err').textContent = '';
    $('#l-user').focus();
  }

  function showApp() {
    $('#login-view').hidden = true;
    $('#app').hidden = false;
    $('#tab-mine').textContent = state.admin ? 'จัดการเกมทั้งหมด' : 'เกมของฉัน';
    renderUser();
    setTab('mine');
  }

  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const me = await api('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: $('#l-user').value, password: $('#l-pass').value }),
      });
      state.user = me.user;
      state.admin = me.admin;
      $('#l-pass').value = '';
      showApp();
    } catch (err) {
      $('#login-err').textContent = err.message;
    }
  };

  async function logout() {
    await api('/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    state.admin = false;
    showLogin();
  }

  function renderUser() {
    $('#userbox').replaceChildren(
      h('span', { class: 'muted' }, `${state.user}${state.admin ? ' (admin)' : ''}`),
      h('button', { class: 'btn', onclick: logout }, 'ออกจากระบบ')
    );
  }

  // ---------- tabs ----------
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#view-mine').hidden = tab !== 'mine';
    $('#view-upload').hidden = tab !== 'upload';
    if (tab === 'mine') loadMine();
    if (tab === 'upload') resetForm();
  }
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

  // ---------- game list ----------
  function card(g) {
    return h(
      'div',
      { class: 'card game' },
      h('h3', {}, g.title),
      h('div', { class: 'muted' }, `โดย ${g.owner} · ${g.updated || ''}`),
      h('div', { class: 'muted' }, `${g.files ?? '?'} ไฟล์ · ${fmtBytes(g.bytes)}`),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => play(g) }, 'เล่น'),
        h('button', { class: 'btn', onclick: () => startEdit(g) }, 'อัปเดต'),
        h('button', { class: 'btn danger', onclick: () => remove(g) }, 'ลบ')
      )
    );
  }

  async function loadMine() {
    try {
      const { games } = await api('/my/games');
      $('#grid-mine').replaceChildren(...games.map(card));
      $('#empty-mine').hidden = games.length > 0;
    } catch (e) {
      toast(e.message, true);
    }
  }

  async function remove(g) {
    if (!confirm(`ลบเกม "${g.title}" ถาวร?`)) return;
    try {
      await api('/games/' + g.slug, { method: 'DELETE' });
      toast('ลบแล้ว');
      loadMine();
    } catch (e) {
      toast(e.message, true);
    }
  }

  // ---------- player ----------
  let current = null;
  function loadFrame() {
    const f = $('#p-frame');
    f.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-forms allow-popups' + ($('#p-compat').checked ? ' allow-same-origin' : ''));
    f.src = current.url;
  }
  function play(g) {
    current = g;
    $('#p-title').textContent = g.title;
    $('#p-open').href = g.url;
    $('#p-compat').checked = false;
    loadFrame();
    $('#player').showModal();
  }
  $('#p-compat').onchange = () => current && loadFrame();
  $('#p-close').onclick = () => $('#player').close();
  $('#player').addEventListener('close', () => ($('#p-frame').src = 'about:blank'));

  // ---------- upload / edit ----------
  function resetForm() {
    state.edit = null;
    $('#upload-form').reset();
    $('#upload-title').textContent = 'อัพโหลดเกมใหม่';
    $('#f-submit').textContent = 'อัพโหลด';
    $('#slug-row').hidden = false;
    $('#f-cancel').hidden = true;
    $('#upload-status').textContent = '';
  }
  function startEdit(g) {
    setTab('upload');
    state.edit = g.slug;
    $('#f-title').value = g.title;
    $('#upload-title').textContent = `อัปเดตเกม: ${g.slug}`;
    $('#f-submit').textContent = 'บันทึก';
    $('#slug-row').hidden = true;
    $('#f-cancel').hidden = false;
    $('#upload-status').textContent = 'ไม่เลือกไฟล์ = แก้แค่ชื่อเกม / เลือกไฟล์ใหม่ = แทนที่ไฟล์เกมทั้งหมด';
  }
  $('#f-cancel').onclick = () => setTab('mine');

  $('#upload-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('title', $('#f-title').value);
    const slug = $('#f-slug').value.trim();
    if (slug && !state.edit) fd.append('slug', slug);

    const zip = $('#f-zip').files[0];
    const folder = [...$('#f-folder').files];
    if (zip) {
      fd.append('files', zip);
    } else if (folder.length) {
      fd.append('paths', JSON.stringify(folder.map((f) => f.webkitRelativePath || f.name)));
      folder.forEach((f) => fd.append('files', f, f.name));
    } else if (!state.edit) {
      return toast('เลือกไฟล์ zip หรือโฟลเดอร์ก่อน', true);
    }

    const btn = $('#f-submit');
    btn.disabled = true;
    $('#upload-status').textContent = 'กำลังอัพโหลดและ push เข้า GitHub (อาจใช้เวลาสักครู่)';
    try {
      await api(state.edit ? '/games/' + state.edit : '/games', { method: state.edit ? 'PUT' : 'POST', body: fd });
      toast('สำเร็จ GitHub Pages อาจใช้เวลาประมาณ 1 นาทีกว่าเกมจะเล่นได้');
      setTab('mine');
    } catch (err) {
      $('#upload-status').textContent = '';
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };

  // ---------- init ----------
  (async () => {
    try {
      const me = await api('/me');
      state.user = me.user;
      state.admin = me.admin;
    } catch {}
    if (state.user) showApp();
    else showLogin();
  })();
})();
