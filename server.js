'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const cfg = require('./lib/config');
const Store = require('./lib/store');
const V = require('./lib/validate');
const G = require('./lib/gemini');
const AI = require('./lib/ai');

const store = new Store(cfg.DATA_DIR);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

// ───────── helpers ─────────
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (_) { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
const clientIp = (req) =>
  (cfg.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) ||
  req.socket.remoteAddress || 'unknown';
const clientId = (req) => {
  const id = String(req.headers['x-client-id'] || '');
  return /^[A-Za-z0-9_-]{16,64}$/.test(id) ? id : null;
};

// Simple in-memory limiters (reset on restart)
const hits = new Map();
function rateOk(key, limit, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) { hits.set(key, arr); return false; }
  arr.push(now); hits.set(key, arr); return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 120000) hits.delete(k);
}, 60000).unref();

const daily = new Map();
function dailyOk(cid) {
  const day = new Date().toISOString().slice(0, 10);
  const d = daily.get(cid);
  if (!d || d.day !== day) { daily.set(cid, { day, n: 1 }); return true; }
  if (d.n >= cfg.dailyLimit) return false;
  d.n++; return true;
}

function aiGate(req, res) {
  const cid = clientId(req);
  if (!cid) { send(res, 400, { error: 'Missing client id' }); return null; }
  if (!G.aiEnabled()) {
    send(res, 503, { error: 'AI is not configured yet. Add GEMINI_API_KEY to the .env file and restart the server.', code: 'no_key' });
    return null;
  }
  if (!rateOk('ai:' + cid, 12, 60000) || !rateOk('aiip:' + clientIp(req), 40, 60000)) {
    send(res, 429, { error: 'Too many requests. Please wait a moment.' });
    return null;
  }
  if (!dailyOk(cid)) { send(res, 429, { error: 'Daily AI limit reached. Please come back tomorrow.' }); return null; }
  return cid;
}

// ───────── frontend serving (inject chat CSS + JS at response time) ─────────
let pageCache = { mtime: 0, html: '' };
function indexHtml() {
  const file = path.join(cfg.PUBLIC_DIR, 'index.html');
  const st = fs.statSync(file);
  if (st.mtimeMs !== pageCache.mtime) {
    const v = Math.floor(Math.max(
      st.mtimeMs,
      fs.statSync(path.join(cfg.PUBLIC_DIR, 'apex-integration.js')).mtimeMs,
    ));
    const inject = `<link rel="stylesheet" href="/apex-chat.css?v=${v}">\n<script src="/apex-integration.js?v=${v}"></script>\n`;
    const raw = fs.readFileSync(file, 'utf8');
    const i = raw.lastIndexOf('</body>');
    pageCache = { mtime: st.mtimeMs, html: i >= 0 ? raw.slice(0, i) + inject + raw.slice(i) : raw + inject };
  }
  return pageCache.html;
}

function serveStatic(req, res, pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
    return res.end(indexHtml());
  }
  const rel = path.normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  const file = path.join(cfg.PUBLIC_DIR, rel);
  if (!file.startsWith(cfg.PUBLIC_DIR + path.sep) || rel === 'index.html') {
    res.writeHead(404); return res.end('Not found');
  }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(buf);
  });
}

// ───────── API routes ─────────
async function api(req, res, pathname, query) {
  const m = req.method;

  if (pathname === '/api/health' && m === 'GET') {
    return send(res, 200, {
      ok: true,
      ai: G.aiEnabled(),
      webSearch: G.aiEnabled() && cfg.webSearch,
      model: G.aiEnabled() ? cfg.model : null,
      time: new Date().toISOString(),
    });
  }

  if (pathname === '/api/state') {
    const cid = clientId(req);
    if (!cid) return send(res, 400, { error: 'Missing client id' });
    if (m === 'GET') return send(res, 200, { state: store.get(cid) });
    if (m === 'PUT') {
      if (!rateOk('save:' + cid, 60, 60000)) return send(res, 429, { error: 'Too many saves' });
      const st = V.state(await readBody(req));
      if (!st) return send(res, 400, { error: 'Invalid state' });
      store.set(cid, st);
      return send(res, 200, { ok: true });
    }
    if (m === 'DELETE') { store.del(cid); return send(res, 200, { ok: true }); }
  }

  if (pathname === '/api/plan' && m === 'POST') {
    const cid = aiGate(req, res); if (!cid) return;
    const body = await readBody(req);
    const profile = V.profile(body.profile);
    const kcal = V.num(body.targetKcal, 800, 6000);
    if (!V.profileComplete(profile) || !kcal) return send(res, 400, { error: 'Incomplete profile' });
    try {
      return send(res, 200, { plan: await AI.buildPlan(profile, Math.round(kcal)) });
    } catch (e) {
      console.error('plan:', e.message, e.body || '');
      return send(res, 502, { error: G.friendlyError(e) });
    }
  }

  if (pathname === '/api/facts' && m === 'POST') {
    const cid = aiGate(req, res); if (!cid) return;
    const body = await readBody(req);
    const goal = ['loss', 'gain', 'army', 'police'].includes(body.goal) ? body.goal : null;
    if (!goal) return send(res, 400, { error: 'Invalid goal' });
    const force = ['Army', 'Navy', 'Air Force', 'Agniveer', 'Police', 'Paramilitary', 'Other service'].includes(body.force) ? body.force : null;
    try {
      const facts = await AI.liveFacts(goal, force);
      return send(res, 200, { facts, retrievedAt: new Date().toISOString(), live: true });
    } catch (e) {
      console.error('facts:', e.message, e.body || '');
      return send(res, 502, { error: G.friendlyError(e) });
    }
  }

  if (pathname === '/api/nutrition' && m === 'GET') {
    const cid = clientId(req);
    if (!cid) return send(res, 400, { error: 'Missing client id' });
    if (!rateOk('nut:' + cid, 20, 60000)) return send(res, 429, { error: 'Too many lookups. Please wait a moment.' });
    if (G.aiEnabled() && !dailyOk(cid)) return send(res, 429, { error: 'Daily AI limit reached.' });
    try {
      const r = await AI.nutrition(query.get('q'));
      return r ? send(res, 200, r) : send(res, 404, { error: 'No calorie data found. Type the kcal manually.' });
    } catch (e) {
      console.error('nutrition:', e.message);
      return send(res, 502, { error: G.friendlyError(e) });
    }
  }

  if (pathname === '/api/chat' && m === 'POST') {
    const cid = aiGate(req, res); if (!cid) return;
    const body = await readBody(req);
    const messages = V.chatMessages(body.messages);
    if (!messages.length) return send(res, 400, { error: 'Empty message' });
    const ctx = V.chatContext(body.context);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    const write = (o) => { if (!res.writableEnded) res.write('data: ' + JSON.stringify(o) + '\n\n'); };
    try {
      for await (const chunk of AI.chat(messages, ctx, ac.signal)) write(chunk);
      write({ t: 'done' });
    } catch (e) {
      if (!ac.signal.aborted) {
        console.error('chat:', e.message, e.body || '');
        write({ t: 'error', message: G.friendlyError(e) });
      }
    }
    return res.end();
  }

  return send(res, 404, { error: 'Not found' });
}

// ───────── server ─────────
const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  if (cfg.corsOrigin) {
    res.setHeader('access-control-allow-origin', cfg.corsOrigin);
    res.setHeader('access-control-allow-headers', 'content-type, x-client-id');
    res.setHeader('access-control-allow-methods', 'GET,POST,PUT,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }
  try {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname.startsWith('/api/')) return await api(req, res, u.pathname, u.searchParams);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, u.pathname);
  } catch (e) {
    if (res.headersSent) return res.end();
    const status = e.status || 500;
    if (status === 500) console.error(e);
    return send(res, status, { error: status === 500 ? 'Server error' : e.message });
  }
});

if (require.main === module) {
  server.listen(cfg.port, () => {
    console.log(`\n  ╔══════════════════════════════════════════╗`);
    console.log(`  ║   Apex Fit  →  http://localhost:${cfg.port}    ║`);
    console.log(`  ╚══════════════════════════════════════════╝`);
    console.log(G.aiEnabled()
      ? `  ✓ Gemini AI: ON  (model: ${cfg.model}, web search: ${cfg.webSearch ? 'ON' : 'OFF'})\n`
      : '  ✗ Gemini AI: OFF — add GEMINI_API_KEY to .env and restart.\n');
  });
  const bye = () => { store.flush(); process.exit(0); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}
// Vercel invokes this handler for each request; local development still uses server.listen().\nmodule.exports = (req, res) => server.emit('request', req, res);
