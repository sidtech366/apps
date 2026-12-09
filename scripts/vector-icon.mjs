/*
 * Render an Android XML launcher icon (adaptive-icon / vector / layer-list / inset / bitmap)
 * from a compiled APK into an SVG string, using `aapt dump xmltree` and `aapt dump --values resources`.
 */
import { execFileSync } from 'node:child_process';

export function renderXmlIcon(aapt, apk, entry, log = () => {}) {
  const run = args => {
    try { return execFileSync(aapt, args, { maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); }
    catch (e) { return e.stdout ? e.stdout.toString() : ''; }
  };
  const unzipBuf = p => {
    try { return execFileSync('unzip', ['-p', apk, p], { maxBuffer: 32 * 1024 * 1024 }); } catch { return null; }
  };

  /* ---- resource table ---- */
  const table = new Map();
  {
    let cur = null;
    for (const line of run(['dump', '--values', 'resources', apk]).split('\n')) {
      const m = line.match(/resource (0x[0-9a-f]+) ([^:\s]+):([\w.$-]+)\/([^:]+): t=(0x[0-9a-f]+) d=(0x[0-9a-f]+)/i);
      if (m) {
        const id = m[1].toLowerCase();
        const e = table.get(id) || { id, type: m[3], name: m[4], files: [], colors: [], refs: [], dims: [] };
        table.set(id, e);
        const t = parseInt(m[5], 16), d = parseInt(m[6], 16) >>> 0;
        if (t >= 0x1c && t <= 0x1f) e.colors.push(d);
        else if (t === 0x01) e.refs.push('0x' + d.toString(16).padStart(8, '0'));
        else if (t === 0x05) e.dims.push(complexToFloat(d));
        cur = e;
        continue;
      }
      const s = line.match(/^\s*\((string\d*)\) "(.*)"\s*$/);
      if (s && cur) { if (/^res\//.test(s[2])) cur.files.push(s[2]); cur = null; }
    }
  }

  const trees = new Map();
  const tree = file => {
    if (!trees.has(file)) trees.set(file, parseXmlTree(run(['dump', 'xmltree', apk, file])));
    return trees.get(file);
  };

  let uid = 0;
  const nid = p => `${p}${++uid}`;

  /* ---- value helpers ---- */
  function resolveColor(v, depth = 0) {
    if (v == null || depth > 6) return null;
    if (typeof v === 'object' && 'color' in v) return { css: argbCss(v.color), op: ((v.color >>> 24) & 255) / 255 };
    if (typeof v === 'object' && v.ref) {
      const e = table.get(v.ref);
      if (!e) return null;
      if (e.colors.length) return { css: argbCss(e.colors[0]), op: ((e.colors[0] >>> 24) & 255) / 255 };
      if (e.refs.length) return resolveColor({ ref: e.refs[0] }, depth + 1);
      const f = pickFile(e.files);
      if (f && /\.xml$/.test(f)) {
        const t = tree(f);
        if (!t) return null;
        if (t.tag === 'gradient') return { gradient: t };
        if (t.tag === 'selector') {
          const item = t.children.find(c => c.tag === 'item' && c.attrs.color != null);
          if (item) return resolveColor(item.attrs.color, depth + 1);
        }
      }
    }
    return null;
  }
  const num = (v, d) => {
    if (typeof v === 'number') return v;
    if (v && typeof v === 'object' && v.ref) { const e = table.get(v.ref); if (e && e.dims.length) return e.dims[0]; }
    return d;
  };

  function gradientDef(g) {
    const a = g.attrs;
    const id = nid('g');
    const stops = [];
    const items = g.children.filter(c => c.tag === 'item');
    if (items.length) {
      items.forEach(it => { const c = resolveColor(it.attrs.color); if (c && c.css) stops.push([num(it.attrs.offset, 0), c]); });
    } else {
      const sc = resolveColor(a.startColor), cc = resolveColor(a.centerColor), ec = resolveColor(a.endColor);
      if (sc) stops.push([0, sc]);
      if (cc) stops.push([0.5, cc]);
      if (ec) stops.push([1, ec]);
    }
    const st = stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c.css}" stop-opacity="${round(c.op)}"/>`).join('');
    const type = num(a.type, 0);
    if (type === 1) {
      return { id, def: `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(a.centerX, 0)}" cy="${num(a.centerY, 0)}" r="${num(a.gradientRadius, 1)}">${st}</radialGradient>` };
    }
    let x1 = num(a.startX, 0), y1 = num(a.startY, 0), x2 = num(a.endX, 0), y2 = num(a.endY, 0);
    if (type === 2) { const cx = num(a.centerX, 0), cy = num(a.centerY, 0); x1 = cx - 50; y1 = cy; x2 = cx + 50; y2 = cy; }
    return { id, def: `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${st}</linearGradient>` };
  }

  function paint(v, alpha) {
    const c = resolveColor(v);
    if (!c) return { attr: 'none', defs: '' };
    if (c.gradient) { const g = gradientDef(c.gradient); return { attr: `url(#${g.id})`, defs: g.def, op: alpha }; }
    return { attr: c.css, defs: '', op: round(c.op * (alpha == null ? 1 : alpha)) };
  }

  /* ---- vector ---- */
  function vecChildren(children) {
    let out = '', open = 0;
    for (const n of children) {
      if (n.tag === 'clip-path') {
        const id = nid('c');
        out += `<defs><clipPath id="${id}"><path d="${escAttr(n.attrs.pathData || '')}"/></clipPath></defs><g clip-path="url(#${id})">`;
        open++;
      } else out += vecNode(n);
    }
    return out + '</g>'.repeat(open);
  }
  function vecNode(n) {
    const a = n.attrs;
    if (n.tag === 'group') {
      const px = num(a.pivotX, 0), py = num(a.pivotY, 0);
      const tx = num(a.translateX, 0), ty = num(a.translateY, 0);
      const sx = num(a.scaleX, 1), sy = num(a.scaleY, 1), r = num(a.rotation, 0);
      const tf = `translate(${round(tx + px)} ${round(ty + py)}) rotate(${round(r)}) scale(${round(sx)} ${round(sy)}) translate(${round(-px)} ${round(-py)})`;
      return `<g transform="${tf}">${vecChildren(n.children)}</g>`;
    }
    if (n.tag === 'path') {
      if (!a.pathData) return '';
      const f = paint(a.fillColor, num(a.fillAlpha, 1));
      const s = paint(a.strokeColor, num(a.strokeAlpha, 1));
      const sw = num(a.strokeWidth, 0);
      let attrs = `d="${escAttr(a.pathData)}" fill="${f.attr}"`;
      if (f.attr !== 'none' && f.op != null && f.op < 1) attrs += ` fill-opacity="${f.op}"`;
      if (num(a.fillType, 0) === 1) attrs += ' fill-rule="evenodd"';
      if (s.attr !== 'none' && sw > 0) {
        attrs += ` stroke="${s.attr}" stroke-width="${sw}"`;
        if (s.op != null && s.op < 1) attrs += ` stroke-opacity="${s.op}"`;
        attrs += ` stroke-linecap="${['butt', 'round', 'square'][num(a.strokeLineCap, 0)] || 'butt'}"`;
        attrs += ` stroke-linejoin="${['miter', 'round', 'bevel'][num(a.strokeLineJoin, 0)] || 'miter'}"`;
      }
      return f.defs + s.defs + `<path ${attrs}/>`;
    }
    return '';
  }

  /* ---- generic drawable → svg fragment in a w×h box ---- */
  function drawableRef(v, w, h, depth) {
    if (depth > 6 || v == null) return '';
    if (typeof v === 'object' && 'color' in v) return `<rect width="${w}" height="${h}" fill="${argbCss(v.color)}" fill-opacity="${round(((v.color >>> 24) & 255) / 255)}"/>`;
    if (typeof v !== 'object' || !v.ref) return '';
    const e = table.get(v.ref);
    if (!e) return '';
    if (e.colors.length) return drawableRef({ color: e.colors[0] }, w, h, depth + 1);
    if (e.refs.length) return drawableRef({ ref: e.refs[0] }, w, h, depth + 1);
    const f = pickFile(e.files);
    return f ? drawableFile(f, w, h, depth + 1) : '';
  }
  function drawableFile(f, w, h, depth) {
    if (/\.(png|webp|jpg)$/i.test(f)) {
      const buf = unzipBuf(f);
      if (!buf) return '';
      const mime = /\.webp$/i.test(f) ? 'image/webp' : /\.jpg$/i.test(f) ? 'image/jpeg' : 'image/png';
      return `<image width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" href="data:${mime};base64,${buf.toString('base64')}"/>`;
    }
    const t = tree(f);
    return t ? drawableNode(t, w, h, depth) : '';
  }
  function drawableNode(n, w, h, depth) {
    if (depth > 8 || !n) return '';
    const a = n.attrs;
    switch (n.tag) {
      case 'vector': {
        const vw = num(a.viewportWidth, 24), vh = num(a.viewportHeight, 24);
        const op = num(a.alpha, 1);
        return `<svg width="${w}" height="${h}" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="none"${op < 1 ? ` opacity="${op}"` : ''}>${vecChildren(n.children)}</svg>`;
      }
      case 'inset': {
        const ins = k => { const v = a[k] != null ? a[k] : a.inset; if (v && typeof v === 'object' && 'fraction' in v) return v.fraction * (k === 'insetLeft' || k === 'insetRight' ? w : h); return num(v, 0); };
        const l = ins('insetLeft'), t = ins('insetTop'), r = ins('insetRight'), b = ins('insetBottom');
        const inner = a.drawable ? drawableRef(a.drawable, w - l - r, h - t - b, depth) : (n.children[0] ? drawableNode(n.children[0], w - l - r, h - t - b, depth + 1) : '');
        return `<g transform="translate(${round(l)} ${round(t)})">${inner}</g>`;
      }
      case 'layer-list':
        return n.children.filter(c => c.tag === 'item').map(it => {
          const ia = it.attrs;
          const l = num(ia.left, 0), t = num(ia.top, 0), r = num(ia.right, 0), b = num(ia.bottom, 0);
          const inner = ia.drawable ? drawableRef(ia.drawable, w - l - r, h - t - b, depth) : (it.children[0] ? drawableNode(it.children[0], w - l - r, h - t - b, depth + 1) : '');
          return `<g transform="translate(${l} ${t})">${inner}</g>`;
        }).join('');
      case 'selector': {
        const it = n.children.find(c => c.tag === 'item');
        if (!it) return '';
        return it.attrs.drawable ? drawableRef(it.attrs.drawable, w, h, depth) : (it.children[0] ? drawableNode(it.children[0], w, h, depth + 1) : '');
      }
      case 'bitmap':
        return a.src ? drawableRef(a.src, w, h, depth) : '';
      case 'shape': {
        const solid = n.children.find(c => c.tag === 'solid');
        const grad = n.children.find(c => c.tag === 'gradient');
        const corners = n.children.find(c => c.tag === 'corners');
        const rx = corners ? num(corners.attrs.radius, 0) : 0;
        const oval = num(a.shape, 0) === 1;
        let fill = 'none', defs = '';
        if (solid) { const c = resolveColor(solid.attrs.color); if (c && c.css) fill = c.css; }
        else if (grad) {
          const sc = resolveColor(grad.attrs.startColor), ec = resolveColor(grad.attrs.endColor);
          if (sc && ec) {
            const id = nid('g');
            const ang = num(grad.attrs.angle, 0);
            const rad = ang * Math.PI / 180;
            defs = `<defs><linearGradient id="${id}" x1="${round(0.5 - Math.cos(rad) / 2)}" y1="${round(0.5 + Math.sin(rad) / 2)}" x2="${round(0.5 + Math.cos(rad) / 2)}" y2="${round(0.5 - Math.sin(rad) / 2)}"><stop offset="0" stop-color="${sc.css}"/><stop offset="1" stop-color="${ec.css}"/></linearGradient></defs>`;
            fill = `url(#${id})`;
          }
        }
        return defs + (oval ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}"/>` : `<rect width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`);
      }
      case 'color':
        return a.color != null ? drawableRef(a.color, w, h, depth) : '';
      default:
        return '';
    }
  }

  /* ---- entry point ---- */
  const root = tree(entry);
  if (!root) { log('  xmltree empty for ' + entry); return null; }
  let body, viewBox;
  if (root.tag === 'adaptive-icon') {
    const layer = name => {
      const n = root.children.find(c => c.tag === name);
      if (!n) return '';
      if (n.attrs.drawable) return drawableRef(n.attrs.drawable, 108, 108, 0);
      return n.children[0] ? drawableNode(n.children[0], 108, 108, 1) : '';
    };
    body = `<rect width="108" height="108" fill="#ffffff"/>` + layer('background') + layer('foreground');
    viewBox = '18 18 72 72';
  } else {
    body = drawableNode(root, 108, 108, 0);
    viewBox = '0 0 108 108';
  }
  if (!body || body.length < 40) { log('  could not render ' + entry + ' (root=' + root.tag + ')'); return null; }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="192" height="192">${body}</svg>\n`;
}

/* ---------------- parsing helpers ---------------- */
function parseXmlTree(text) {
  const root = { tag: '#root', attrs: {}, children: [], indent: -1 };
  const stack = [root];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^(\s*)(E|A): (.*)$/);
    if (!m) continue;
    const ind = m[1].length;
    while (stack.length > 1 && stack[stack.length - 1].indent >= ind) stack.pop();
    if (m[2] === 'E') {
      const tag = m[3].replace(/\s*\(line=\d+\)\s*$/, '').trim().replace(/^.*:/, '');
      const node = { tag, attrs: {}, children: [], indent: ind };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
    } else {
      const am = m[3].match(/^(?:[^=]*:)?([A-Za-z_][\w]*)(?:\(0x[0-9a-f]+\))?=(.*)$/i);
      if (am) stack[stack.length - 1].attrs[am[1]] = parseVal(am[2]);
    }
  }
  return root.children[0] || null;
}

function parseVal(v) {
  v = v.trim();
  let m = v.match(/^@(0x[0-9a-f]+)/i);
  if (m) return { ref: m[1].toLowerCase() };
  m = v.match(/^\(type (0x[0-9a-f]+)\)(0x[0-9a-f]+)/i);
  if (m) {
    const t = parseInt(m[1], 16), d = parseInt(m[2], 16) >>> 0;
    if (t === 0x04) { const b = Buffer.alloc(4); b.writeUInt32BE(d); return round(b.readFloatBE(0)); }
    if (t === 0x05) return complexToFloat(d);
    if (t === 0x06) return { fraction: complexToFloat(d, true) };
    if (t >= 0x1c && t <= 0x1f) return { color: d };
    if (t === 0x12) return d !== 0;
    if (t === 0x10 || t === 0x11) return d | 0;
    return d;
  }
  m = v.match(/^"((?:[^"\\]|\\.)*)"/);
  if (m) return m[1];
  return null;
}

function complexToFloat(d, fraction) {
  const radixMult = [1 / (1 << 0), 1 / (1 << 7), 1 / (1 << 15), 1 / (1 << 23)];
  const mantissa = (d & 0xffffff00) | 0;
  const value = mantissa * radixMult[(d >> 4) & 3] / 256;
  return round(fraction ? value : value);
}

function pickFile(files) {
  if (!files || !files.length) return null;
  const xml = files.filter(f => /\.xml$/.test(f));
  const img = files.filter(f => /\.(png|webp|jpg)$/i.test(f));
  const dens = ['xxxhdpi', 'xxhdpi', 'xhdpi', 'hdpi', 'mdpi'];
  const rank = f => { const i = dens.findIndex(d => f.includes(d)); return i < 0 ? 9 : i; };
  if (xml.length) return xml.sort((a, b) => (/anydpi/.test(b) ? 1 : 0) - (/anydpi/.test(a) ? 1 : 0))[0];
  return img.sort((a, b) => rank(a) - rank(b))[0] || files[0];
}

function argbCss(c) {
  c = c >>> 0;
  const r = (c >>> 16) & 255, g = (c >>> 8) & 255, b = c & 255;
  return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
}
const round = x => Math.round(x * 10000) / 10000;
const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
