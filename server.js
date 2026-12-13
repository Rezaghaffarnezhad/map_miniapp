const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PORT = Number(process.env.PORT) || 3015;
const HOST = process.env.HOST || '0.0.0.0';
const BOT_TOKEN = process.env.BOT_TOKEN || '';

const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const EVENTS_FILE = path.join(DATA_DIR, 'events.jsonl');
const INDEX_FILE = path.join(ROOT_DIR, 'index.html');

function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, JSON.stringify({ users: {} }, null, 2), 'utf8');
  }
  if (!fs.existsSync(EVENTS_FILE)) {
    fs.writeFileSync(EVENTS_FILE, '', 'utf8');
  }
}

function readUsersDb() {
  ensureStorage();
  try {
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.users && typeof parsed.users === 'object') {
      return parsed;
    }
  } catch (err) {
    console.error('Failed to read users.json:', err.message);
  }
  return { users: {} };
}

function writeUsersDb(db) {
  ensureStorage();
  const tmpFile = USERS_FILE + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, USERS_FILE);
}

function appendEvent(entry) {
  ensureStorage();
  fs.appendFileSync(EVENTS_FILE, JSON.stringify(entry) + '\n', 'utf8');
}

function verifyTelegramInitData(initDataRaw) {
  if (!BOT_TOKEN || !initDataRaw || typeof initDataRaw !== 'string') {
    return { checked: false, valid: null };
  }
  try {
    const params = new URLSearchParams(initDataRaw);
    const hash = params.get('hash');
    if (!hash) return { checked: true, valid: false };
    params.delete('hash');
    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
    const valid = crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(expectedHash, 'hex'));
    return { checked: true, valid };
  } catch {
    return { checked: true, valid: false };
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sanitizeUserKey(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

const githubSyncState = {
  syncing: false,
  pending: false,
  lastPushAt: null,
  lastError: null,
  pushCount: 0
};
let githubSyncTimer = null;

function runGit(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: ROOT_DIR, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

async function flushGitHubSync() {
  if (githubSyncState.syncing) {
    githubSyncState.pending = true;
    return;
  }
  githubSyncState.syncing = true;
  githubSyncState.pending = false;
  try {
    await runGit(['add', 'data/users.json', 'data/events.jsonl']);
    let hasStagedChanges = false;
    try {
      await runGit(['diff', '--cached', '--quiet']);
    } catch {
      hasStagedChanges = true;
    }
    if (hasStagedChanges) {
      const db = readUsersDb();
      const count = Object.keys(db.users).length;
      await runGit(['commit', '-m', `chore: sync user data (${count} users)`]);
      await runGit(['push', 'origin', 'main']);
      githubSyncState.lastPushAt = new Date().toISOString();
      githubSyncState.lastError = null;
      githubSyncState.pushCount += 1;
      console.log(`GitHub sync pushed (${count} users)`);
    }
  } catch (err) {
    githubSyncState.lastError = (err.stderr || err.message || 'Git sync failed').toString().slice(0, 300);
    console.error('GitHub sync error:', githubSyncState.lastError);
  } finally {
    githubSyncState.syncing = false;
    if (githubSyncState.pending) {
      scheduleGitHubSync(1500);
    }
  }
}

function scheduleGitHubSync(delayMs = 4000) {
  clearTimeout(githubSyncTimer);
  githubSyncTimer = setTimeout(() => {
    flushGitHubSync();
  }, delayMs);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    try {
      const html = fs.readFileSync(INDEX_FILE, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(html);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: 'Could not read index.html' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    const db = readUsersDb();
    sendJson(res, 200, {
      ok: true,
      usersCount: Object.keys(db.users).length,
      uptimeSec: Math.round(process.uptime()),
      serverTime: new Date().toISOString(),
      githubSync: githubSyncState
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/user') {
    const userKey = sanitizeUserKey(reqUrl.searchParams.get('userKey'));
    if (!userKey) {
      sendJson(res, 400, { ok: false, error: 'Missing or invalid userKey' });
      return;
    }
    const db = readUsersDb();
    const record = db.users[userKey];
    if (!record) {
      sendJson(res, 404, { ok: false, error: 'User not found' });
      return;
    }
    sendJson(res, 200, { ok: true, user: record });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/users') {
    const db = readUsersDb();
    const list = Object.values(db.users).map((u) => ({
      userKey: u.userKey,
      name: u.profile?.name,
      tgId: u.telegram?.id || null,
      username: u.telegram?.username || null,
      city: u.profile?.homeCityName,
      tier: u.profile?.tier,
      locationMode: u.location?.mode,
      syncCount: u.audit?.syncCount || 0,
      lastSeenAt: u.audit?.lastSeenAt
    }));
    sendJson(res, 200, { ok: true, count: list.length, users: list });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/user/sync') {
    try {
      const body = await readJsonBody(req);
      const userKey = sanitizeUserKey(body.userKey);
      if (!userKey) {
        sendJson(res, 400, { ok: false, error: 'Missing or invalid userKey' });
        return;
      }

      const nowIso = new Date().toISOString();
      const db = readUsersDb();
      const existing = db.users[userKey] || {};
      const tgVerify = verifyTelegramInitData(body.initDataRaw);
      const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || null;

      const updated = {
        userKey,
        telegram: {
          ...(existing.telegram || {}),
          ...(body.telegram || {}),
          initDataPresent: Boolean(body.initDataRaw),
          initDataVerified: tgVerify.valid
        },
        profile: {
          ...(existing.profile || {}),
          ...(body.profile || {})
        },
        location: {
          ...(existing.location || {}),
          ...(body.location || {})
        },
        preferences: {
          ...(existing.preferences || {}),
          ...(body.preferences || {})
        },
        social: {
          ...(existing.social || {}),
          ...(body.social || {})
        },
        messages: body.messages !== undefined ? body.messages : (existing.messages || {}),
        clientMeta: {
          ...(existing.clientMeta || {}),
          ...(body.clientMeta || {}),
          lastIp: ip
        },
        audit: {
          firstSeenAt: existing.audit?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          syncCount: (existing.audit?.syncCount || 0) + 1,
          lastEvent: body.eventType || 'sync',
          lastReason: body.reason || null
        }
      };

      db.users[userKey] = updated;
      writeUsersDb(db);

      appendEvent({
        ts: nowIso,
        userKey,
        eventType: body.eventType || 'sync',
        reason: body.reason || null,
        extra: body.extra || null,
        location: updated.location,
        tier: updated.profile?.tier || 'free'
      });

      scheduleGitHubSync();

      sendJson(res, 200, {
        ok: true,
        user: updated,
        serverTime: nowIso
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message || 'Invalid request' });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

ensureStorage();
server.listen(PORT, HOST, () => {
  console.log(`map_miniapp server listening on http://localhost:${PORT}`);
});
