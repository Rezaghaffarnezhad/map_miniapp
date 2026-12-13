const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const PORT = Number(process.env.PORT) || 3015;
const HOST = process.env.HOST || '0.0.0.0';
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const DISABLE_GITHUB_SYNC = process.env.DISABLE_GITHUB_SYNC === '1';

const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const RELATIONS_FILE = path.join(DATA_DIR, 'relations.json');
const MESSAGES_FILE = path.join(DATA_DIR, 'messages.json');
const EVENTS_FILE = path.join(DATA_DIR, 'events.jsonl');
const INDEX_FILE = path.join(ROOT_DIR, 'index.html');

function ensureStorage() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, JSON.stringify({ users: {} }, null, 2), 'utf8');
  }
  if (!fs.existsSync(RELATIONS_FILE)) {
    fs.writeFileSync(RELATIONS_FILE, JSON.stringify({ relations: {} }, null, 2), 'utf8');
  }
  if (!fs.existsSync(MESSAGES_FILE)) {
    fs.writeFileSync(MESSAGES_FILE, JSON.stringify({ group: [], dm: [] }, null, 2), 'utf8');
  }
  if (!fs.existsSync(EVENTS_FILE)) {
    fs.writeFileSync(EVENTS_FILE, '', 'utf8');
  }
}

function readJsonFile(filePath, fallback) {
  ensureStorage();
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch (err) {
    console.error(`Failed to read ${path.basename(filePath)}:`, err.message);
  }
  return fallback;
}

function writeJsonFile(filePath, data) {
  ensureStorage();
  const tmpFile = filePath + '.tmp';
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function readUsersDb() {
  const db = readJsonFile(USERS_FILE, { users: {} });
  return db && db.users ? db : { users: {} };
}

function writeUsersDb(db) {
  writeJsonFile(USERS_FILE, db);
}

function readRelationsDb() {
  const db = readJsonFile(RELATIONS_FILE, { relations: {} });
  return db && db.relations ? db : { relations: {} };
}

function writeRelationsDb(db) {
  writeJsonFile(RELATIONS_FILE, db);
}

function readMessagesDb() {
  const db = readJsonFile(MESSAGES_FILE, { group: [], dm: [] });
  return {
    group: Array.isArray(db.group) ? db.group : [],
    dm: Array.isArray(db.dm) ? db.dm : []
  };
}

function writeMessagesDb(db) {
  writeJsonFile(MESSAGES_FILE, db);
}

function appendEvent(entry) {
  ensureStorage();
  fs.appendFileSync(EVENTS_FILE, JSON.stringify(entry) + '\n', 'utf8');
}

function relationKey(a, b) {
  return [a, b].sort().join('::');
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

function cleanText(raw, maxLen = 200) {
  return String(raw || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

const githubSyncState = {
  enabled: !DISABLE_GITHUB_SYNC,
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
  if (DISABLE_GITHUB_SYNC) return;
  if (githubSyncState.syncing) {
    githubSyncState.pending = true;
    return;
  }
  githubSyncState.syncing = true;
  githubSyncState.pending = false;
  try {
    await runGit(['add', 'data/users.json', 'data/relations.json', 'data/messages.json', 'data/events.jsonl']);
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
  if (DISABLE_GITHUB_SYNC) return;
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
    } catch {
      sendJson(res, 500, { ok: false, error: 'Could not read index.html' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    const db = readUsersDb();
    const msgs = readMessagesDb();
    sendJson(res, 200, {
      ok: true,
      usersCount: Object.keys(db.users).length,
      groupMessagesCount: msgs.group.length,
      dmMessagesCount: msgs.dm.length,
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
      lat: u.location?.lat,
      lng: u.location?.lng,
      syncCount: u.audit?.syncCount || 0,
      lastSeenAt: u.audit?.lastSeenAt
    }));
    sendJson(res, 200, { ok: true, count: list.length, users: list });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/peers') {
    const userKey = sanitizeUserKey(reqUrl.searchParams.get('userKey'));
    if (!userKey) {
      sendJson(res, 400, { ok: false, error: 'Missing or invalid userKey' });
      return;
    }
    const db = readUsersDb();
    const relDb = readRelationsDb();
    const me = db.users[userKey];
    const myBlocked = new Set(me?.social?.blockedIds || []);

    const peers = Object.values(db.users)
      .filter((u) => {
        if (!u || u.userKey === userKey) return false;
        if (u.preferences?.ghost) return false;
        if (myBlocked.has(u.userKey)) return false;
        const theirBlocked = new Set(u.social?.blockedIds || []);
        if (theirBlocked.has(userKey)) return false;
        return typeof u.location?.lat === 'number' && typeof u.location?.lng === 'number';
      })
      .map((u) => {
        const rk = relationKey(userKey, u.userKey);
        const rel = relDb.relations[rk];
        let state = 'none';
        if (rel) {
          if (rel.status === 'accepted') state = 'accepted';
          else if (rel.status === 'pending') {
            state = rel.initiator === userKey ? 'out' : 'in';
          }
        }
        return {
          id: u.userKey,
          isReal: true,
          name: u.profile?.name || 'کاربر',
          gender: u.profile?.gender === 'f' ? 'f' : 'm',
          mask: u.profile?.mask || '🦊',
          mood: u.profile?.mood || '☕',
          homeCityId: u.profile?.homeCityId || 'tehran_center',
          lat: u.location.lat,
          lng: u.location.lng,
          state,
          isVip: Boolean(u.profile?.isVip),
          isBoosted: Boolean(u.profile?.isBoosted),
          acceptRequests: u.preferences?.acceptRequests !== false,
          lastSeenAt: u.audit?.lastSeenAt || null
        };
      });

    sendJson(res, 200, { ok: true, peers });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/messages') {
    const userKey = sanitizeUserKey(reqUrl.searchParams.get('userKey'));
    if (!userKey) {
      sendJson(res, 400, { ok: false, error: 'Missing or invalid userKey' });
      return;
    }
    const msgsDb = readMessagesDb();
    const group = msgsDb.group.slice(-60).map((m) => ({
      id: m.id,
      who: m.who,
      g: m.g,
      mine: m.fromKey === userKey,
      text: m.text,
      ts: m.ts
    }));
    const dm = msgsDb.dm
      .filter((m) => m.fromKey === userKey || m.toKey === userKey)
      .slice(-120)
      .map((m) => ({
        id: m.id,
        peerId: m.fromKey === userKey ? m.toKey : m.fromKey,
        who: m.who,
        g: m.g,
        mine: m.fromKey === userKey,
        text: m.text,
        ts: m.ts
      }));
    sendJson(res, 200, { ok: true, group, dm });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/social/request') {
    try {
      const body = await readJsonBody(req);
      const fromKey = sanitizeUserKey(body.fromKey);
      const toKey = sanitizeUserKey(body.toKey);
      if (!fromKey || !toKey || fromKey === toKey) {
        sendJson(res, 400, { ok: false, error: 'Invalid fromKey or toKey' });
        return;
      }
      const relDb = readRelationsDb();
      const rk = relationKey(fromKey, toKey);
      const cur = relDb.relations[rk];
      if (!cur || cur.status !== 'accepted') {
        relDb.relations[rk] = {
          a: rk.split('::')[0],
          b: rk.split('::')[1],
          status: 'pending',
          initiator: fromKey,
          updatedAt: new Date().toISOString()
        };
        writeRelationsDb(relDb);
        appendEvent({ ts: new Date().toISOString(), userKey: fromKey, eventType: 'social_request', extra: { toKey } });
        scheduleGitHubSync();
      }
      sendJson(res, 200, { ok: true, relation: relDb.relations[rk] });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/social/decide') {
    try {
      const body = await readJsonBody(req);
      const userKey = sanitizeUserKey(body.userKey);
      const peerKey = sanitizeUserKey(body.peerKey);
      const accept = Boolean(body.accept);
      if (!userKey || !peerKey) {
        sendJson(res, 400, { ok: false, error: 'Invalid userKey or peerKey' });
        return;
      }
      const relDb = readRelationsDb();
      const rk = relationKey(userKey, peerKey);
      const nowIso = new Date().toISOString();
      relDb.relations[rk] = {
        a: rk.split('::')[0],
        b: rk.split('::')[1],
        status: accept ? 'accepted' : 'rejected',
        initiator: relDb.relations[rk]?.initiator || peerKey,
        updatedAt: nowIso
      };
      writeRelationsDb(relDb);

      if (accept) {
        const db = readUsersDb();
        const u = db.users[userKey];
        const msgsDb = readMessagesDb();
        msgsDb.dm.push({
          id: 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
          fromKey: userKey,
          toKey: peerKey,
          who: u?.profile?.mask || '🦊',
          g: u?.profile?.gender || 'm',
          text: '🔓 • ✓',
          ts: nowIso
        });
        if (msgsDb.dm.length > 500) msgsDb.dm = msgsDb.dm.slice(-500);
        writeMessagesDb(msgsDb);
      }

      appendEvent({ ts: nowIso, userKey, eventType: 'social_decide', extra: { peerKey, accept } });
      scheduleGitHubSync();
      sendJson(res, 200, { ok: true, relation: relDb.relations[rk] });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/social/block') {
    try {
      const body = await readJsonBody(req);
      const userKey = sanitizeUserKey(body.userKey);
      const peerKey = sanitizeUserKey(body.peerKey);
      if (!userKey || !peerKey) {
        sendJson(res, 400, { ok: false, error: 'Invalid userKey or peerKey' });
        return;
      }
      const db = readUsersDb();
      if (db.users[userKey]) {
        const list = new Set(db.users[userKey].social?.blockedIds || []);
        list.add(peerKey);
        db.users[userKey].social = { ...(db.users[userKey].social || {}), blockedIds: Array.from(list) };
        writeUsersDb(db);
      }
      const relDb = readRelationsDb();
      const rk = relationKey(userKey, peerKey);
      if (relDb.relations[rk]) {
        delete relDb.relations[rk];
        writeRelationsDb(relDb);
      }
      appendEvent({ ts: new Date().toISOString(), userKey, eventType: 'social_block', extra: { peerKey } });
      scheduleGitHubSync();
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/messages/send') {
    try {
      const body = await readJsonBody(req);
      const fromKey = sanitizeUserKey(body.fromKey);
      const toKey = body.toKey ? sanitizeUserKey(body.toKey) : '';
      const type = body.type === 'group' ? 'group' : 'dm';
      const text = cleanText(body.text, 200);
      if (!fromKey || !text) {
        sendJson(res, 400, { ok: false, error: 'Invalid fromKey or empty text' });
        return;
      }
      const db = readUsersDb();
      const sender = db.users[fromKey];
      const who = cleanText(body.who || sender?.profile?.mask || '🦊', 8);
      const g = (body.g || sender?.profile?.gender) === 'f' ? 'f' : 'm';
      const nowIso = new Date().toISOString();
      const msgObj = {
        id: 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        fromKey,
        toKey: type === 'dm' ? toKey : null,
        who,
        g,
        text,
        ts: nowIso
      };

      const msgsDb = readMessagesDb();
      if (type === 'group') {
        msgsDb.group.push(msgObj);
        if (msgsDb.group.length > 200) msgsDb.group = msgsDb.group.slice(-200);
      } else {
        if (!toKey) {
          sendJson(res, 400, { ok: false, error: 'Missing toKey for DM' });
          return;
        }
        msgsDb.dm.push(msgObj);
        if (msgsDb.dm.length > 500) msgsDb.dm = msgsDb.dm.slice(-500);
      }
      writeMessagesDb(msgsDb);

      appendEvent({ ts: nowIso, userKey: fromKey, eventType: 'send_message', extra: { type, toKey: toKey || null, text } });
      scheduleGitHubSync();
      sendJson(res, 200, { ok: true, message: msgObj });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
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
