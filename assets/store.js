/* Sid Apps — store front */
(function () {
  'use strict';
  const { esc } = SID;
  const $ = s => document.querySelector(s);
  const view = $('#view');

  let CONFIG = null, APPS = [], LOADED = false;
  const AND = (window.SidAndroid && typeof window.SidAndroid.isApp === 'function') ? window.SidAndroid : null;
  if (AND) document.documentElement.classList.add('in-app');

  /* install state inside the Android app: install | update | open */
  function appState(a) {
    if (!AND || !a.package) return 'install';
    let v = '';
    try { v = AND.installedVersion(a.package) || ''; } catch (e) { v = ''; }
    if (!v) return 'install';
    const want = String(a.apkVersion || a.version || '').replace(/^v/i, '');
    return want && v !== 'installed' && v !== want ? 'update' : 'open';
  }
  const LABEL = { install: 'Install', update: 'Update', open: 'Open' };

  const CAT_ICONS = {
    education: 'school', business: 'business_center', astrology: 'auto_awesome', tools: 'build',
    finance: 'account_balance_wallet', shopping: 'shopping_bag', entertainment: 'movie', other: 'apps',
    games: 'sports_esports', game: 'sports_esports', health: 'favorite', social: 'groups', communication: 'chat',
    productivity: 'task_alt', lifestyle: 'spa', music: 'music_note', news: 'newspaper', travel: 'flight',
    food: 'restaurant', photography: 'photo_camera', kids: 'child_care', school: 'school', religion: 'temple_hindu',
    utilities: 'construction', video: 'smart_display', books: 'menu_book', sports: 'sports_cricket'
  };
  const catIcon = c => CAT_ICONS[String(c || '').toLowerCase()] || 'apps';
  const md = t => esc(t)
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener" style="color:var(--accent)">$1</a>');

  /* ---------------- data ---------------- */
  async function load() {
    renderSkeleton();
    const { config, catalog } = await SID.loadPublic();
    CONFIG = config;
    APPS = SID.merge(config, catalog);
    LOADED = true;
    const nm = (config.store.name || 'Sid Apps').trim();
    const parts = nm.split(/\s+/);
    $('.brand b').innerHTML = parts.length > 1
      ? `<span>${esc(parts[0])}</span> ${esc(parts.slice(1).join(' '))}`
      : `<span>${esc(nm)}</span>`;
    document.title = nm + (config.store.tagline ? ' – ' + config.store.tagline : '');
    route();
  }

  const byUpdated = (a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
  const byDownloads = (a, b) => (b.downloads || 0) - (a.downloads || 0) || byUpdated(a, b);
  const byOrder = (a, b) => (b.order || 0) - (a.order || 0) || (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || byUpdated(a, b);

  function categories() {
    const set = new Map();
    APPS.forEach(a => set.set(a.category, (set.get(a.category) || 0) + 1));
    return [...set.entries()].sort((a, b) => b[1] - a[1]);
  }
  const findApp = id => APPS.find(a => a.id === id);

  /* ---------------- pieces ---------------- */
  function subLine(a) {
    const bits = [];
    if (a.category) bits.push(esc(a.category));
    if (a.size) bits.push(SID.fmtSize(a.size));
    return bits.join(' <span class="dot"></span>');
  }

  function card(a) {
    return `<a class="card" href="#/app/${encodeURIComponent(a.id)}">
      ${SID.iconHTML(a, 'ic')}
      <div class="nm">${esc(a.name)}</div>
      <div class="sub">${a.size ? SID.fmtSize(a.size) : esc(a.category || '')}</div>
    </a>`;
  }

  function row(a, rank, withBtn) {
    return `<a class="row-app" href="#/app/${encodeURIComponent(a.id)}">
      ${rank ? `<span class="rank">${rank}</span>` : ''}
      ${SID.iconHTML(a, 'ic')}
      <div class="meta">
        <div class="nm">${esc(a.name)}</div>
        <div class="sub">${esc(a.developer || '')}</div>
        <div class="sub2">${subLine(a)}${a.downloads ? ` <span class="dot"></span> <span class="ms" style="font-size:14px">download</span>${SID.fmtNum(a.downloads)}` : ''}</div>
      </div>
      ${withBtn ? (() => { const st = appState(a); return `<span class="btn-get ${st}" data-dl="${esc(a.id)}">${LABEL[st]}</span>`; })() : ''}
    </a>`;
  }

  function section(title, inner, link) {
    return `<section class="section">
      <div class="section-head"><h2>${esc(title)}</h2>${link ? `<a href="${link}" aria-label="More"><span class="ms">arrow_forward</span></a>` : ''}</div>
      ${inner}
    </section>`;
  }

  function featureCard(a) {
    const h = SID.hue(a.name || a.id);
    const bg = a.banner
      ? `background:url('${esc(a.banner)}') center/cover`
      : `background:linear-gradient(135deg,hsl(${h},65%,45%),hsl(${(h + 55) % 360},70%,35%))`;
    return `<a class="feature" href="#/app/${encodeURIComponent(a.id)}">
      <div class="bg" style="${bg}"></div>
      <span class="tag">${a.featured ? 'Featured' : 'New update'}</span>
      ${a.banner ? '' : SID.iconHTML(a, 'ic big')}
      <div class="row">
        ${SID.iconHTML(a, 'ic ic-sm')}
        <div style="min-width:0"><h3>${esc(a.name)}</h3><p>${esc(a.short || a.category || '')}</p></div>
        <span class="get" data-dl="${esc(a.id)}">${LABEL[appState(a)]}</span>
      </div>
    </a>`;
  }

  function emptyState(title, msg) {
    return `<div class="empty view-enter"><span class="ms">storefront</span><h3>${esc(title)}</h3><div>${msg}</div></div>`;
  }

  /* ---------------- pages ---------------- */
  function pageHome() {
    if (!APPS.length) {
      return emptyState('अभी कोई ऐप नहीं है', 'जैसे ही GitHub पर नया ऐप (APK) बनेगा या एडमिन लिंक जोड़ेगा, यहाँ दिखने लगेगा।');
    }
    const ordered = [...APPS].sort(byOrder);
    let featured = ordered.filter(a => a.featured);
    if (!featured.length) featured = [...APPS].sort(byUpdated).slice(0, 4);
    const cats = categories();
    let html = '';
    const self = findApp('sidapps');
    if (!AND && self && /Android/i.test(navigator.userAgent) && !sessionStorage.getItem('hideGetApp')) {
      html += `<div class="get-app">${SID.iconHTML(self, 'ic ic-sm')}<div class="meta"><b>${esc(self.name)} ऐप</b><span>ऐप से एक टैप में इंस्टॉल और अपडेट</span></div>
        <button class="btn-get" data-dl="sidapps">Install</button><button class="icon-btn" id="hideGetApp" aria-label="Close"><span class="ms">close</span></button></div>`;
    }
    html += `<div class="chips">${cats.map(([c]) => `<a class="chip" href="#/category/${encodeURIComponent(c)}"><span class="ms">${catIcon(c)}</span>${esc(c)}</a>`).join('')}</div>`;
    html += `<div class="carousel">${featured.map(featureCard).join('')}</div>`;
    html += section('Recommended for you', `<div class="hscroll">${ordered.slice(0, 15).map(card).join('')}</div>`, '#/top');
    const newest = [...APPS].sort(byUpdated);
    html += section('New & updated apps', `<div class="grid-list">${newest.slice(0, 12).map(a => row(a, 0, false)).join('')}</div>`, '#/new');
    const top = [...APPS].sort(byDownloads);
    html += section('Top downloads', `<div class="grid-list">${top.slice(0, 12).map((a, i) => row(a, i + 1, false)).join('')}</div>`, '#/top');
    cats.forEach(([c]) => {
      const list = ordered.filter(a => a.category === c);
      if (list.length) html += section(c, `<div class="hscroll">${list.map(card).join('')}</div>`, '#/category/' + encodeURIComponent(c));
    });
    return `<div class="view-enter">${html}</div>`;
  }

  function pageList(title, list, ranked) {
    if (!list.length) return emptyState('कोई ऐप नहीं मिला', 'यहाँ अभी कोई ऐप नहीं है।');
    return `<div class="view-enter"><h1 class="page-title">${esc(title)}</h1>
      <div class="list">${list.map((a, i) => row(a, ranked ? i + 1 : 0, true)).join('')}</div></div>`;
  }

  function pageTop() {
    const tops = [...APPS].sort(byDownloads);
    return `<div class="view-enter"><h1 class="page-title">Top charts</h1>
      <div class="chips"><a class="chip on" href="#/top">Top downloads</a><a class="chip" href="#/new">New & updated</a></div>
      <div class="list">${tops.map((a, i) => row(a, i + 1, true)).join('') || emptyState('कोई ऐप नहीं', '')}</div></div>`;
  }

  function pageNew() {
    const list = [...APPS].sort(byUpdated);
    return `<div class="view-enter"><h1 class="page-title">New & updated</h1>
      <div class="chips"><a class="chip" href="#/top">Top downloads</a><a class="chip on" href="#/new">New & updated</a></div>
      <div class="list">${list.map(a => row(a, 0, true)).join('') || emptyState('कोई ऐप नहीं', '')}</div></div>`;
  }

  function pageCategories() {
    const counts = new Map(categories());
    const all = [...new Set([...(CONFIG.store.categories || []), ...counts.keys()])].filter(c => counts.get(c));
    if (!all.length) return emptyState('कोई कैटेगरी नहीं', '');
    return `<div class="view-enter"><h1 class="page-title">Categories</h1>
      <div class="cat-grid">${all.map(c => {
        const h = SID.hue(c);
        return `<a class="cat" href="#/category/${encodeURIComponent(c)}">
          <span class="ms fill" style="background:hsl(${h},60%,48%)">${catIcon(c)}</span>
          <div>${esc(c)}<small>${counts.get(c)} app${counts.get(c) > 1 ? 's' : ''}</small></div></a>`;
      }).join('')}</div></div>`;
  }

  function pageSearch(q) {
    setTimeout(() => {
      const inp = $('#bigSearch');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
        inp.oninput = () => {
          history.replaceState(null, '', '#/search?q=' + encodeURIComponent(inp.value));
          $('#results').innerHTML = searchResults(inp.value);
        };
      }
    }, 30);
    return `<div class="view-enter search-page">
      <div class="search-big">
        <a class="icon-btn" href="#/" aria-label="Back"><span class="ms">arrow_back</span></a>
        <input id="bigSearch" type="search" placeholder="Search for apps" value="${esc(q)}" autocomplete="off">
      </div>
      <div id="results" class="list" style="margin:8px -16px 0">${searchResults(q)}</div>
    </div>`;
  }

  function searchResults(q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) {
      const list = [...APPS].sort(byDownloads).slice(0, 8);
      return list.length ? `<div class="muted" style="padding:10px 16px;font-size:13px">Popular apps</div>${list.map(a => row(a, 0, true)).join('')}` : '';
    }
    const scored = APPS.map(a => {
      const n = (a.name || '').toLowerCase();
      let s = 0;
      if (n.startsWith(q)) s = 100; else if (n.includes(q)) s = 60;
      const hay = [a.category, a.developer, a.short, a.description, a.id].join(' ').toLowerCase();
      if (hay.includes(q)) s += 20;
      return [s, a];
    }).filter(x => x[0] > 0).sort((x, y) => y[0] - x[0]).map(x => x[1]);
    if (!scored.length) return `<div class="empty"><span class="ms">search_off</span><h3>"${esc(q)}" नहीं मिला</h3><div>दूसरा नाम लिखकर देखें</div></div>`;
    return scored.map(a => row(a, 0, true)).join('');
  }

  function pageApp(id) {
    const a = findApp(id);
    if (!a) return emptyState('ऐप नहीं मिला', 'यह ऐप हटाया गया है या छुपा दिया गया है। <br><br><a class="more-link" href="#/">← स्टोर पर जाएँ</a>');
    document.title = a.name + ' – ' + (CONFIG.store.name || 'Sid Apps');
    const stats = [];
    if (a.downloads) stats.push(`<div class="stat"><b>${SID.fmtNum(a.downloads)}</b><span>Downloads</span></div>`);
    if (a.size) stats.push(`<div class="stat"><b><span class="ms" style="font-size:18px">download</span>${SID.fmtSize(a.size)}</b><span>Size</span></div>`);
    stats.push(`<div class="stat"><b><span class="ms" style="font-size:18px">${catIcon(a.category)}</span></b><span>${esc(a.category)}</span></div>`);
    if (a.version) stats.push(`<div class="stat"><b>${esc(a.version)}</b><span>Version</span></div>`);
    if (a.updatedAt) stats.push(`<div class="stat"><b><span class="ms" style="font-size:18px">update</span></b><span>${SID.fmtDate(a.updatedAt)}</span></div>`);

    const desc = a.description || a.short || '';
    const similar = APPS.filter(x => x.id !== a.id && x.category === a.category).concat(APPS.filter(x => x.id !== a.id && x.category !== a.category)).slice(0, 12);

    const info = [];
    if (a.version) info.push(['Version', esc(a.version)]);
    if (a.updatedAt) info.push(['Updated on', SID.fmtDate(a.updatedAt)]);
    if (a.downloads) info.push(['Downloads', SID.fmtNum(a.downloads) + ' downloads']);
    if (a.size) info.push(['Download size', SID.fmtSize(a.size)]);
    info.push(['Offered by', esc(a.developer)]);
    if (a.package) info.push(['Package', esc(a.package)]);
    if (a.minAndroid) info.push(['Requires Android', esc(a.minAndroid)]);
    if (a.website) info.push(['Website', `<a href="${esc(a.website)}" target="_blank" rel="noopener">${esc(a.website.replace(/^https?:\/\//, ''))}</a>`]);
    if (a.releaseUrl) info.push(['Source', `<a href="${esc(a.releaseUrl)}" target="_blank" rel="noopener">GitHub release</a>`]);

    const s = CONFIG.store;
    return `<div class="detail view-enter">
      <div class="d-head">
        ${SID.iconHTML(a, 'ic ic-xl')}
        <div style="min-width:0">
          <h1>${esc(a.name)}</h1>
          <div class="dev">${esc(a.developer)}</div>
          <div class="small">${a.badge ? esc(a.badge) + ' · ' : ''}${a.prerelease ? 'Beta · ' : ''}Android app</div>
        </div>
      </div>
      <div class="stats">${stats.join('')}</div>
      <div class="install-row">${installButtons(a)}
        <button class="btn-round" id="shareApp" aria-label="Share"><span class="ms">share</span></button>
      </div>
      ${appState(a) === 'install' ? `<div class="install-note"><span class="ms">info</span><span>${AND ? 'डाउनलोड पूरा होते ही इंस्टॉल अपने-आप खुलेगा।' : 'APK डाउनलोड होगा। खोलते समय "Install unknown apps" की अनुमति दें।'}</span></div>` : ''}
      ${a.screenshots.length ? `<div class="shots">${a.screenshots.map(u => `<img src="${esc(u)}" alt="" loading="lazy" data-zoom>`).join('')}</div>` : ''}
      <div class="block">
        <div class="block-h"><h2>About this app</h2></div>
        ${a.short ? `<p style="color:var(--text);margin-bottom:8px">${esc(a.short)}</p>` : ''}
        ${desc && desc !== a.short ? `<div class="txt clamp" id="descTxt">${md(desc)}</div><a class="more-link" href="javascript:void 0" id="moreDesc">और पढ़ें</a>` : (!a.short ? `<p>${esc(a.name)} – ${esc(a.developer)} का Android ऐप।</p>` : '')}
        <div class="tagline"><a class="chip" href="#/category/${encodeURIComponent(a.category)}"><span class="ms">${catIcon(a.category)}</span>${esc(a.category)}</a></div>
      </div>
      ${a.whatsNew ? `<div class="block"><div class="block-h"><h2>What's new</h2></div><div class="txt clamp" id="newTxt">${md(a.whatsNew)}</div></div>` : ''}
      <div class="safety"><span class="ms fill">verified_user</span><div><b style="color:var(--text)">${esc(a.developer)}</b> द्वारा प्रकाशित। ${a.source === 'github' ? 'GitHub release से सीधे डाउनलोड।' : 'डेवलपर के लिंक से डाउनलोड।'}</div></div>
      <div class="block"><div class="block-h"><h2>App info</h2></div>
        <div class="info-table">${info.map(([k, v]) => `<div><b>${k}</b><span>${v}</span></div>`).join('')}</div>
      </div>
      ${(s.phone || s.email) ? `<div class="block"><div class="block-h"><h2>Developer contact</h2></div>
        <div class="list" style="margin:0 -16px">
          ${s.phone ? `<a class="row-app" href="tel:${esc(s.phone)}"><span class="ms" style="color:var(--text-2)">call</span><div class="meta"><div class="nm">Phone</div><div class="sub">${esc(s.phone)}</div></div></a>` : ''}
          ${s.phone ? `<a class="row-app" href="https://wa.me/91${esc(String(s.phone).replace(/\D/g, '').slice(-10))}" target="_blank" rel="noopener"><span class="ms" style="color:var(--text-2)">chat</span><div class="meta"><div class="nm">WhatsApp</div><div class="sub">Chat with developer</div></div></a>` : ''}
          ${s.email ? `<a class="row-app" href="mailto:${esc(s.email)}"><span class="ms" style="color:var(--text-2)">mail</span><div class="meta"><div class="nm">Email</div><div class="sub">${esc(s.email)}</div></div></a>` : ''}
        </div></div>` : ''}
      ${similar.length ? section('Similar apps', `<div class="hscroll">${similar.map(card).join('')}</div>`) : ''}
    </div>`;
  }

  function installButtons(a) {
    if (!a.downloadUrl && appState(a) !== 'open') return `<span class="btn-install disabled">Coming soon</span>`;
    const st = appState(a);
    if (AND) {
      if (st === 'install') return `<button class="btn-install" data-dl="${esc(a.id)}"><span class="ms">download</span>Install</button>`;
      const uninstall = a.package === 'com.sidtech366.sidapps' ? '' : `<button class="btn-install outline" data-uninstall="${esc(a.package)}">Uninstall</button>`;
      return uninstall + `<button class="btn-install" data-dl="${esc(a.id)}">${LABEL[st]}</button>`;
    }
    return `<a class="btn-install" href="${esc(a.downloadUrl)}" data-install="${esc(a.id)}" rel="noopener"><span class="ms">download</span>Install</a>`;
  }

  function renderSkeleton() {
    const cards = Array.from({ length: 6 }, () => `<div class="card"><div class="sk" style="width:104px;height:104px;border-radius:22px"></div><div class="sk" style="height:12px;margin-top:10px;width:80%"></div></div>`).join('');
    view.innerHTML = `<div class="carousel"><div class="feature sk"></div><div class="feature sk"></div></div>
      <div class="section"><div class="section-head"><div class="sk" style="height:18px;width:180px"></div></div><div class="hscroll">${cards}</div></div>
      <div class="section"><div class="section-head"><div class="sk" style="height:18px;width:140px"></div></div><div class="hscroll">${cards}</div></div>`;
  }

  /* ---------------- router ---------------- */
  function route() {
    if (!LOADED) return;
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const [path, qs] = h.split('?');
    const parts = path.split('/');
    let tab = 'home', html;
    document.title = CONFIG.store.name || 'Sid Apps';
    switch (parts[0]) {
      case '': html = pageHome(); break;
      case 'top': tab = 'top'; html = pageTop(); break;
      case 'new': tab = 'new'; html = pageNew(); break;
      case 'categories': tab = 'categories'; html = pageCategories(); break;
      case 'category': {
        tab = 'categories';
        const c = parts.slice(1).join('/');
        html = pageList(c, APPS.filter(a => a.category === c).sort(byOrder));
        break;
      }
      case 'search': tab = 'search'; html = pageSearch(new URLSearchParams(qs || '').get('q') || ''); break;
      case 'app': tab = 'app'; html = pageApp(parts.slice(1).join('/')); break;
      default: html = pageHome();
    }
    view.innerHTML = html;
    window.scrollTo(0, 0);
    document.querySelectorAll('[data-tab]').forEach(el => el.classList.toggle('on', el.dataset.tab === tab || (tab === 'new' && el.dataset.tab === 'top' && el.closest('.bottom-nav'))));
    wire();
  }

  function wire() {
    const more = $('#moreDesc');
    if (more) more.onclick = () => {
      const t = $('#descTxt'); const open = t.classList.toggle('clamp');
      more.textContent = open ? 'और पढ़ें' : 'कम दिखाएँ';
    };
    const nt = $('#newTxt');
    if (nt) nt.onclick = () => nt.classList.toggle('clamp');
    const hg = $('#hideGetApp');
    if (hg) hg.onclick = () => { sessionStorage.setItem('hideGetApp', '1'); hg.parentElement.remove(); };
    const sh = $('#shareApp');
    if (sh) sh.onclick = () => {
      const id = decodeURIComponent(location.hash.replace(/^#\/app\//, ''));
      const a = findApp(id);
      if (a) shareAppFile(a); else share(document.title, location.href);
    };
  }

  /* quick-install buttons inside cards/rows */
  document.addEventListener('click', e => {
    const dl = e.target.closest('[data-dl]');
    if (dl) {
      e.preventDefault(); e.stopPropagation();
      const a = findApp(dl.dataset.dl);
      if (!a) return;
      if (appState(a) === 'open') { try { AND.open(a.package); } catch (err) { /* ignore */ } return; }
      if (a.downloadUrl) { startDownload(a); } else location.hash = '#/app/' + encodeURIComponent(dl.dataset.dl);
      return;
    }
    const un = e.target.closest('[data-uninstall]');
    if (un && AND) { AND.uninstall(un.dataset.uninstall); return; }
    const ins = e.target.closest('[data-install]');
    if (ins) { snack('डाउनलोड शुरू हो रहा है…'); }
    const z = e.target.closest('[data-zoom]');
    if (z) {
      const lb = document.createElement('div');
      lb.className = 'lightbox';
      lb.innerHTML = `<img src="${esc(z.src)}" alt="">`;
      lb.onclick = () => lb.remove();
      document.body.appendChild(lb);
    }
  });

  function startDownload(a) {
    if (AND) { AND.download(a.downloadUrl, a.name); return; }
    snack(`${a.name} डाउनलोड हो रहा है…`);
    const link = document.createElement('a');
    link.href = a.downloadUrl; link.rel = 'noopener';
    document.body.appendChild(link); link.click(); link.remove();
  }

  let snackT;
  function snack(msg) {
    const s = $('#snack');
    s.textContent = msg; s.classList.add('show');
    clearTimeout(snackT); snackT = setTimeout(() => s.classList.remove('show'), 2800);
  }

  /* share the app itself: APK file inside the Android app, download link in a browser */
  function shareAppFile(a) {
    if (AND && typeof AND.shareApk === 'function') {
      AND.shareApk(a.package || '', a.downloadUrl || '', a.name);
      return;
    }
    if (AND) { AND.share(a.name + ' ऐप डाउनलोड करें', a.downloadUrl || location.href); return; }
    const page = location.origin + location.pathname + '#/app/' + encodeURIComponent(a.id);
    const text = `${a.name} ऐप डाउनलोड करें:\n${a.downloadUrl || page}\n\nऔर ऐप्स: ${location.origin + location.pathname}`;
    if (navigator.share) { navigator.share({ title: a.name, text }).catch(() => {}); return; }
    navigator.clipboard.writeText(text).then(() => snack('डाउनलोड लिंक कॉपी हो गया'), () => {});
  }

  async function share(title, url) {
    if (AND) { AND.share(title, url); return; }
    try {
      if (navigator.share) { await navigator.share({ title, url }); return; }
      await navigator.clipboard.writeText(url); snack('लिंक कॉपी हो गया');
    } catch (e) { /* cancelled */ }
  }

  /* top search box (desktop) */
  const ts = $('#topSearch');
  ts.addEventListener('keydown', e => { if (e.key === 'Enter') location.hash = '#/search?q=' + encodeURIComponent(ts.value); });
  ts.addEventListener('input', () => { if (ts.value.length > 1 && !location.hash.startsWith('#/search')) location.hash = '#/search?q=' + encodeURIComponent(ts.value); });
  try { if (localStorage.getItem('sidapps_session')) $('#loginLbl').textContent = 'Admin'; } catch (e) { /* ignore */ }
  $('#shareStore').onclick = () => {
    const self = LOADED && findApp('sidapps');
    if (self) shareAppFile(self);
    else share(CONFIG ? CONFIG.store.name : 'Sid Apps', location.origin + location.pathname);
  };
  addEventListener('scroll', () => $('#topbar').classList.toggle('scrolled', scrollY > 4), { passive: true });
  addEventListener('hashchange', route);
  window.sidRefresh = () => {
    if (!LOADED || document.activeElement && document.activeElement.id === 'bigSearch') return;
    const y = scrollY; route(); scrollTo(0, y);
  };
  load();
})();
