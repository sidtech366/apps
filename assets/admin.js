/* Sid Apps — admin panel */
(function () {
  'use strict';
  const { esc } = SID;
  const $ = s => document.querySelector(s);
  const root = $('#root');
  const LS_TOKEN = 'sidapps_token';
  const LS_SESSION = 'sidapps_session';
  const API = 'https://api.github.com';
  const REPO = `${SID.owner}/${SID.repo}`;

  let cfg = null;          // working copy of data/config.json
  let cfgSha = null;       // sha of config.json on GitHub
  let catalog = { apps: [] };
  let dirty = false;
  let tab = 'apps';
  let filter = 'all';
  let query = '';

  const token = () => localStorage.getItem(LS_TOKEN) || '';

  /* ---------------- utils ---------------- */
  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(String(b64).replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  }
  let snackT;
  function snack(msg, ms) {
    const s = $('#snack'); s.textContent = msg; s.classList.add('show');
    clearTimeout(snackT); snackT = setTimeout(() => s.classList.remove('show'), ms || 3000);
  }
  async function gh(path, opts) {
    opts = opts || {};
    const r = await fetch(API + path, {
      method: opts.method || 'GET',
      headers: Object.assign({
        Authorization: 'Bearer ' + token(),
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }, opts.body ? { 'Content-Type': 'application/json' } : {}, opts.headers || {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store'
    });
    if (!r.ok) {
      let m = r.status + '';
      try { m += ' ' + (await r.json()).message; } catch (e) { /* ignore */ }
      const err = new Error(m); err.status = r.status; throw err;
    }
    return r.status === 204 ? null : r.json();
  }

  /* ---------------- data ---------------- */
  async function loadData() {
    const pub = await SID.loadPublic();
    cfg = pub.config; catalog = pub.catalog;
    cfgSha = null;
    if (token()) {
      try {
        const f = await gh(`/repos/${REPO}/contents/data/config.json?ref=${SID.branch}`);
        cfg = SID.normalizeConfig(JSON.parse(b64decode(f.content)));
        cfgSha = f.sha;
        const c = await gh(`/repos/${REPO}/contents/data/catalog.json?ref=${SID.branch}`);
        catalog = JSON.parse(b64decode(c.content));
      } catch (e) {
        snack('GitHub से लोड नहीं हुआ: ' + e.message, 5000);
      }
    }
  }

  async function saveConfig(message) {
    if (!token()) { snack('पहले Settings में GitHub Token डालें'); tab = 'settings'; render(); return false; }
    const body = JSON.stringify(cfg, null, 2) + '\n';
    const put = async () => gh(`/repos/${REPO}/contents/data/config.json`, {
      method: 'PUT',
      body: { message: message || 'Admin: update store config', content: b64encode(body), sha: cfgSha || undefined, branch: SID.branch }
    });
    try {
      let res;
      try { res = await put(); }
      catch (e) {
        if (e.status === 409 || e.status === 422) {
          const f = await gh(`/repos/${REPO}/contents/data/config.json?ref=${SID.branch}`);
          cfgSha = f.sha; res = await put();
        } else throw e;
      }
      cfgSha = res.content.sha;
      setDirty(false);
      snack('सेव हो गया ✓ स्टोर पर 1–2 मिनट में दिखेगा', 4500);
      return true;
    } catch (e) {
      if (e.status === 403 || e.status === 404) {
        snack('सेव नहीं हुआ: Token में "Contents: Read and write" की अनुमति नहीं है। GitHub पर token edit करके ये अनुमति दें।', 9000);
      } else snack('सेव नहीं हुआ: ' + e.message, 6000);
      return false;
    }
  }

  function setDirty(v) {
    dirty = v;
    const bar = $('#savebar');
    if (bar) bar.classList.toggle('show', v);
  }

  function allApps() {
    return SID.merge(cfg, catalog, { includeHidden: true });
  }

  /* ---------------- login ---------------- */
  function isLoggedIn() {
    return cfg && cfg.admin && cfg.admin.passHash && localStorage.getItem(LS_SESSION) === cfg.admin.passHash;
  }

  function renderLogin() {
    root.innerHTML = `<div class="login-wrap"><form class="login-card" id="loginForm" autocomplete="on">
      <img src="assets/logo.svg" alt="">
      <h1>${esc(cfg.store.name || 'Sid Apps')} Admin</h1>
      <p>एडमिन लॉगिन करें</p>
      <div class="field"><label>Username</label><input id="lu" name="username" autocomplete="username" required></div>
      <div class="field"><label>Password</label><input id="lp" name="password" type="password" autocomplete="current-password" required></div>
      <div class="err" id="lerr"></div>
      <button class="btn block" type="submit"><span class="ms">login</span>Login</button>
      <p style="margin:16px 0 0"><a href="./" class="more-link">← स्टोर देखें</a></p>
    </form></div>`;
    $('#loginForm').onsubmit = async e => {
      e.preventDefault();
      const u = $('#lu').value.trim(), p = $('#lp').value;
      const h = await sha256((cfg.admin.salt || '') + ':' + p);
      if (u === cfg.admin.user && h === cfg.admin.passHash) {
        localStorage.setItem(LS_SESSION, h);
        await boot(true);
      } else {
        $('#lerr').textContent = 'गलत username या password';
      }
    };
  }

  /* ---------------- main shell ---------------- */
  function render() {
    const apps = allApps();
    const vis = apps.filter(a => a.visible).length;
    const ghCount = apps.filter(a => a.source === 'github').length;
    root.innerHTML = `
      <header class="adm-top">
        <a class="brand" href="./" target="_blank"><img src="assets/logo.svg" alt=""><b><span>Sid</span> Apps</b></a>
        <span class="badge-admin">ADMIN</span>
        <div class="spacer" style="flex:1"></div>
        <a class="icon-btn" href="./" target="_blank" title="स्टोर देखें"><span class="ms">open_in_new</span></a>
        <button class="icon-btn" id="logout" title="Logout"><span class="ms">logout</span></button>
      </header>
      <div class="adm">
        ${!token() ? `<div class="notice"><span class="ms">key</span><div>बदलाव सेव करने के लिए एक बार <a href="javascript:void 0" data-go="settings">GitHub Token</a> डालना होगा।</div></div>` : ''}
        <div class="stats-grid">
          <div class="stat-card"><b>${apps.length}</b><span>कुल ऐप</span></div>
          <div class="stat-card"><b style="color:var(--primary)">${vis}</b><span>स्टोर पर दिख रहे</span></div>
          <div class="stat-card"><b>${apps.length - vis}</b><span>छुपे हुए</span></div>
          <div class="stat-card"><b>${ghCount}</b><span>GitHub से</span></div>
        </div>
        <div class="seg">
          <button data-tab="apps" class="${tab === 'apps' ? 'on' : ''}"><span class="ms">apps</span>ऐप्स</button>
          <button data-tab="add" class="${tab === 'add' ? 'on' : ''}"><span class="ms">add_link</span>ऐप जोड़ें</button>
          <button data-tab="settings" class="${tab === 'settings' ? 'on' : ''}"><span class="ms">settings</span>Settings</button>
        </div>
        <div id="pane"></div>
      </div>
      <div class="savebar ${dirty ? 'show' : ''}" id="savebar">
        <span>बदलाव सेव नहीं हुए</span>
        <button class="btn ghost" id="discard">रद्द</button>
        <button class="btn" id="saveBtn"><span class="ms">cloud_upload</span>सेव करें</button>
      </div>`;
    $('#logout').onclick = () => { localStorage.removeItem(LS_SESSION); location.reload(); };
    root.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
    root.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { tab = b.dataset.go; render(); });
    $('#saveBtn').onclick = async () => {
      const b = $('#saveBtn'); b.disabled = true;
      if (await saveConfig()) render();
      b.disabled = false;
    };
    $('#discard').onclick = async () => { await loadData(); setDirty(false); render(); };
    ({ apps: paneApps, add: paneAdd, settings: paneSettings })[tab]();
  }

  /* ---------------- Apps pane ---------------- */
  function paneApps() {
    const pane = $('#pane');
    const apps = allApps().sort((a, b) => (b.isNewForAdmin && a.source === 'github' ? 1 : 0) - (a.isNewForAdmin && a.source === 'github' ? 1 : 0) || a.name.localeCompare(b.name));
    const q = query.toLowerCase();
    const list = apps.filter(a => {
      if (filter === 'visible' && !a.visible) return false;
      if (filter === 'hidden' && a.visible) return false;
      if (filter === 'github' && a.source !== 'github') return false;
      if (filter === 'link' && a.source !== 'link') return false;
      return !q || (a.name + ' ' + a.id + ' ' + a.category).toLowerCase().includes(q);
    });
    const chip = (k, l) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`;
    pane.innerHTML = `
      <div class="toolbar">
        <label class="search-big"><span class="ms" style="color:var(--text-2)">search</span><input id="aq" placeholder="ऐप खोजें" value="${esc(query)}"></label>
        <button class="icon-btn" id="syncNow" title="GitHub से अभी रिफ्रेश करें"><span class="ms">sync</span></button>
      </div>
      <div class="chips" style="padding:4px 0 8px">${chip('all', 'सभी')}${chip('visible', 'दिख रहे')}${chip('hidden', 'छुपे')}${chip('github', 'GitHub')}${chip('link', 'लिंक वाले')}</div>
      <div id="alist">${list.length ? list.map(appRow).join('') : `<div class="empty"><span class="ms">inventory_2</span><h3>कोई ऐप नहीं</h3><div>GitHub पर APK वाला release बनते ही ऐप यहाँ आ जाएगा, या "लिंक से जोड़ें" से ऐप जोड़ें।</div></div>`}</div>
      <p class="muted" style="font-size:12px;margin-top:14px">${catalog.generatedAt ? 'GitHub स्कैन: ' + new Date(catalog.generatedAt).toLocaleString('en-IN') : 'GitHub स्कैन अभी नहीं हुआ'} · हर 30 मिनट में अपने-आप स्कैन होता है</p>`;
    const aq = $('#aq');
    aq.oninput = () => { query = aq.value; const pos = aq.selectionStart; paneApps(); const n = $('#aq'); n.focus(); n.setSelectionRange(pos, pos); };
    pane.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; paneApps(); });
    pane.querySelectorAll('[data-toggle]').forEach(inp => inp.onchange = () => { setVisible(inp.dataset.toggle, inp.dataset.src, inp.checked); });
    pane.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openEditor(b.dataset.edit));
    $('#syncNow').onclick = syncNow;
  }

  function appRow(a) {
    return `<div class="app-row ${a.visible ? '' : 'hidden-app'}">
      ${SID.iconHTML(a, 'ic ic-sm')}
      <div class="meta">
        <div class="nm">${esc(a.name)} ${a.featured ? '<span class="ms fill" style="font-size:16px;color:#f9ab00;vertical-align:-3px">star</span>' : ''}</div>
        <div class="sub">
          <span class="pill-src ${a.source === 'github' ? 'gh' : 'link'}">${a.source === 'github' ? 'GitHub' : 'Link'}</span>
          ${a.source === 'github' && a.isNewForAdmin ? '<span class="pill-src new">NEW</span>' : ''}
          ${a.version ? `<span>v${esc(String(a.version).replace(/^v/i, ''))}</span>` : ''}
          <span>${esc(a.category)}</span>
          ${a.downloads ? `<span>${SID.fmtNum(a.downloads)} dl</span>` : ''}
        </div>
      </div>
      <label class="switch" title="${a.visible ? 'दिख रहा है' : 'छुपा है'}"><input type="checkbox" data-toggle="${esc(a.id)}" data-src="${a.source}" ${a.visible ? 'checked' : ''}><span></span></label>
      <button class="icon-btn" data-edit="${esc(a.id)}" title="Edit"><span class="ms">edit</span></button>
    </div>`;
  }

  function setVisible(id, src, v) {
    if (src === 'link') {
      const e = cfg.external.find(x => x.id === id);
      if (e) e.visible = v;
    } else {
      cfg.apps[id] = Object.assign({}, cfg.apps[id] || {}, { visible: v });
    }
    setDirty(true);
    snack(v ? 'ऐप स्टोर पर दिखेगा (सेव करें)' : 'ऐप छुपा दिया (सेव करें)', 1800);
    // refresh counts without losing scroll
    const y = scrollY; render(); scrollTo(0, y);
  }

  /* ---------------- Editor sheet ---------------- */
  function catOptions(cur) {
    const cats = [...new Set([...(cfg.store.categories || []), cur].filter(Boolean))];
    return cats.map(c => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
  }

  function openEditor(id) {
    const a = allApps().find(x => x.id === id);
    if (!a) return;
    const isLink = a.source === 'link';
    const raw = isLink ? cfg.external.find(x => x.id === id) : (cfg.apps[id] || {});
    const gv = k => esc(raw[k] != null ? raw[k] : '');
    const bg = document.createElement('div');
    bg.className = 'sheet-bg';
    bg.innerHTML = `<form class="sheet" id="edForm">
      <div class="grab"></div>
      <h2>${SID.iconHTML(a, 'ic ic-sm')}<span style="flex:1;min-width:0">${esc(a.name)}</span></h2>
      ${!isLink ? `<div class="ro"><b>GitHub से अपने-आप:</b> ${esc(a.fileName || '')} · v${esc(a.version || '-')} · ${SID.fmtSize(a.size)} · ${SID.fmtNum(a.downloads)} downloads<br>${esc(a.repo || '')}${a.package ? ' · ' + esc(a.package) : ''}<br><span style="font-size:12px">नीचे जो खाली छोड़ेंगे, वो GitHub की जानकारी से भरेगा।</span></div>` : ''}
      <div class="switch-row" style="padding-top:0"><div class="meta">स्टोर पर दिखाएँ<small>बंद करने पर ऐप छुप जाएगा</small></div><label class="switch"><input type="checkbox" name="visible" ${a.visible ? 'checked' : ''}><span></span></label></div>
      <div class="switch-row"><div class="meta">Featured (बैनर में दिखाएँ)<small>होम पेज के बड़े स्लाइडर में</small></div><label class="switch"><input type="checkbox" name="featured" ${a.featured ? 'checked' : ''}><span></span></label></div>
      <div style="height:12px"></div>
      <div class="field"><label>ऐप का नाम</label><input name="name" value="${gv('name')}" placeholder="${esc(a.name)}" ${isLink ? 'required' : ''}></div>
      ${isLink ? `<div class="field"><label>डाउनलोड लिंक (APK)</label><input name="downloadUrl" type="url" value="${gv('downloadUrl')}" required></div>` : ''}
      <div class="two">
        <div class="field"><label>Category</label><select name="category">${catOptions(raw.category || a.category)}</select></div>
        <div class="field"><label>${isLink ? 'Version' : 'Badge (जैसे: New)'}</label><input name="${isLink ? 'version' : 'badge'}" value="${gv(isLink ? 'version' : 'badge')}"></div>
      </div>
      ${isLink ? `<div class="two"><div class="field"><label>Size (MB)</label><input name="sizeMB" type="number" step="0.1" min="0" value="${raw.size ? (raw.size / 1048576).toFixed(1) : ''}"></div><div class="field"><label>Developer</label><input name="developer" value="${gv('developer')}" placeholder="${esc(cfg.store.developer)}"></div></div>` :
        `<div class="field"><label>Developer</label><input name="developer" value="${gv('developer')}" placeholder="${esc(cfg.store.developer)}"></div>`}
      <div class="field"><label>Icon का लिंक (image URL)</label><input name="icon" type="url" value="${gv('icon')}" placeholder="${!isLink && a.icon ? 'APK से लिया गया icon' : 'https://...png'}"></div>
      <div class="field"><label>छोटा विवरण (एक लाइन)</label><input name="short" value="${gv('short')}" maxlength="90"></div>
      <div class="field"><label>पूरा विवरण</label><textarea name="description">${gv('description')}</textarea></div>
      <div class="field"><label>Screenshots (हर लाइन में एक image लिंक)</label><textarea name="screenshots" placeholder="https://.../1.png">${esc((raw.screenshots || []).join('\n'))}</textarea></div>
      <div class="field"><label>Banner image (वैकल्पिक)</label><input name="banner" type="url" value="${gv('banner')}"></div>
      <div class="two">
        <div class="field"><label>Website</label><input name="website" type="url" value="${gv('website')}"></div>
        <div class="field"><label>Priority (बड़ा नंबर = ऊपर)</label><input name="order" type="number" value="${gv('order')}"></div>
      </div>
      ${isLink ? `<div class="field"><label>What's new</label><textarea name="whatsNew" style="min-height:60px">${gv('whatsNew')}</textarea></div>` : ''}
      <div class="actions">
        ${isLink ? '<button type="button" class="btn danger" id="edDel"><span class="ms">delete</span>हटाएँ</button>' : '<button type="button" class="btn outline" id="edReset" title="सारे बदलाव हटाकर GitHub वाली जानकारी"><span class="ms">restart_alt</span>Reset</button>'}
        <button type="button" class="btn outline" id="edCancel">रद्द</button>
        <button type="submit" class="btn"><span class="ms">check</span>ठीक है</button>
      </div>
    </form>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    bg.onclick = e => { if (e.target === bg) close(); };
    $('#edCancel').onclick = close;
    if ($('#edDel')) $('#edDel').onclick = () => {
      if (!confirm(`"${a.name}" को हटाना है?`)) return;
      cfg.external = cfg.external.filter(x => x.id !== id);
      setDirty(true); close(); render();
    };
    if ($('#edReset')) $('#edReset').onclick = () => {
      const keepVis = cfg.apps[id] && typeof cfg.apps[id].visible === 'boolean' ? { visible: cfg.apps[id].visible } : {};
      cfg.apps[id] = keepVis;
      setDirty(true); close(); render();
    };
    $('#edForm').onsubmit = e => {
      e.preventDefault();
      const f = e.target;
      const val = n => (f.elements[n] ? f.elements[n].value.trim() : '');
      const data = {
        visible: f.elements.visible.checked,
        featured: f.elements.featured.checked || undefined,
        name: val('name'), category: val('category'), developer: val('developer'),
        icon: val('icon'), short: val('short'), description: val('description'),
        banner: val('banner'), website: val('website'),
        order: val('order') ? Number(val('order')) : undefined,
        screenshots: val('screenshots').split(/\n+/).map(s => s.trim()).filter(Boolean)
      };
      if (isLink) {
        Object.assign(data, {
          downloadUrl: fixLink(val('downloadUrl')), version: val('version'), whatsNew: val('whatsNew'),
          size: val('sizeMB') ? Math.round(Number(val('sizeMB')) * 1048576) : undefined
        });
        const idx = cfg.external.findIndex(x => x.id === id);
        cfg.external[idx] = prune(Object.assign({}, cfg.external[idx], data, { id, updatedAt: cfg.external[idx].updatedAt || new Date().toISOString() }), true);
      } else {
        data.badge = val('badge');
        cfg.apps[id] = prune(data);
      }
      setDirty(true); close(); render();
      snack('बदलाव हो गया — नीचे "सेव करें" दबाएँ', 2500);
    };
  }

  function prune(o, keepEmptyName) {
    const r = {};
    Object.keys(o).forEach(k => {
      const v = o[k];
      if (v === undefined || v === '' || v === null) return;
      if (Array.isArray(v) && !v.length) return;
      r[k] = v;
    });
    return r;
  }

  /* Google Drive "view" links → direct download links */
  function fixLink(u) {
    u = String(u || '').trim();
    let m = u.match(/drive\.google\.com\/file\/d\/([\w-]+)/) || u.match(/drive\.google\.com\/open\?id=([\w-]+)/);
    if (m) return `https://drive.google.com/uc?export=download&id=${m[1]}`;
    m = u.match(/^https:\/\/(www\.)?dropbox\.com\/(.*)$/);
    if (m) return u.replace(/([?&])dl=0/, '$1dl=1');
    return u;
  }

  /* ---------------- Add pane ---------------- */
  function paneAdd() {
    const pane = $('#pane');
    pane.innerHTML = `<form class="card-box" id="addForm">
      <h3><span class="ms">add_link</span>डाउनलोड लिंक से ऐप जोड़ें</h3>
      <p class="muted" style="font-size:13px;margin:-4px 0 14px">किसी भी जगह का APK लिंक डालें — GitHub release, Google Drive, अपनी वेबसाइट, कहीं का भी।</p>
      <div class="field"><label>डाउनलोड लिंक *</label><input name="downloadUrl" id="addUrl" type="url" required placeholder="https://github.com/.../app.apk">
        <div class="hint" id="urlHint">Google Drive का "share" लिंक भी चलेगा — अपने-आप डाउनलोड लिंक बन जाएगा।</div></div>
      <div class="field"><label>ऐप का नाम *</label><input name="name" id="addName" required></div>
      <div class="two">
        <div class="field"><label>Category</label><select name="category">${catOptions('Other')}</select></div>
        <div class="field"><label>Version</label><input name="version" id="addVer" placeholder="1.0.0"></div>
      </div>
      <div class="two">
        <div class="field"><label>Size (MB)</label><input name="sizeMB" type="number" step="0.1" min="0"></div>
        <div class="field"><label>Developer</label><input name="developer" placeholder="${esc(cfg.store.developer)}"></div>
      </div>
      <div class="field"><label>Icon का लिंक</label><input name="icon" type="url" placeholder="https://...png"></div>
      <div class="field"><label>छोटा विवरण</label><input name="short" maxlength="90"></div>
      <div class="field"><label>पूरा विवरण</label><textarea name="description"></textarea></div>
      <div class="field"><label>Screenshots (हर लाइन में एक लिंक)</label><textarea name="screenshots" style="min-height:60px"></textarea></div>
      <div class="switch-row" style="border:0"><div class="meta">तुरंत स्टोर पर दिखाएँ</div><label class="switch"><input type="checkbox" name="visible" checked><span></span></label></div>
      <button class="btn block" type="submit"><span class="ms">add</span>ऐप जोड़ें</button>
    </form>`;
    const url = $('#addUrl');
    url.onchange = url.onblur = () => {
      const u = url.value.trim();
      const fixed = fixLink(u);
      if (fixed !== u) { url.value = fixed; $('#urlHint').textContent = '✓ Drive/Dropbox लिंक को डायरेक्ट डाउनलोड लिंक में बदल दिया'; }
      const m = fixed.match(/github\.com\/[^/]+\/([^/]+)\/releases\/download\/([^/]+)\/([^/?#]+)/);
      if (m) {
        if (!$('#addVer').value) $('#addVer').value = decodeURIComponent(m[2]).replace(/^[^\d]*(?=\d)/, '');
        if (!$('#addName').value) $('#addName').value = SID.prettyName(decodeURIComponent(m[3]).replace(/\.apk$/i, '').replace(/[-_.]?v?\d+(\.\d+)+.*$/i, '').replace(/[-_](release|debug|signed)$/i, '') || m[1]);
      } else if (!$('#addName').value) {
        const file = (fixed.split(/[?#]/)[0].split('/').pop() || '');
        if (/\.apk$/i.test(file)) $('#addName').value = SID.prettyName(decodeURIComponent(file).replace(/\.apk$/i, ''));
      }
    };
    $('#addForm').onsubmit = e => {
      e.preventDefault();
      const f = e.target; const v = n => f.elements[n].value.trim();
      const name = v('name');
      let id = 'link-' + (SID.slug(name) || Date.now().toString(36));
      const ids = new Set(allApps().map(a => a.id));
      let n = 2; const base = id;
      while (ids.has(id)) id = base + '-' + n++;
      cfg.external.push(prune({
        id, name, downloadUrl: fixLink(v('downloadUrl')), category: v('category'), version: v('version'),
        size: v('sizeMB') ? Math.round(Number(v('sizeMB')) * 1048576) : undefined,
        developer: v('developer'), icon: v('icon'), short: v('short'), description: v('description'),
        screenshots: v('screenshots').split(/\n+/).map(s => s.trim()).filter(Boolean),
        visible: f.elements.visible.checked, updatedAt: new Date().toISOString()
      }));
      setDirty(true);
      tab = 'apps'; filter = 'all'; render();
      snack(`"${name}" जुड़ गया — अब "सेव करें" दबाएँ`, 3500);
    };
  }

  /* ---------------- Settings pane ---------------- */
  function paneSettings() {
    const s = cfg.store;
    const pane = $('#pane');
    pane.innerHTML = `
      <div class="card-box">
        <h3><span class="ms">key</span>GitHub Token ${token() ? '<span class="pill-src" style="background:var(--primary-soft);color:var(--primary)">जुड़ा है</span>' : ''}</h3>
        <ol class="steps">
          <li>फ़ोन के ब्राउज़र में खोलें: <a class="more-link" style="margin:0" target="_blank" rel="noopener" href="https://github.com/settings/personal-access-tokens/new">github.com → New fine-grained token</a></li>
          <li>Repository access: <b>Only select repositories</b> → <code>${esc(REPO)}</code></li>
          <li>Permissions: <b>Contents</b> = Read and write, <b>Actions</b> = Read and write</li>
          <li>Generate करके token यहाँ पेस्ट करें। (यह सिर्फ़ इसी फ़ोन/ब्राउज़र में सेव रहेगा)</li>
        </ol>
        <div class="field" style="margin-top:12px"><input id="tok" type="password" placeholder="github_pat_..." value="${esc(token())}" autocomplete="off"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn small" id="tokSave"><span class="ms">save</span>Token सेव + जाँचें</button>
          ${token() ? '<button class="btn small danger" id="tokDel">Token हटाएँ</button>' : ''}
        </div>
        <div class="err" id="tokMsg" style="margin-top:8px"></div>
      </div>

      <div class="card-box">
        <h3><span class="ms">sync</span>GitHub ऐप स्कैन</h3>
        <p class="muted" style="font-size:13px;margin:-4px 0 10px">इस रेपो (<code>${esc(REPO)}</code>) के हर Release में जो भी <b>.apk</b> फ़ाइल है, वो अपने-आप स्टोर में आ जाती है। हर 30 मिनट में स्कैन होता है।</p>
        <div class="switch-row"><div class="meta">नए ऐप अपने-आप दिखाएँ<small>बंद करने पर नया ऐप तब तक छुपा रहेगा जब तक आप ON न करें</small></div><label class="switch"><input type="checkbox" id="autoShow" ${s.autoShowNew !== false ? 'checked' : ''}><span></span></label></div>
        <div class="switch-row"><div class="meta">${esc(SID.owner)} की बाकी public repos भी स्कैन करें<small>दूसरी रेपो के Release में APK हो तो वो भी आ जाएगा</small></div><label class="switch"><input type="checkbox" id="scanOther" ${s.scanOtherRepos !== false ? 'checked' : ''}><span></span></label></div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap">
          <button class="btn small outline" id="syncBtn"><span class="ms">sync</span>अभी स्कैन करें</button>
          <span class="muted" id="runStatus" style="font-size:13px"></span>
        </div>
      </div>

      <form class="card-box" id="storeForm">
        <h3><span class="ms">storefront</span>स्टोर की जानकारी</h3>
        <div class="two">
          <div class="field"><label>स्टोर का नाम</label><input name="name" value="${esc(s.name)}"></div>
          <div class="field"><label>Developer नाम</label><input name="developer" value="${esc(s.developer)}"></div>
        </div>
        <div class="field"><label>Tagline</label><input name="tagline" value="${esc(s.tagline)}"></div>
        <div class="two">
          <div class="field"><label>फ़ोन / WhatsApp</label><input name="phone" value="${esc(s.phone || '')}"></div>
          <div class="field"><label>Email</label><input name="email" value="${esc(s.email || '')}"></div>
        </div>
        <div class="field"><label>Website</label><input name="website" value="${esc(s.website || '')}"></div>
        <div class="field"><label>Categories (कॉमा से अलग)</label><input name="categories" value="${esc((s.categories || []).join(', '))}"></div>
        <button class="btn small" type="submit"><span class="ms">check</span>लागू करें</button>
      </form>

      <form class="card-box" id="passForm">
        <h3><span class="ms">lock</span>एडमिन लॉगिन बदलें</h3>
        <div class="two">
          <div class="field"><label>Username</label><input name="user" value="${esc(cfg.admin.user || 'admin')}" required autocomplete="username"></div>
          <div class="field"><label>नया Password</label><input name="pass" type="password" minlength="6" required autocomplete="new-password"></div>
        </div>
        <button class="btn small" type="submit"><span class="ms">lock_reset</span>Password बदलें</button>
        <div class="hint muted" style="font-size:12px;margin-top:8px">बदलने के बाद "सेव करें" दबाएँ। फिर नए password से लॉगिन होगा।</div>
      </form>`;

    $('#tokSave').onclick = async () => {
      const t = $('#tok').value.trim();
      const msg = $('#tokMsg');
      if (!t) { msg.textContent = 'Token खाली है'; return; }
      localStorage.setItem(LS_TOKEN, t);
      msg.style.color = 'var(--text-2)'; msg.textContent = 'जाँच रहे हैं…';
      try {
        const r = await gh(`/repos/${REPO}`);
        if (r.permissions && !r.permissions.push) throw new Error('इस token से repo में लिखने की अनुमति नहीं है');
        msg.style.color = 'var(--primary)'; msg.textContent = '✓ Token सही है';
        await loadData(); render(); snack('Token जुड़ गया ✓');
      } catch (e) {
        msg.style.color = 'var(--danger)'; msg.textContent = 'Token काम नहीं कर रहा: ' + e.message;
      }
    };
    if ($('#tokDel')) $('#tokDel').onclick = () => { localStorage.removeItem(LS_TOKEN); render(); };
    $('#autoShow').onchange = e => { cfg.store.autoShowNew = e.target.checked; setDirty(true); };
    $('#scanOther').onchange = e => { cfg.store.scanOtherRepos = e.target.checked; setDirty(true); };
    $('#syncBtn').onclick = syncNow;
    $('#storeForm').onsubmit = e => {
      e.preventDefault();
      const f = e.target; const v = n => f.elements[n].value.trim();
      Object.assign(cfg.store, {
        name: v('name') || 'Sid Apps', developer: v('developer'), tagline: v('tagline'),
        phone: v('phone'), email: v('email'), website: v('website'),
        categories: v('categories').split(',').map(x => x.trim()).filter(Boolean)
      });
      setDirty(true); snack('ठीक है — नीचे "सेव करें" दबाएँ');
    };
    $('#passForm').onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const salt = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
      const hash = await sha256(salt + ':' + f.elements.pass.value);
      cfg.admin = { user: f.elements.user.value.trim() || 'admin', salt, passHash: hash };
      localStorage.setItem(LS_SESSION, hash);
      setDirty(true); f.elements.pass.value = '';
      snack('Password बदला — अब "सेव करें" दबाएँ', 3500);
    };
    showRunStatus();
  }

  async function showRunStatus() {
    const el = $('#runStatus');
    if (!el || !token()) return;
    try {
      const r = await gh(`/repos/${REPO}/actions/workflows/${SID.workflow}/runs?per_page=1`);
      const run = r.workflow_runs && r.workflow_runs[0];
      if (!run) { el.textContent = 'अभी कोई स्कैन नहीं चला'; return; }
      const st = run.status !== 'completed' ? '⏳ चल रहा है' : (run.conclusion === 'success' ? '✓ सफल' : '✗ ' + run.conclusion);
      el.innerHTML = `पिछला स्कैन: ${st} · ${new Date(run.created_at).toLocaleString('en-IN')} · <a class="more-link" style="margin:0;font-size:13px" target="_blank" rel="noopener" href="${esc(run.html_url)}">देखें</a>`;
    } catch (e) { el.textContent = ''; }
  }

  async function syncNow() {
    if (!token()) { snack('पहले GitHub Token डालें'); tab = 'settings'; render(); return; }
    if (dirty) { if (!(await saveConfig('Admin: update store config'))) return; }
    try {
      await gh(`/repos/${REPO}/actions/workflows/${SID.workflow}/dispatches`, { method: 'POST', body: { ref: SID.branch } });
      snack('स्कैन शुरू हो गया — 1–3 मिनट में नए ऐप दिखेंगे', 5000);
      setTimeout(showRunStatus, 4000);
      pollRefresh();
    } catch (e) {
      snack(e.status === 403 ? 'स्कैन शुरू नहीं हुआ: Token में "Actions: Read and write" की अनुमति दें' : 'स्कैन शुरू नहीं हुआ: ' + e.message, 8000);
    }
  }

  let pollT;
  function pollRefresh() {
    clearTimeout(pollT);
    let n = 0;
    const tick = async () => {
      n++;
      try {
        const r = await gh(`/repos/${REPO}/actions/workflows/${SID.workflow}/runs?per_page=1`);
        const run = r.workflow_runs && r.workflow_runs[0];
        if (run && run.status === 'completed') {
          if (!dirty) { await loadData(); render(); }
          snack(run.conclusion === 'success' ? 'स्कैन पूरा ✓' : 'स्कैन में दिक्कत: ' + run.conclusion);
          return;
        }
      } catch (e) { /* ignore */ }
      if (n < 30) pollT = setTimeout(tick, 10000);
    };
    pollT = setTimeout(tick, 15000);
  }

  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------------- boot ---------------- */
  async function boot(afterLogin) {
    if (!cfg || afterLogin) await loadData();
    if (!isLoggedIn()) return renderLogin();
    render();
  }
  root.innerHTML = '<div class="empty"><span class="ms">hourglass_top</span><h3>लोड हो रहा है…</h3></div>';
  boot();
})();
