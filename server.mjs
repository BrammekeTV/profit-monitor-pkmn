// Profit Monitor – self-hosted server.
//
// Serves the static app and stores the whole workspace as one JSON file in
// DATA_DIR, so the data lives on the host (e.g. an Unraid appdata share)
// instead of in the browser. No dependencies besides Node itself.
//
// Environment:
//   PORT           port to listen on                       (default 8080)
//   DATA_DIR       where the data file and backups go      (default ./data-store, /data in Docker)
//   BACKUP_KEEP    number of daily backups to keep         (default 30)
//   PUID / PGID    when started as root: owner of the data files, and the
//                  user the server drops to                (Docker image: 99 / 100, Unraid's nobody:users)
//   AUTH_USER / AUTH_PASSWORD   optional HTTP basic auth for the whole app
//   BACKGROUND     0 = no automatic price and mail checks       (default 1)

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { applyOperation, createInventoryService } from './server/inventory-service.mjs';
import { createOutlook } from './server/outlook.mjs';
import { createPrices } from './server/prices.mjs';
import { createCardNames } from './server/card-names.mjs';
import { createV2Api } from './server/v2-api.mjs';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number.parseInt(process.env.PORT || '8080', 10);
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(APP_DIR, 'data-store'));
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const STATE_FILE = path.join(DATA_DIR, 'profit-monitor.json');
const IMAGE_DIR = path.join(DATA_DIR, 'images');
const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const BACKGROUND = process.env.BACKGROUND !== '0';
const MAIL_INTERVAL_MS = 5 * 60 * 1000;
const PRICE_INTERVAL_MS = 4 * 60 * 60 * 1000;
const BACKUP_KEEP = Math.max(1, Number.parseInt(process.env.BACKUP_KEEP || '30', 10) || 30);
const MAX_BODY_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };
const IMAGE_ID_PATTERN = /^img-[a-f0-9-]{36}\.(?:webp|jpg|png|gif)$/;
// Unused images are removed, but only once they are a day old: a photo that
// was just uploaded is not in the saved data until the form is submitted.
const IMAGE_GRACE_MS = 24 * 60 * 60 * 1000;
const IMAGE_CLEANUP_INTERVAL_MS = Number.parseInt(process.env.IMAGE_CLEANUP_INTERVAL_MS || '600000', 10);
const AUTH_USER = process.env.AUTH_USER || '';
const AUTH_PASSWORD = process.env.AUTH_PASSWORD || '';

// Only these paths are served; everything else in the image (server code,
// tests, Flask files) stays private.
const STATIC_FILES = new Set(['/index.html', '/profit-monitor-core.mjs', '/card-images.mjs', '/result-core.mjs', '/inventory-core.mjs', '/grading-core.mjs']);
const STATIC_DIRS = ['/assets/', '/data/', '/v2/'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.css': 'text/css; charset=utf-8',
};

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

// ── storage ──────────────────────────────────────────────────────────

let current = { revision: 0, updatedAt: null, state: null };
let writeChain = Promise.resolve();

function loadStateFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object' && 'state' in parsed) {
      current = {
        revision: Number.isInteger(parsed.revision) ? parsed.revision : 1,
        updatedAt: parsed.updatedAt || null,
        state: parsed.state,
      };
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      // Keep the unreadable file aside instead of overwriting it later.
      const aside = `${STATE_FILE}.corrupt-${Date.now()}`;
      try { fs.renameSync(STATE_FILE, aside); } catch { /* ignore */ }
      log(`Could not read ${STATE_FILE} (${error.message}); moved it to ${aside}. Restore a backup from ${BACKUP_DIR} if needed.`);
    }
  }
}

let writes = 0;
async function writeAtomic(file, contents) {
  const tmp = `${file}.tmp-${process.pid}-${writes += 1}`;
  const handle = await fsp.open(tmp, 'w');
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fsp.rename(tmp, file);
}

function localDay(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// One backup per day: the first save of a day copies the previous version.
async function backupPreviousVersion(source = STATE_FILE, prefix = 'profit-monitor') {
  if (!fs.existsSync(source)) return;
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  const target = path.join(BACKUP_DIR, `${prefix}-${localDay()}.json`);
  if (!fs.existsSync(target)) {
    await fsp.copyFile(source, target);
    log(`Backup written: ${target}`);
  }
  const backups = (await fsp.readdir(BACKUP_DIR))
    .filter(name => name.startsWith(`${prefix}-`) && /-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort();
  for (const name of backups.slice(0, Math.max(0, backups.length - BACKUP_KEEP))) {
    await fsp.unlink(path.join(BACKUP_DIR, name)).catch(() => {});
  }
}

let lastImageCleanup = 0;

async function cleanupImages({ force = false } = {}) {
  if (!force && Date.now() - lastImageCleanup < IMAGE_CLEANUP_INTERVAL_MS) return;
  lastImageCleanup = Date.now();
  let names;
  try {
    names = await fsp.readdir(IMAGE_DIR);
  } catch {
    return;
  }
  let used = JSON.stringify(current.state ?? {});
  let unused = names.filter(name => IMAGE_ID_PATTERN.test(name) && !used.includes(name));
  if (!unused.length) return;
  // A backup that is put back needs its photos too.
  for (const name of await fsp.readdir(BACKUP_DIR).catch(() => [])) {
    if (!unused.length) return;
    if (!name.includes('profit-monitor')) continue;
    used = await fsp.readFile(path.join(BACKUP_DIR, name), 'utf8').catch(() => '');
    unused = unused.filter(image => !used.includes(image));
  }
  for (const name of unused) {
    const file = path.join(IMAGE_DIR, name);
    try {
      const stat = await fsp.stat(file);
      if (Date.now() - stat.mtimeMs > IMAGE_GRACE_MS) {
        await fsp.unlink(file);
        log(`Removed unused image ${name}`);
      }
    } catch { /* already gone */ }
  }
}

function readBinaryBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Image too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Checks the file's first bytes, so only real images are stored.
function sniffImageType(buffer) {
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.length >= 8 && buffer.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png';
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6))) return 'gif';
  return '';
}

async function handleImages(req, res, pathname) {
  if (pathname === '/api/images' && req.method === 'POST') {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES[type]) {
      sendJson(res, 415, { error: 'Only WebP, JPEG, PNG or GIF images' });
      return;
    }
    let buffer;
    try {
      buffer = await readBinaryBody(req, MAX_IMAGE_BYTES);
    } catch (error) {
      sendJson(res, error.status || 400, { error: error.message });
      return;
    }
    const ext = sniffImageType(buffer);
    if (!ext) {
      sendJson(res, 415, { error: 'Not an image' });
      return;
    }
    const id = `img-${crypto.randomUUID()}.${ext}`;
    await fsp.mkdir(IMAGE_DIR, { recursive: true });
    await writeAtomic(path.join(IMAGE_DIR, id), buffer);
    sendJson(res, 201, { id });
    return;
  }

  const id = pathname.slice('/api/images/'.length);
  if (req.method === 'GET' && IMAGE_ID_PATTERN.test(id)) {
    const file = path.join(IMAGE_DIR, id);
    try {
      const stat = await fsp.stat(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(id)] || 'application/octet-stream',
        'Content-Length': stat.size,
        // Ids are never reused, so the browser may keep them forever.
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      fs.createReadStream(file).pipe(res);
    } catch {
      sendJson(res, 404, { error: 'Not found' });
    }
    return;
  }
  sendJson(res, 404, { error: 'Not found' });
}

// Changes the server made itself (booked orders), by revision. A browser that
// saves an older copy has not seen them yet; they are then applied to its copy
// instead of raising a conflict or getting lost.
const operations = new Map();

// `own` are saves of this same browser, which its copy already contains.
function missedOperations(since, own = []) {
  const missed = [];
  let complete = true;
  for (let revision = since + 1; revision <= current.revision; revision += 1) {
    if (own.includes(revision)) continue;
    if (operations.has(revision)) missed.push(operations.get(revision));
    else complete = false; // someone else's save
  }
  return { complete, missed };
}

function enqueueWrite(task) {
  const job = writeChain.then(task);
  writeChain = job.catch(() => {});
  return job;
}

async function writeState(state) {
  await backupPreviousVersion();
  const next = { revision: current.revision + 1, updatedAt: new Date().toISOString(), state };
  await writeAtomic(STATE_FILE, JSON.stringify(next));
  current = next;
  cleanupImages().catch(() => {});
}

async function saveState({ state, baseRevision, force, forceSince, own, rebook }) {
  const ownSaves = Array.isArray(own) ? own : [];
  const before = current.state;
  const result = await enqueueWrite(async () => {
    const since = force ? forceSince : baseRevision;
    const behind = Number.isInteger(since) && since >= 0 && since < current.revision;
    const { complete, missed } = behind ? missedOperations(since, ownSaves) : { complete: baseRevision === current.revision, missed: [] };
    if (!force && !complete) return { conflict: true, ...current };
    const merged = missed.length > 0;
    await writeState(missed.reduce(applyOperation, state));
    return { conflict: false, saved: current.revision, revision: current.revision, updatedAt: current.updatedAt, ...(merged ? { merged, state: current.state } : {}) };
  });
  // An older copy took the place of this one: sales of booked orders come back.
  if (!result.conflict && (force || rebook) && await bookings.rebook(before)) {
    return { ...result, merged: true, revision: current.revision, updatedAt: current.updatedAt, state: current.state };
  }
  return result;
}

const workspace = {
  get: () => current.state,
  apply: operation => enqueueWrite(async () => {
    await writeState(applyOperation(current.state, operation));
    operations.set(current.revision, operation);
  }),
};

let bookings = { rebook: async () => false };

// Before a restore: a copy of how it was, so that a wrong file is no disaster.
async function keepCurrent() {
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const source of [STATE_FILE, INVENTORY_FILE]) {
    if (fs.existsSync(source)) await fsp.copyFile(source, path.join(BACKUP_DIR, `voor-herstel-${stamp}-${path.basename(source)}`));
  }
}

const backups = {
  state: () => current.state,
  keep: keepCurrent,
  // Pages with an older version get a conflict instead of undoing the restore.
  restore: state => enqueueWrite(async () => { operations.clear(); await writeState(state); }),
};

// ── http helpers ─────────────────────────────────────────────────────

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function isAuthorized(req) {
  if (!AUTH_USER && !AUTH_PASSWORD) return true;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator === -1) return false;
  return safeEqual(decoded.slice(0, separator), AUTH_USER)
    && safeEqual(decoded.slice(separator + 1), AUTH_PASSWORD);
}

async function serveStatic(req, res, pathname) {
  let urlPath = pathname === '/' ? '/index.html' : pathname;
  try {
    urlPath = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400).end();
    return;
  }
  // Nothing that points elsewhere, also when it was sent encoded (..%2f).
  const plain = !urlPath.includes('\\') && path.posix.normalize(urlPath) === urlPath;
  const allowed = plain && (STATIC_FILES.has(urlPath) || STATIC_DIRS.some(dir => urlPath.startsWith(dir)));
  const filePath = path.join(APP_DIR, urlPath);
  if (!allowed || urlPath.includes('\0') || !filePath.startsWith(APP_DIR + path.sep)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      // The app shell must always be fresh after an image update.
      'Cache-Control': urlPath.startsWith('/assets/') ? 'public, max-age=86400' : 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

async function readJson(req) {
  const body = await readBody(req);
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

// Another website open in the same browser must not be able to change data here.
function isCrossSite(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host !== (req.headers['x-forwarded-host'] || req.headers.host);
  } catch {
    return true;
  }
}

let api = null;

async function handle(req, res) {
  const { pathname, searchParams } = new URL(req.url, 'http://localhost');

  if (pathname === '/api/health') {
    sendJson(res, 200, { ok: true, revision: current.revision, updatedAt: current.updatedAt });
    return;
  }

  if (pathname === '/api/import/stock') {
    await api.importStock(req, res);
    return;
  }

  if (!isAuthorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Profit Monitor", charset="UTF-8"' }).end('Login required');
    return;
  }

  if (pathname.startsWith('/api/') && isCrossSite(req)) {
    sendJson(res, 403, { error: 'Cross-site request refused' });
    return;
  }

  if (pathname.startsWith('/api/v2/')) {
    await api.handle(req, res, pathname, searchParams);
    return;
  }

  if (pathname === '/api/state') {
    if (req.method === 'GET') {
      sendJson(res, 200, current);
      return;
    }
    if (req.method === 'PUT') {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (error) {
        sendJson(res, error.status || 400, { error: error.status ? error.message : 'Invalid JSON' });
        return;
      }
      if (!body || typeof body.state !== 'object' || body.state === null || Array.isArray(body.state)) {
        sendJson(res, 400, { error: 'Body must be { state: {...}, baseRevision: n }' });
        return;
      }
      const result = await saveState({ ...body, force: body.force === true });
      if (result.conflict) {
        sendJson(res, 409, { error: 'conflict', revision: result.revision, updatedAt: result.updatedAt, state: result.state });
        return;
      }
      sendJson(res, 200, result);
      return;
    }
    res.writeHead(405, { Allow: 'GET, PUT' }).end();
    return;
  }

  if (pathname === '/api/images' || pathname.startsWith('/api/images/')) {
    await handleImages(req, res, pathname);
    return;
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  await serveStatic(req, res, pathname);
}

// ── startup ──────────────────────────────────────────────────────────

function prepareDataDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.mkdirSync(IMAGE_DIR, { recursive: true });

  // Started as root (the Docker default): hand the data folder to PUID:PGID
  // and drop privileges, so files on the share are not owned by root.
  if (typeof process.getuid === 'function' && process.getuid() === 0 && process.env.PUID) {
    const uid = Number.parseInt(process.env.PUID, 10);
    const gid = Number.parseInt(process.env.PGID || process.env.PUID, 10);
    const chownTree = target => {
      fs.chownSync(target, uid, gid);
      if (fs.statSync(target).isDirectory()) {
        for (const name of fs.readdirSync(target)) chownTree(path.join(target, name));
      }
    };
    chownTree(DATA_DIR);
    process.setgid(gid);
    process.setuid(uid);
    log(`Running as uid ${uid}, gid ${gid}`);
  }

  // Fail early with a clear message if the folder is not writable.
  fs.accessSync(DATA_DIR, fs.constants.W_OK);
}

function startServices() {
  const prices = createPrices({ dir: path.join(DATA_DIR, 'cardmarket'), log, writeAtomic });
  const service = createInventoryService({
    file: INVENTORY_FILE, writeAtomic, workspace, prices, log, fullNames: BACKGROUND ? createCardNames({}) : null,
    backup: () => backupPreviousVersion(INVENTORY_FILE, 'inventory'),
  });
  const outlook = createOutlook({ file: path.join(DATA_DIR, 'mail.json'), writeAtomic, log, onMail: service.receive });
  bookings = service;
  api = createV2Api({ backups, service, prices, outlook, readJson, sendJson });

  const updatePrices = async () => {
    await prices.refresh();
    await service.daily();
    await service.completeNames();
  };
  const repeat = (task, ms) => setInterval(() => task().catch(error => log(error.message)), ms).unref();
  prices.load().then(() => {
    if (!BACKGROUND) return;
    updatePrices().catch(error => log(error.message));
    outlook.sync().catch(error => log(error.message));
    repeat(updatePrices, PRICE_INTERVAL_MS);
    repeat(outlook.sync, MAIL_INTERVAL_MS);
  });
}

export function startServer({ port = PORT } = {}) {
  prepareDataDir();
  loadStateFile();
  startServices();
  cleanupImages({ force: true }).catch(() => {});
  const server = http.createServer((req, res) => {
    handle(req, res).catch(error => {
      if (!error.status) log('Request failed:', error);
      if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : 'Server error' });
      else res.end();
    });
  });
  server.listen(port, () => {
    log(`Profit Monitor listening on port ${server.address().port}`);
    log(`Data file: ${STATE_FILE} (revision ${current.revision})`);
    if (AUTH_USER || AUTH_PASSWORD) log('Basic auth is enabled');
  });
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = startServer();
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
