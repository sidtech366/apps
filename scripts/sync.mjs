#!/usr/bin/env node
/*
 * Sid Apps — catalog sync
 * Scans GitHub Releases for .apk files and writes data/catalog.json (+ icons/).
 *  - This repo: every APK in every release becomes an app (grouped by file name).
 *  - Other public repos of the owner (if config.store.scanOtherRepos): one app per repo.
 * For new/changed APKs it reads the real app name, package, version and icon with aapt.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { renderXmlIcon } from './vector-icon.mjs';

const REPO = process.env.GITHUB_REPOSITORY || 'sidtech366/apps';
const [OWNER, NAME] = REPO.split('/');
const TOKEN = process.env.GITHUB_TOKEN || '';
const ROOT = process.cwd();
const MAX_APK_INSPECT = 250 * 1024 * 1024;

const readJSON = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8')); } catch { return d; } };
const config = readJSON('data/config.json', {});
const store = config.store || {};
const prev = readJSON('data/catalog.json', { apps: [] });
const prevById = new Map((prev.apps || []).map(a => [a.id, a]));

async function gh(p) {
  const r = await fetch('https://api.github.com' + p, {
    headers: {
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'sid-apps-sync'
    }
  });
  if (!r.ok) throw new Error(`${p} → ${r.status} ${await r.text()}`);
  return r.json();
}

async function releasesOf(repo) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const a = await gh(`/repos/${repo}/releases?per_page=100&page=${page}`);
    out.push(...a);
    if (a.length < 100) break;
  }
  return out.filter(r => !r.draft);
}

const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const NOISE = new Set(['release', 'debug', 'signed', 'unsigned', 'universal', 'arm', 'arm64', 'armv7', 'armv7a', 'armv8', 'armv8a', 'arm64v8a', 'v8a', 'armeabi', 'armeabiv7a', 'v7a', 'x86', 'x8664', '64', 'aligned', 'prod', 'production', 'final', 'latest', 'apk']);
const GENERIC = new Set(['', 'app', 'android', 'build', 'output', 'main', 'mobile']);
const ARCH = /(arm64|armeabi|armv\d|x86)/i;
const INSPECT_VERSION = 3;

function keyFromFile(file) {
  let b = file.replace(/\.apk$/i, '');
  b = b.replace(/[-_. ]?v?\d+(\.\d+){1,3}([-_.+]?(build|b)?\d+)?/gi, ' ');
  return slug(b).split('-').filter(t => t && !NOISE.has(t) && !/^\d+$/.test(t)).join('-');
}
function keyFromTag(tag) {
  return slug(String(tag || '').replace(/v?\d+(\.\d+){0,3}([-_.+]?\w*\d+)?$/i, ''))
    .split('-').filter(t => t && !NOISE.has(t)).join('-');
}
function prettyName(id) {
  return String(id).split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}
function pickAsset(list) {
  return list.find(a => /universal/i.test(a.name)) || list.find(a => !ARCH.test(a.name)) || [...list].sort((a, b) => b.size - a.size)[0];
}

/* ---------- collect candidates ---------- */
const groups = new Map(); // id -> { repo, repoInfo, entries: [{release, asset}] }
function addEntry(id, repo, repoInfo, release, asset) {
  if (!groups.has(id)) groups.set(id, { id, repo, repoInfo, entries: [] });
  const g = groups.get(id);
  if (g.repo !== repo) {
    // same id from two repos → keep whichever is newer later; store separately
    const alt = `${slug(repo.split('/')[1])}-${id}`;
    if (alt !== id) return addEntry(alt, repo, repoInfo, release, asset);
  }
  g.entries.push({ release, asset });
}

async function scanRepo(repoInfo, isStoreRepo) {
  const repo = repoInfo.full_name;
  let rels;
  try { rels = await releasesOf(repo); } catch (e) { console.warn('skip', repo, e.message); return; }
  const items = [];
  for (const r of rels) for (const a of r.assets || []) if (/\.apk$/i.test(a.name)) items.push({ r, a });
  if (!items.length) return;
  console.log(`${repo}: ${items.length} APK asset(s) in ${rels.length} release(s)`);

  if (isStoreRepo) {
    for (const { r, a } of items) {
      let id = keyFromFile(a.name);
      if (GENERIC.has(id)) id = keyFromTag(r.tag_name);
      if (GENERIC.has(id)) id = slug(r.name || '').replace(/-?v?\d+(-\d+)*$/, '');
      if (GENERIC.has(id)) id = 'app';
      addEntry(id, repo, repoInfo, r, a);
    }
  } else {
    const keys = new Set(items.map(({ a }) => keyFromFile(a.name)).filter(k => !GENERIC.has(k)));
    const repoKey = slug(repoInfo.name);
    for (const { r, a } of items) {
      const k = keyFromFile(a.name);
      const id = keys.size > 1 && !GENERIC.has(k) ? `${repoKey}-${k}` : repoKey;
      addEntry(id, repo, repoInfo, r, a);
    }
  }
}

/* ---------- APK inspection (aapt) ---------- */
function findAapt() {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!home) return null;
  const bt = path.join(home, 'build-tools');
  if (!fs.existsSync(bt)) return null;
  const vers = fs.readdirSync(bt).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of vers) for (const n of ['aapt', 'aapt2']) {
    const p = path.join(bt, v, n);
    if (fs.existsSync(p)) return p;
  }
  return null;
}
const AAPT = findAapt();
console.log('aapt:', AAPT || 'not found (names/icons from file names only)');

function listZip(apk) {
  try { return execFileSync('unzip', ['-Z1', apk], { maxBuffer: 64 * 1024 * 1024 }).toString().split('\n').filter(Boolean); }
  catch { return []; }
}
const DENS = ['xxxhdpi', 'xxhdpi', 'xhdpi', 'hdpi', 'mdpi'];
const densRank = p => { const i = DENS.findIndex(d => p.includes(d)); return i < 0 ? 9 : i; };

function guessIcon(entries, baseName) {
  const imgs = entries.filter(e => /^res\/(mipmap|drawable)[^/]*\/[^/]+\.(png|webp)$/i.test(e));
  const want = baseName ? [baseName] : [];
  want.push('ic_launcher', 'launcher_icon', 'app_icon', 'icon', 'ic_app');
  for (const w of want) {
    const c = imgs.filter(e => path.basename(e).replace(/\.(png|webp)$/i, '') === w);
    if (c.length) return c.sort((a, b) => densRank(a) - densRank(b))[0];
  }
  const loose = imgs.filter(e => /ic_launcher(?!_(foreground|background|monochrome))/i.test(e) && !/round/i.test(e));
  if (loose.length) return loose.sort((a, b) => densRank(a) - densRank(b))[0];
  return null;
}

function saveIcon(id, ext, buf) {
  const dir = path.join(ROOT, 'icons');
  fs.mkdirSync(dir, { recursive: true });
  for (const old of fs.readdirSync(dir)) if (old.startsWith(id + '.')) fs.unlinkSync(path.join(dir, old));
  fs.writeFileSync(path.join(dir, id + ext), buf);
}

async function inspectApk(url, id) {
  const tmp = path.join(os.tmpdir(), `sid-${id}-${Date.now()}.apk`);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'sid-apps-sync' } });
    if (!r.ok) throw new Error('download ' + r.status);
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    const info = {};
    const entries = listZip(tmp);
    let iconEntry = null;
    if (AAPT) {
      let out = '';
      try { out = execFileSync(AAPT, ['dump', 'badging', tmp], { maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); }
      catch (e) { out = e.stdout ? e.stdout.toString() : ''; }
      const label = out.match(/^application-label:'(.*)'$/m) || out.match(/^application-label-[\w-]+:'(.*)'$/m) || out.match(/application: label='([^']*)'/);
      if (label && label[1]) info.label = label[1];
      const pkg = out.match(/package: name='([^']+)'(?:.*?versionName='([^']*)')?/);
      if (pkg) { info.package = pkg[1]; if (pkg[2]) info.versionName = pkg[2]; }
      const sdk = out.match(/^(?:minSdkVersion|sdkVersion):'(\d+)'/m);
      if (sdk) info.minSdk = Number(sdk[1]);
      const icons = [...out.matchAll(/application-icon-(\d+):'([^']+)'/g)].sort((a, b) => Number(b[1]) - Number(a[1]));
      info._icons = icons.map(m => m[1] + '=' + m[2]);
      const png = icons.find(m => /\.(png|webp)$/i.test(m[2]));
      if (png && entries.includes(png[2])) iconEntry = png[2];
      else if (icons.length && /\.xml$/i.test(icons[0][2])) {
        try {
          const svg = renderXmlIcon(AAPT, tmp, icons[0][2], m => console.log(m));
          if (svg) {
            saveIcon(id, '.svg', Buffer.from(svg));
            info.icon = `icons/${id}.svg`;
            console.log('  vector icon rendered for', id);
          }
        } catch (e) { console.log('  vector icon failed:', e.message); }
      }
      if (!iconEntry && !info.icon && icons.length) iconEntry = guessIcon(entries, path.basename(icons[0][2]).replace(/\.\w+$/, ''));
    }
    if (!iconEntry && !info.icon) iconEntry = guessIcon(entries);
    if (!iconEntry && !info.icon) {
      console.log('  no icon found for', id, '| aapt icons:', (info._icons || []).join(', '));
      console.log('  res sample:', entries.filter(e => /launcher|mipmap|icon/i.test(e)).slice(0, 40).join(' '));
    }
    if (iconEntry && !info.icon) {
      const buf = execFileSync('unzip', ['-p', tmp, iconEntry], { maxBuffer: 16 * 1024 * 1024 });
      if (buf.length > 100) {
        const ext = path.extname(iconEntry).toLowerCase() || '.png';
        saveIcon(id, ext, buf);
        info.icon = `icons/${id}${ext}`;
      }
    }
    delete info._icons;
    return info;
  } catch (e) {
    console.warn('inspect failed', id, e.message);
    return null;
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  }
}

const ANDROID = { 21: '5.0', 22: '5.1', 23: '6.0', 24: '7.0', 25: '7.1', 26: '8.0', 27: '8.1', 28: '9', 29: '10', 30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16' };

/* ---------- main ---------- */
const storeRepo = await gh(`/repos/${REPO}`);
await scanRepo(storeRepo, true);

if (store.scanOtherRepos !== false) {
  let repos = [];
  try {
    for (let page = 1; page <= 5; page++) {
      const a = await gh(`/users/${OWNER}/repos?per_page=100&page=${page}&type=owner&sort=pushed`);
      repos.push(...a);
      if (a.length < 100) break;
    }
  } catch (e) { console.warn('could not list repos:', e.message); }
  repos = repos.filter(r => !r.fork && !r.archived && !r.private && r.full_name.toLowerCase() !== REPO.toLowerCase());
  for (const r of repos) await scanRepo(r, false);
}

const apps = [];
for (const g of groups.values()) {
  g.entries.sort((x, y) => new Date(y.release.published_at || y.release.created_at) - new Date(x.release.published_at || x.release.created_at));
  // latest release that has this app; prefer a universal APK inside it
  const latestRel = g.entries[0].release;
  const inLatest = g.entries.filter(e => e.release.id === latestRel.id).map(e => e.asset);
  const asset = pickAsset(inLatest);
  const downloads = g.entries.reduce((s, e) => s + (e.asset.download_count || 0), 0);
  const old = prevById.get(g.id) || {};

  let meta = {};
  const iconOk = old.icon && fs.existsSync(path.join(ROOT, old.icon));
  if (old.assetId === asset.id && (iconOk || old.inspected === INSPECT_VERSION)) {
    meta = { label: old.apkLabel, package: old.package, versionName: old.apkVersion, minSdk: old.minSdk, icon: iconOk ? old.icon : undefined };
  } else if (asset.size <= MAX_APK_INSPECT) {
    console.log('inspecting', g.id, asset.name);
    meta = (await inspectApk(asset.browser_download_url, g.id)) || {};
  }

  const notes = String(latestRel.body || '').replace(/\r/g, '').trim().slice(0, 3000);
  const tagVer = String(latestRel.tag_name || '').replace(/^.*?(?=\d+(\.\d+)*)/, '');
  apps.push(clean({
    id: g.id,
    name: meta.label || (g.repo === REPO ? prettyName(g.id) : prettyName(slug(g.repoInfo.name))),
    apkLabel: meta.label,
    repo: g.repo,
    description: g.repo === REPO ? '' : (g.repoInfo.description || ''),
    homepage: g.repoInfo.homepage || '',
    version: meta.versionName || tagVer || latestRel.tag_name,
    apkVersion: meta.versionName,
    tag: latestRel.tag_name,
    prerelease: latestRel.prerelease || undefined,
    fileName: asset.name,
    size: asset.size,
    downloads,
    downloadUrl: asset.browser_download_url,
    releaseUrl: latestRel.html_url,
    updatedAt: asset.updated_at || latestRel.published_at,
    whatsNew: notes,
    package: meta.package,
    minSdk: meta.minSdk,
    minAndroid: meta.minSdk ? (ANDROID[meta.minSdk] ? ANDROID[meta.minSdk] + ' and up' : 'API ' + meta.minSdk + '+') : undefined,
    icon: meta.icon,
    assetId: asset.id,
    inspected: INSPECT_VERSION
  }));
}
apps.sort((a, b) => a.id.localeCompare(b.id));

function clean(o) {
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === '' || o[k] === null) delete o[k];
  return o;
}

// remove icons of apps that no longer exist
const iconDir = path.join(ROOT, 'icons');
if (fs.existsSync(iconDir)) {
  const keep = new Set(apps.map(a => a.icon).filter(Boolean).map(p => path.basename(p)));
  for (const f of fs.readdirSync(iconDir)) if (!keep.has(f) && f !== '.gitkeep') fs.unlinkSync(path.join(iconDir, f));
}

if (JSON.stringify(apps) === JSON.stringify(prev.apps || [])) {
  console.log(`No changes (${apps.length} apps).`);
} else {
  fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'data/catalog.json'), JSON.stringify({ generatedAt: new Date().toISOString(), apps }, null, 2) + '\n');
  console.log(`Catalog updated: ${apps.length} apps.`);
}
