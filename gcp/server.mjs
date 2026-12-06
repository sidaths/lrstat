import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Storage } from '@google-cloud/storage';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = fs.existsSync(path.resolve(__dirname, 'dist'))
  ? path.resolve(__dirname, 'dist')
  : path.resolve(__dirname, '..', 'dist');

const PORT = Number(process.env.PORT || 8080);
const GCS_BUCKET = process.env.GCS_BUCKET || '';
const SNAPSHOT_OBJECT = process.env.SNAPSHOT_OBJECT || 'library.shotstats';
const METADATA_OBJECT = process.env.METADATA_OBJECT || 'library.meta.json';
const WORKSPACE_OBJECT = process.env.WORKSPACE_OBJECT || 'workspace.json';
const REQUIRE_IAP = process.env.REQUIRE_IAP === 'true';
const ALLOWED_IAP_EMAIL = (process.env.ALLOWED_IAP_EMAIL || '').trim().toLowerCase();

const SIGNED_URL_TTL_MS = 15 * 60 * 1000;
const MAX_JSON_BODY_BYTES = 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const storage = new Storage();

function getBucket() {
  if (!GCS_BUCKET) {
    throw new Error('GCS_BUCKET environment variable is not configured');
  }
  return storage.bucket(GCS_BUCKET);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) {
    const err = new Error('Empty JSON body');
    err.statusCode = 400;
    throw err;
  }

  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON body');
    err.statusCode = 400;
    throw err;
  }
}

function verifyIap(req) {
  if (!REQUIRE_IAP) return true;

  const header = req.headers['x-goog-authenticated-user-email'];
  const rawValue = Array.isArray(header) ? header[0] : header;
  if (!rawValue || typeof rawValue !== 'string') return false;

  const email = rawValue.replace(/^accounts\.google\.com:/i, '').trim().toLowerCase();
  if (!email) return false;

  if (ALLOWED_IAP_EMAIL && email !== ALLOWED_IAP_EMAIL) {
    return false;
  }
  return true;
}

function isGcsNotFound(err) {
  return Boolean(err && typeof err === 'object' && 'code' in err && err.code === 404);
}

async function handleApiRequest(req, res, pathname) {
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/snapshot/download-url') {
    const bucket = getBucket();
    const snapshotFile = bucket.file(SNAPSHOT_OBJECT);
    const metaFile = bucket.file(METADATA_OBJECT);

    const [exists] = await snapshotFile.exists();
    if (!exists) {
      sendJson(res, 404, { error: 'Snapshot not found' });
      return;
    }

    let metaBytes;
    try {
      [metaBytes] = await metaFile.download();
    } catch (err) {
      if (isGcsNotFound(err)) {
        sendJson(res, 404, { error: 'Snapshot metadata not found' });
        return;
      }
      throw err;
    }

    const metadata = JSON.parse(metaBytes.toString('utf8'));
    const [url] = await snapshotFile.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + SIGNED_URL_TTL_MS,
    });

    sendJson(res, 200, { url, metadata });
    return;
  }

  if (method === 'POST' && pathname === '/api/snapshot/upload-url') {
    const body = await readJsonBody(req);
    if (!body || typeof body !== 'object' || !body.metadata || typeof body.metadata !== 'object') {
      sendJson(res, 400, { error: 'Request body must include a metadata object' });
      return;
    }

    const bucket = getBucket();
    await bucket.file(METADATA_OBJECT).save(JSON.stringify(body.metadata), {
      contentType: 'application/json',
      resumable: false,
    });

    const [url] = await bucket.file(SNAPSHOT_OBJECT).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: Date.now() + SIGNED_URL_TTL_MS,
      contentType: 'application/octet-stream',
    });

    sendJson(res, 200, { url });
    return;
  }

  if (method === 'DELETE' && pathname === '/api/snapshot') {
    const bucket = getBucket();
    await Promise.all([
      bucket.file(SNAPSHOT_OBJECT).delete({ ignoreNotFound: true }),
      bucket.file(METADATA_OBJECT).delete({ ignoreNotFound: true }),
    ]);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (method === 'GET' && pathname === '/api/workspace') {
    const bucket = getBucket();
    let workspaceBytes;
    try {
      [workspaceBytes] = await bucket.file(WORKSPACE_OBJECT).download();
    } catch (err) {
      if (isGcsNotFound(err)) {
        sendJson(res, 404, { error: 'Workspace not found' });
        return;
      }
      throw err;
    }

    const body = workspaceBytes.toString('utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }

  if (method === 'PUT' && pathname === '/api/workspace') {
    const body = await readJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, { error: 'Request body must be a workspace JSON object' });
      return;
    }

    const bucket = getBucket();
    await bucket.file(WORKSPACE_OBJECT).save(JSON.stringify(body), {
      contentType: 'application/json',
      resumable: false,
    });
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: 'API route not found' });
}

async function serveFile(res, filePath, method, isImmutableAsset) {
  const stat = await fsp.stat(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = isImmutableAsset
    ? 'public, max-age=31536000, immutable'
    : ext === '.html'
      ? 'no-cache'
      : 'public, max-age=3600';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  fs.createReadStream(filePath).pipe(res);
}

async function handleStaticRequest(req, res, pathname) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolvedPath = path.resolve(DIST_DIR, relativePath);

  if (resolvedPath !== DIST_DIR && !resolvedPath.startsWith(DIST_DIR + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  try {
    const stat = await fsp.stat(resolvedPath);
    if (stat.isFile()) {
      await serveFile(res, resolvedPath, method, pathname.startsWith('/assets/'));
      return;
    }
  } catch {
    // File not found; check whether to serve SPA fallback below.
  }

  if (pathname.startsWith('/assets/') || path.extname(pathname)) {
    sendJson(res, 404, { error: 'Asset not found' });
    return;
  }

  const indexPath = path.join(DIST_DIR, 'index.html');
  try {
    await serveFile(res, indexPath, method, false);
  } catch {
    sendJson(res, 404, { error: 'Built SPA not found. Run npm run build first.' });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    let pathname;
    try {
      pathname = decodeURIComponent(parsedUrl.pathname);
    } catch {
      sendJson(res, 400, { error: 'Malformed URL path' });
      return;
    }

    if (!pathname.startsWith('/_ah/') && !verifyIap(req)) {
      sendJson(res, 401, { error: 'Unauthorized: missing or invalid IAP identity' });
      return;
    }

    if (pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, pathname);
      return;
    }

    await handleStaticRequest(req, res, pathname);
  } catch (err) {
    const statusCode =
      err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    if (!res.headersSent) {
      sendJson(res, statusCode, { error: message });
    } else {
      res.destroy();
    }
  }
});

server.listen(PORT, () => {
  console.log(`ShotStats server listening on port ${PORT} (IAP=${REQUIRE_IAP})`);
});
