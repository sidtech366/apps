/* Sid Apps — shared helpers (store + admin) */
(function (g) {
  'use strict';

  const SID = {
    owner: 'sidtech366',
    repo: 'apps',
    branch: 'main',
    workflow: 'sync-apps.yml',

    async fetchJSON(url, fallback) {
      try {
        const r = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status);
        return await r.json();
      } catch (e) {
        return fallback;
      }
    },

    async loadPublic() {
      const [config, catalog] = await Promise.all([
        SID.fetchJSON('data/config.json', {}),
        SID.fetchJSON('data/catalog.json', { apps: [] })
      ]);
      return { config: SID.normalizeConfig(config), catalog: catalog || { apps: [] } };
    },

    normalizeConfig(c) {
      c = c || {};
      c.store = Object.assign({
        name: 'Sid Apps', tagline: '', developer: 'SidTech 366',
        autoShowNew: true, scanOtherRepos: true,
        categories: ['Education', 'Business', 'Tools', 'Other']
      }, c.store || {});
      c.apps = c.apps || {};
      c.external = Array.isArray(c.external) ? c.external : [];
      c.admin = c.admin || {};
      return c;
    },

    /* Merge auto-found GitHub apps + link apps + admin overrides */
    merge(config, catalog, opts) {
      opts = opts || {};
      const out = [];
      const store = config.store;
      (catalog.apps || []).forEach(a => {
        const o = clean(config.apps[a.id] || {});
        const m = Object.assign({}, a, o);
        m.source = 'github';
        m.visible = typeof o.visible === 'boolean' ? o.visible : store.autoShowNew !== false;
        m.isNewForAdmin = !(a.id in config.apps);
        if (!m.developer) m.developer = store.developer;
        if (!m.category) m.category = 'Other';
        out.push(m);
      });
      config.external.forEach(e => {
        const m = Object.assign({}, e);
        m.source = 'link';
        m.visible = e.visible !== false;
        if (!m.developer) m.developer = store.developer;
        if (!m.category) m.category = 'Other';
        out.push(m);
      });
      out.forEach(m => {
        if (!m.name) m.name = SID.prettyName(m.id);
        m.screenshots = Array.isArray(m.screenshots) ? m.screenshots.filter(Boolean) : [];
        m.order = Number(m.order) || 0;
      });
      return opts.includeHidden ? out : out.filter(m => m.visible);
    },

    prettyName(id) {
      return String(id || 'App').split(/[-_]+/).filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    },

    hue(str) {
      let h = 0;
      for (const ch of String(str)) h = (h * 31 + ch.codePointAt(0)) % 360;
      return h;
    },

    iconHTML(app, cls) {
      const name = esc(app.name || app.id || '?');
      if (app.icon) {
        return `<img class="${cls || 'ic'}" src="${esc(app.icon)}" alt="${name}" loading="lazy" onerror="this.outerHTML=SID.letterIcon(${jsStr(app.name || app.id)}, ${jsStr(cls || 'ic')})">`;
      }
      return SID.letterIcon(app.name || app.id, cls);
    },

    letterIcon(name, cls) {
      const h = SID.hue(name || '?');
      const letter = Array.from(String(name || '?').trim())[0] || '?';
      return `<div class="${cls || 'ic'} ic-letter" style="background:linear-gradient(135deg,hsl(${h},70%,52%),hsl(${(h + 40) % 360},75%,42%))"><span>${esc(letter.toUpperCase())}</span></div>`;
    },

    fmtSize(b) {
      b = Number(b);
      if (!b) return '';
      if (b < 1024 * 1024) return Math.max(1, Math.round(b / 1024)) + ' KB';
      const mb = b / 1048576;
      return (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + ' MB';
    },

    fmtNum(n) {
      n = Number(n) || 0;
      if (n < 10) return n ? n + '+' : '0';
      const steps = [[1e7, 'Cr'], [1e5, 'L'], [1e3, 'K']];
      for (const [v, s] of steps) if (n >= v) return (Math.floor(n / v * 10) / 10).toString().replace(/\.0$/, '') + s + '+';
      const p = Math.pow(10, Math.floor(Math.log10(n)));
      return Math.floor(n / p) * p + '+';
    },

    fmtDate(d) {
      if (!d) return '';
      const x = new Date(d);
      if (isNaN(x)) return String(d);
      return x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    },

    slug(s) {
      return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    },

    esc
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function jsStr(s) {
    return esc(JSON.stringify(String(s == null ? '' : s)));
  }
  function clean(o) {
    const r = {};
    Object.keys(o).forEach(k => {
      const v = o[k];
      if (v === '' || v == null) return;
      if (Array.isArray(v) && !v.length) return;
      r[k] = v;
    });
    return r;
  }

  g.SID = SID;
})(window);
