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
      h(
        'div',
        { class: 'user-chip', title: `ผู้ใช้: ${state.user}` },
        h('span', { class: 'avatar' }, (state.user || '?').charAt(0).toUpperCase()),
        h(
          'span',
          { class: 'user-meta' },
          h('strong', {}, state.user),
          h('small', {}, state.admin ? 'ผู้ดูแลระบบ' : 'ผู้ใช้งาน')
        )
      ),
      h('button', { class: 'btn', onclick: logout }, 'ออกจากระบบ')
    );
  }

  // ---------- tabs ----------
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#view-mine').hidden = tab !== 'mine';
    $('#view-upload').hidden = tab !== 'upload';
    const mine = tab === 'mine';
    $('#banner-eyebrow').textContent = mine ? 'แดชบอร์ด' : 'เพิ่มเกมใหม่';
    $('#banner-title').textContent = mine ? (state.admin ? 'จัดการเกมทั้งหมด' : 'เกมของฉัน') : 'อัพโหลดเกม';
    $('#banner-desc').textContent = mine
      ? 'รายการเกมทั้งหมดของคุณ คัดลอกลิงก์ แก้ไข หรือลบได้จากที่นี่'
      : 'เลือกไฟล์ .zip ตั้งชื่อเกม แล้วระบบจะสร้างลิงก์ให้อัตโนมัติ';
    if (tab === 'mine') loadMine();
    if (tab === 'upload') resetForm();
  }
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

  // ---------- game list ----------
  const SHARE_BASE = 'https://center.timandtime.online/';
  async function copyUrl(g) {
    const url = SHARE_BASE + encodeURIComponent(g.slug);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(`คัดลอกลิงก์แล้ว: ${url}`);
  }

  function card(g) {
    return h(
      'article',
      { class: 'row-item' },
      h('div', { class: 'thumb' }, (g.title || '?').trim().charAt(0).toUpperCase()),
      h(
        'div',
        { class: 'info' },
        h('h3', {}, g.title),
        h('p', { class: 'muted' }, `${SHARE_BASE}${g.slug}`),
        h('p', { class: 'muted' }, `ผู้สร้าง ${g.owner} · อัปเดต ${g.updated || '-'} · ${g.files ?? '?'} ไฟล์ · ${fmtBytes(g.bytes)}`)
      ),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn primary', onclick: () => copyUrl(g) }, 'คัดลอกลิงก์'),
        h('button', { class: 'btn', onclick: () => startEdit(g) }, 'แก้ไข'),
        h('button', { class: 'btn danger', onclick: () => remove(g) }, 'ลบ')
      )
    );
  }

  async function loadMine() {
    try {
      const { games } = await api('/my/games');
      $('#grid-mine').replaceChildren(...games.map(card));
      $('#empty-mine').hidden = games.length > 0;
      $('#stat-count').textContent = games.length;
    } catch (e) {
      toast(e.message, true);
    }
  }

  function confirmModal(msg) {
    return new Promise((resolve) => {
      const dlg = $('#confirm-dialog');
      $('#confirm-msg').textContent = msg;
      const done = (ok) => {
        $('#confirm-ok').onclick = null;
        $('#confirm-cancel').onclick = null;
        dlg.oncancel = null;
        dlg.close();
        resolve(ok);
      };
      $('#confirm-ok').onclick = () => done(true);
      $('#confirm-cancel').onclick = () => done(false);
      dlg.oncancel = (e) => {
        e.preventDefault();
        done(false);
      };
      dlg.showModal();
    });
  }

  async function remove(g) {
    if (!(await confirmModal(`ต้องการลบเกม "${g.title}" (รหัสลิงก์: ${g.slug}) ออกจากระบบใช่หรือไม่?`))) return;
    try {
      await api('/games/' + g.slug, { method: 'DELETE' });
      toast('ลบเกมเรียบร้อยแล้ว');
      loadMine();
    } catch (e) {
      toast(e.message, true);
    }
  }

  // ---------- upload / edit ----------
  function updateZipName() {
    const f = $('#f-zip').files[0];
    $('#f-zip-name').textContent = f ? `${f.name} (${fmtBytes(f.size)})` : 'ยังไม่ได้เลือกไฟล์';
  }
  $('#f-zip-btn').onclick = () => $('#f-zip').click();
  $('#f-zip').onchange = updateZipName;

  function resetForm() {
    state.edit = null;
    $('#upload-form').reset();
    updateZipName();
    $('#upload-title').textContent = 'อัพโหลดเกมใหม่';
    $('#upload-desc').textContent = 'อัพโหลดเกมเว็บของคุณในรูปแบบไฟล์ .zip ระบบจะนำขึ้นเซิร์ฟเวอร์และสร้างลิงก์สำหรับเปิดเล่นให้อัตโนมัติ';
    $('#f-submit').textContent = 'อัพโหลดเกม';
    $('#slug-row').hidden = false;
    $('#f-cancel').hidden = true;
    $('#upload-status').textContent = '';
  }
  function startEdit(g) {
    setTab('upload');
    state.edit = g.slug;
    $('#f-title').value = g.title;
    $('#upload-title').textContent = `แก้ไข / อัปเดตเกม: ${g.title} (${g.slug})`;
    $('#upload-desc').textContent = 'คุณสามารถเปลี่ยนเฉพาะชื่อเกม หรือเลือกไฟล์ .zip ใหม่เพื่อแทนที่ไฟล์เกมเดิมทั้งหมดได้';
    $('#f-submit').textContent = 'บันทึกการเปลี่ยนแปลง';
    $('#slug-row').hidden = true;
    $('#f-cancel').hidden = false;
    $('#upload-status').textContent = 'คำแนะนำ: หากไม่เลือกไฟล์ .zip ระบบจะแก้เฉพาะชื่อเกม แต่หากเลือกไฟล์ .zip ใหม่ ไฟล์เกมเดิมทั้งหมดจะถูกแทนที่';
  }
  $('#f-cancel').onclick = () => setTab('mine');

  $('#upload-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('title', $('#f-title').value);
    const slug = $('#f-slug').value.trim();
    if (slug && !state.edit) fd.append('slug', slug);

    const zip = $('#f-zip').files[0];
    if (zip) {
      fd.append('files', zip);
    } else if (!state.edit) {
      return toast('กรุณาเลือกไฟล์ .zip ของเกมก่อนกดอัพโหลด', true);
    }

    const btn = $('#f-submit');
    btn.disabled = true;
    $('#upload-status').textContent = 'กำลังอัพโหลดและบันทึกไฟล์ขึ้นเซิร์ฟเวอร์ กรุณารอสักครู่และอย่าปิดหน้านี้...';
    try {
      await api(state.edit ? '/games/' + state.edit : '/games', { method: state.edit ? 'PUT' : 'POST', body: fd });
      toast('บันทึกสำเร็จ! ระบบอาจใช้เวลาประมาณ 1 นาทีในการอัปเดตหน้าเว็บก่อนที่เกมจะเปิดเล่นได้');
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
