(() => {
  const $ = (s) => document.querySelector(s);
  const state = { user: null, admin: false, tab: 'mine', edit: null, limits: { maxShots: 6, maxShotMb: 5 }, newShots: [], oldShots: [], dropShots: new Set(), newLogo: null, oldLogo: null, dropLogo: false, newBanner: null, oldBanner: null, dropBanner: false };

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

  async function loadLimits() {
    try {
      const me = await api('/me');
      if (me.limits) state.limits = me.limits;
    } catch {}
  }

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
      await loadLimits();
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
    const role = state.admin
      ? 'ผู้ดูแลระบบ (Admin) · จัดการเกมของทุกคนได้'
      : 'ผู้ใช้งาน · จัดการได้เฉพาะเกมของตัวเอง';
    $('#userbox').replaceChildren(
      h(
        'div',
        { class: 'user-chip', title: role },
        h(
          'span',
          { class: 'user-meta' },
          h('strong', {}, state.user),
          h('small', {}, role)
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
  const SHARE_BASE = 'https://center.timeandtime.online/';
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
      g.logo || (g.shots && g.shots.length)
        ? h('div', { class: 'thumb has-img' }, h('img', { src: g.logo || g.shots[0].url, alt: g.title, loading: 'lazy' }))
        : h('div', { class: 'thumb' }, (g.title || '?').trim().charAt(0).toUpperCase()),
      h(
        'div',
        { class: 'info' },
        h('h3', {}, g.title),
        g.description ? h('p', { class: 'desc' }, g.description) : null,
        h('p', { class: 'muted' }, `${SHARE_BASE}${g.slug}`),
        h('p', { class: 'muted' }, `ผู้สร้าง ${g.owner} · อัปเดต ${g.updated || '-'}`)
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

  // ----- รายละเอียด + สกรีนช็อต -----
  $('#f-desc').oninput = () => ($('#f-desc-count').textContent = $('#f-desc').value.length);

  function renderShots() {
    const grid = $('#shots-grid');
    const items = [];
    state.oldShots.forEach((s) => {
      const dropped = state.dropShots.has(s.path);
      items.push(
        h(
          'div',
          { class: 'shot' + (dropped ? ' marked' : '') },
          h('img', { src: s.url, alt: 'สกรีนช็อต' }),
          h('button', {
            type: 'button',
            title: dropped ? 'ยกเลิกการลบ' : 'ลบรูปนี้',
            onclick: () => {
              dropped ? state.dropShots.delete(s.path) : state.dropShots.add(s.path);
              renderShots();
            },
          }, dropped ? '↺' : '×'),
          dropped ? h('span', { class: 'tag' }, 'จะถูกลบ') : null
        )
      );
    });
    state.newShots.forEach((f, i) => {
      items.push(
        h(
          'div',
          { class: 'shot' },
          h('img', { src: f.preview, alt: f.file.name }),
          h('button', { type: 'button', title: 'เอารูปนี้ออก', onclick: () => {
            URL.revokeObjectURL(f.preview);
            state.newShots.splice(i, 1);
            renderShots();
          } }, '×'),
          h('span', { class: 'tag' }, 'ใหม่')
        )
      );
    });
    grid.replaceChildren(...items);
    grid.hidden = items.length === 0;
    const total = state.oldShots.length - state.dropShots.size + state.newShots.length;
    $('#f-shots-name').textContent = total ? `เลือกไว้ ${total}/${state.limits.maxShots} รูป` : 'ยังไม่ได้เลือกรูป';
    $('#shots-hint').textContent = `รองรับ PNG, JPG, WEBP · ไม่เกิน ${state.limits.maxShots} รูป · รูปละไม่เกิน ${state.limits.maxShotMb} MB`;
  }

  $('#f-shots-btn').onclick = () => $('#f-shots').click();
  $('#f-shots').onchange = () => {
    const room = () => state.limits.maxShots - (state.oldShots.length - state.dropShots.size) - state.newShots.length;
    for (const file of $('#f-shots').files) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        toast(`"${file.name}" ไม่ใช่รูป PNG, JPG หรือ WEBP`, true);
        continue;
      }
      if (file.size > state.limits.maxShotMb * 1048576) {
        toast(`"${file.name}" ใหญ่เกิน ${state.limits.maxShotMb} MB`, true);
        continue;
      }
      if (room() <= 0) {
        toast(`เพิ่มสกรีนช็อตได้ไม่เกิน ${state.limits.maxShots} รูป`, true);
        break;
      }
      state.newShots.push({ file, preview: URL.createObjectURL(file) });
    }
    $('#f-shots').value = '';
    renderShots();
  };

  // ----- โลโก้ -----
  function renderLogo() {
    const box = $('#logo-preview');
    const items = [];
    if (state.newLogo) {
      items.push(h('div', { class: 'shot' }, h('img', { src: state.newLogo.preview, alt: 'โลโก้ใหม่' }),
        h('button', { type: 'button', title: 'เอาออก', onclick: () => { URL.revokeObjectURL(state.newLogo.preview); state.newLogo = null; renderLogo(); } }, '×'),
        h('span', { class: 'tag' }, 'ใหม่')));
    } else if (state.oldLogo) {
      const d = state.dropLogo;
      items.push(h('div', { class: 'shot' + (d ? ' marked' : '') }, h('img', { src: state.oldLogo, alt: 'โลโก้' }),
        h('button', { type: 'button', title: d ? 'ยกเลิกการลบ' : 'ลบโลโก้', onclick: () => { state.dropLogo = !d; renderLogo(); } }, d ? '↺' : '×'),
        d ? h('span', { class: 'tag' }, 'จะถูกลบ') : null));
    }
    box.replaceChildren(...items);
    box.hidden = items.length === 0;
    $('#f-logo-name').textContent = state.newLogo ? state.newLogo.file.name : state.oldLogo && !state.dropLogo ? 'ใช้โลโก้เดิม' : 'ยังไม่ได้เลือกโลโก้';
  }
  $('#f-logo-btn').onclick = () => $('#f-logo').click();
  $('#f-logo').onchange = () => {
    const file = $('#f-logo').files[0];
    $('#f-logo').value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('โลโก้ต้องเป็นรูป PNG, JPG หรือ WEBP', true);
    if (file.size > state.limits.maxShotMb * 1048576) return toast(`โลโก้ใหญ่เกิน ${state.limits.maxShotMb} MB`, true);
    if (state.newLogo) URL.revokeObjectURL(state.newLogo.preview);
    state.newLogo = { file, preview: URL.createObjectURL(file) };
    state.dropLogo = false;
    renderLogo();
  };
  function resetLogo(old = null) {
    if (state.newLogo) URL.revokeObjectURL(state.newLogo.preview);
    state.newLogo = null;
    state.oldLogo = old;
    state.dropLogo = false;
    renderLogo();
  }

  // ----- พื้นหลัง (banner) -----
  function renderBanner() {
    const box = $('#banner-preview');
    const items = [];
    if (state.newBanner) {
      items.push(h('div', { class: 'shot' }, h('img', { src: state.newBanner.preview, alt: 'พื้นหลังใหม่' }),
        h('button', { type: 'button', title: 'เอาออก', onclick: () => { URL.revokeObjectURL(state.newBanner.preview); state.newBanner = null; renderBanner(); } }, '×'),
        h('span', { class: 'tag' }, 'ใหม่')));
    } else if (state.oldBanner) {
      const d = state.dropBanner;
      items.push(h('div', { class: 'shot' + (d ? ' marked' : '') }, h('img', { src: state.oldBanner, alt: 'พื้นหลัง' }),
        h('button', { type: 'button', title: d ? 'ยกเลิกการลบ' : 'ลบพื้นหลัง', onclick: () => { state.dropBanner = !d; renderBanner(); } }, d ? '↺' : '×'),
        d ? h('span', { class: 'tag' }, 'จะถูกลบ') : null));
    }
    box.replaceChildren(...items);
    box.hidden = items.length === 0;
    $('#f-banner-name').textContent = state.newBanner ? state.newBanner.file.name : state.oldBanner && !state.dropBanner ? 'ใช้พื้นหลังเดิม' : 'ยังไม่ได้เลือกพื้นหลัง';
  }
  $('#f-banner-btn').onclick = () => $('#f-banner').click();
  $('#f-banner').onchange = () => {
    const file = $('#f-banner').files[0];
    $('#f-banner').value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('พื้นหลังต้องเป็นรูป PNG, JPG หรือ WEBP', true);
    if (file.size > state.limits.maxShotMb * 1048576) return toast(`พื้นหลังใหญ่เกิน ${state.limits.maxShotMb} MB`, true);
    if (state.newBanner) URL.revokeObjectURL(state.newBanner.preview);
    state.newBanner = { file, preview: URL.createObjectURL(file) };
    state.dropBanner = false;
    renderBanner();
  };
  function resetBanner(old = null) {
    if (state.newBanner) URL.revokeObjectURL(state.newBanner.preview);
    state.newBanner = null;
    state.oldBanner = old;
    state.dropBanner = false;
    renderBanner();
  }

  function resetShots(old = []) {
    state.newShots.forEach((f) => URL.revokeObjectURL(f.preview));
    state.newShots = [];
    state.oldShots = old;
    state.dropShots = new Set();
    renderShots();
  }

  function resetForm() {
    state.edit = null;
    $('#upload-form').reset();
    $('#f-desc-count').textContent = '0';
    resetShots();
    resetLogo();
    resetBanner();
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
    $('#f-desc').value = g.description || '';
    $('#f-desc-count').textContent = $('#f-desc').value.length;
    resetShots(g.shots || []);
    resetLogo(g.logo || null);
    resetBanner(g.banner || null);
    $('#upload-title').textContent = `แก้ไข / อัปเดตเกม: ${g.title} (${g.slug})`;
    $('#upload-desc').textContent = 'คุณแก้ไขชื่อ รายละเอียด สกรีนช็อต หรือเลือกไฟล์ .zip ใหม่เพื่อแทนที่ไฟล์เกมเดิมทั้งหมดได้';
    $('#f-submit').textContent = 'บันทึกการเปลี่ยนแปลง';
    $('#slug-row').hidden = true;
    $('#f-cancel').hidden = false;
    $('#upload-status').textContent = 'คำแนะนำ: หากไม่เลือกไฟล์ .zip ระบบจะแก้เฉพาะข้อมูลเกม แต่หากเลือกไฟล์ .zip ใหม่ ไฟล์เกมเดิมทั้งหมดจะถูกแทนที่';
  }
  $('#f-cancel').onclick = () => setTab('mine');

  $('#upload-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('title', $('#f-title').value);
    fd.append('description', $('#f-desc').value);
    state.newShots.forEach((s) => fd.append('shots', s.file));
    if (state.newLogo) fd.append('logo', state.newLogo.file);
    if (state.newBanner) fd.append('banner', state.newBanner.file);
    if (state.edit && state.dropBanner && !state.newBanner) fd.append('removeBanner', '1');
    if (state.edit && state.dropLogo && !state.newLogo) fd.append('removeLogo', '1');
    if (state.edit && state.dropShots.size) fd.append('removeShots', JSON.stringify([...state.dropShots]));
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
      if (me.limits) state.limits = me.limits;
    } catch {}
    if (state.user) showApp();
    else showLogin();
  })();
})();
