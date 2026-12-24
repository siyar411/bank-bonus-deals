// Bank Bonus Deals: one small web server, no outside packages.
// Start with: npm start   (then open http://localhost:3000)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { db, replaceResearched, dealsVersion } = require('./lib/db');
const Guard = require('./lib/guard');
require('./lib/icons').ensureIcons(path.join(__dirname, 'public', 'icons'));

const PORT = Number(process.env.PORT) || 3000;
// Local only by default. When hosted online, set HOST=0.0.0.0.
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC = path.join(__dirname, 'public');

// ---------- who is asking ----------
// Single user for now. When accounts are added, this is the only place that changes:
// it will read the signed-in person from their session cookie.
// For now there are no passwords: this app only runs on one Mac, and the person is picked in the app
// (?person=<id>). When accounts are added, this becomes the signed-in person from their session.
function currentUserId(req) {
  const id = Number(new URL(req.url, 'http://x').searchParams.get('person')) || 1;
  return db.prepare('SELECT id FROM users WHERE id = ?').get(id) ? id : 1;
}

// ---------- validation ----------
class BadRequest extends Error {}
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function str(v, max = 500) {
  if (v == null) return '';
  const s = String(v).trim();
  if (s.length > max) throw new BadRequest(`Text too long (max ${max} characters)`);
  return s;
}
function money(v, label) {
  if (v === '' || v == null) return null;
  const n = Math.round(Number(String(v).replace(/[$,\s]/g, '')));
  if (!Number.isFinite(n) || n < 0 || n > 10000000) throw new BadRequest(`${label} must be a dollar amount`);
  return n;
}
function int(v, label) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 3650) throw new BadRequest(`${label} must be a whole number`);
  return n;
}
function date(v, label) {
  if (v === '' || v == null) return null;
  const s = String(v).trim();
  if (!DATE.test(s) || isNaN(Date.parse(s))) throw new BadRequest(`${label} must be a date`);
  return s;
}
function bool(v) { return v === true || v === 1 || v === '1' || v === 'on' || v === 'true' ? 1 : 0; }
function addDays(d, n) {
  if (!d || n == null) return null;
  const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
function addMonths(d, n) {
  if (!d || n == null) return null;
  const t = new Date(d + 'T00:00:00Z'); t.setUTCMonth(t.getUTCMonth() + n);
  return t.toISOString().slice(0, 10);
}
function blockSensitive(body, skip = []) {
  const hit = Guard.checkObject(body, skip);
  if (hit) throw new BadRequest(`Not saved: the "${hit.field}" field ${hit.reason}. ` +
    `This app never stores logins, passwords, account or card numbers, or SSNs.`);
}

function cleanDeal(b) {
  blockSensitive(b, ['source_url', 'doc_url']);
  const kind = b.kind === 'card' ? 'card' : b.kind === 'bank' ? 'bank' : null;
  if (!kind) throw new BadRequest('Pick Bank account or Credit card');
  const institution = str(b.institution, 100);
  if (!institution) throw new BadRequest('Bank or card issuer is required');
  const bonus = money(b.bonus_amount, 'Bonus');
  if (!bonus) throw new BadRequest('Bonus amount is required');
  const source_url = str(b.source_url, 1000);
  try {
    const u = new URL(source_url);
    if (!/^https?:$/.test(u.protocol)) throw 0;
  } catch { throw new BadRequest('A source link (starting with https://) is required'); }
  const last_checked = date(b.last_checked, 'Last checked');
  if (!last_checked) throw new BadRequest('Date last checked is required');
  const annual_fee = money(b.annual_fee, 'Annual fee') || 0;
  if (kind === 'card' && annual_fee > 0) throw new BadRequest('Only no-annual-fee cards belong on this board');
  if (bool(b.is_business)) throw new BadRequest('Business accounts and cards are not included on this board');
  return {
    kind, institution, product: str(b.product, 120), bonus_amount: bonus,
    dd_amount: money(b.dd_amount, 'Direct deposit'), spend_amount: money(b.spend_amount, 'Spend'),
    days_to_complete: int(b.days_to_complete, 'Days to complete'),
    keep_open_days: int(b.keep_open_days, 'Keep open days'),
    eligibility_months: int(b.eligibility_months, 'Eligible again after (months)'),
    eligibility_note: str(b.eligibility_note, 1000), annual_fee,
    monthly_fee_note: str(b.monthly_fee_note, 800), requirements: str(b.requirements, 2000),
    availability: str(b.availability, 500), expires_on: date(b.expires_on, 'Offer ends'),
    source_url, last_checked, notes: str(b.notes, 1000),
    verified: bool(b.verified), verify_note: str(b.verify_note, 1500),
    payout_days: int(b.payout_days, 'Payout days'), payout_from: b.payout_from === 'window_end' ? 'window_end' : 'requirement',
    payout_note: str(b.payout_note, 800),
    slug: str(b.slug ?? b.id, 120) || null,
    req_type: ['direct_deposit', 'new_money', 'spend', 'activity'].includes(b.req_type) ? b.req_type : (kind === 'card' ? 'spend' : 'direct_deposit'),
    deposit_amount: money(b.deposit_amount, 'Deposit'), hold_days: int(b.hold_days, 'Hold days'),
    excl_group: str(b.excl_group, 80), regions: str(b.regions, 80),
    doc_url: /^https?:\/\//.test(String(b.doc_url || '')) ? str(b.doc_url, 1000) : '',
  };
}

// A deal list ({ version, deals: [...] }) from seed/deals.json or an update file.
// Every deal goes through the same checks as one typed in; one bad deal rejects the file.
function cleanDealList(j) {
  const version = Number(j && j.version);
  if (!Number.isFinite(version) || version <= 0) throw new BadRequest('This is not a Bank Bonus Deals update file (no version)');
  if (!Array.isArray(j.deals) || !j.deals.length) throw new BadRequest('The update file has no deals');
  const deals = j.deals.map((d, i) => {
    try { return cleanDeal(d); } catch (e) { throw new BadRequest(`Deal ${i + 1} (${(d && d.institution) || '?'}): ${e.message}`); }
  });
  return { version, deals };
}
function loadSeed() {
  const file = path.join(__dirname, 'seed', 'deals.json');
  if (process.env.NO_SEED || !fs.existsSync(file)) return;
  try {
    const { version, deals } = cleanDealList(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (version > dealsVersion()) replaceResearched(deals, version);
  } catch (e) { console.error('Could not load seed/deals.json, keeping the deals you had:', e.message); }
}
loadSeed();

function cleanTracker(b, deal) {
  blockSensitive(b);
  const kind = b.kind === 'card' ? 'card' : b.kind === 'bank' ? 'bank' : (deal && deal.kind);
  if (!kind) throw new BadRequest('Pick Bank account or Credit card');
  const institution = str(b.institution, 100) || (deal && deal.institution) || '';
  if (!institution) throw new BadRequest('Bank or card issuer is required');
  const t = {
    kind, institution, deal_id: deal ? deal.id : null,
    product: str(b.product, 120) || (deal && deal.product) || '',
    bonus_amount: money(b.bonus_amount, 'Bonus') ?? (deal && deal.bonus_amount) ?? null,
    opened_on: date(b.opened_on, 'Opened'),
    dd_amount: money(b.dd_amount, 'Direct deposit') ?? (deal && deal.dd_amount) ?? null,
    dd_deadline: date(b.dd_deadline, 'Direct deposit deadline'),
    dd_done: bool(b.dd_done),
    spend_amount: money(b.spend_amount, 'Spend') ?? (deal && deal.spend_amount) ?? null,
    spend_deadline: date(b.spend_deadline, 'Spend deadline'),
    spend_done: bool(b.spend_done),
    bonus_received_on: date(b.bonus_received_on, 'Bonus received'),
    keep_open_until: date(b.keep_open_until, 'Keep open until'),
    closed_on: date(b.closed_on, 'Closed'),
    eligible_again_on: date(b.eligible_again_on, 'Eligible again'),
    notes: str(b.notes, 1000),
  };
  // Fill in dates the deal's rules let us work out, unless the person typed their own.
  if (deal && t.opened_on) {
    const due = addDays(t.opened_on, deal.days_to_complete);
    if (!t.dd_deadline && t.dd_amount) t.dd_deadline = due;
    if (!t.spend_deadline && t.spend_amount) t.spend_deadline = due;
    if (!t.keep_open_until) t.keep_open_until = addDays(t.opened_on, deal.keep_open_days);
    if (!t.eligible_again_on) t.eligible_again_on = addMonths(t.closed_on || t.opened_on, deal.eligibility_months);
  }
  return t;
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern + '$'), fn });

// ---------- people in this household ----------
function cleanName(b) {
  blockSensitive({ name: b.name });
  const name = str(b.name, 40);
  if (!name) throw new BadRequest('Type a name');
  return name;
}
// Everyone's received and planned bonuses, for the household tracker.
route('GET', '/api/people', () => db.prepare(`SELECT u.id, u.display_name AS name, p.data FROM users u
  LEFT JOIN profile p ON p.user_id = u.id ORDER BY u.id`).all().map((r) => {
  let received = [], planned = 0, banks = 0;
  try {
    const d = JSON.parse(r.data || '{}');
    received = Object.values(d.received || {});
    const rows = (d.plan && Array.isArray(d.plan.rows)) ? d.plan.rows : [];
    banks = rows.length;
    planned = rows.reduce((t, x) => t + (Number(x && x.snap && x.snap.bonus_amount) || 0), 0);
  } catch {}
  return { id: r.id, name: r.name, received, planned, banks };
}));
route('POST', '/api/people', (_req, body) => {
  const r = db.prepare('INSERT INTO users (display_name) VALUES (?)').run(cleanName(body));
  return { id: Number(r.lastInsertRowid), name: cleanName(body) };
});
route('PUT', '/api/people/(\\d+)', (_req, body, id) => {
  const r = db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(cleanName(body), id);
  return r.changes ? { ok: true } : null;
});

route('GET', '/api/me', (req) => db.prepare('SELECT id, display_name FROM users WHERE id = ?').get(currentUserId(req)));

route('GET', '/api/deals', () =>
  db.prepare('SELECT * FROM deals WHERE archived = 0 ORDER BY bonus_amount DESC, institution').all());

route('POST', '/api/deals', (req, body) => {
  const d = cleanDeal(body);
  const cols = Object.keys(d);
  const r = db.prepare(`INSERT INTO deals (${cols.join(',')}, added_by) VALUES (${cols.map(() => '?').join(',')}, ?)`)
    .run(...Object.values(d), currentUserId(req));
  return db.prepare('SELECT * FROM deals WHERE id = ?').get(r.lastInsertRowid);
});

route('PUT', '/api/deals/(\\d+)', (req, body, id) => {
  const d = cleanDeal(body);
  const sets = Object.keys(d).map((k) => `${k} = ?`).join(', ');
  const r = db.prepare(`UPDATE deals SET ${sets}, updated_at = datetime('now') WHERE id = ? AND archived = 0`)
    .run(...Object.values(d), id);
  if (!r.changes) return null;
  return db.prepare('SELECT * FROM deals WHERE id = ?').get(id);
});

// "Remove" hides a deal from the board but keeps it so trackers that point to it still work.
route('DELETE', '/api/deals/(\\d+)', (_req, _b, id) => {
  const r = db.prepare(`UPDATE deals SET archived = 1, updated_at = datetime('now') WHERE id = ?`).run(id);
  return r.changes ? { ok: true } : null;
});

route('GET', '/api/deals/version', () => ({ version: dealsVersion() }));

// Load a newer deal list (the update file). Older or same-version files are refused.
route('POST', '/api/deals/import', (_req, body) => {
  const { version, deals } = cleanDealList(body);
  if (version <= dealsVersion()) throw new BadRequest(`You already have this list or a newer one (version ${dealsVersion()}).`);
  replaceResearched(deals, version);
  return { ok: true, version, count: deals.length };
});

// ---------- saved answers, plan and progress (private to each person) ----------
route('GET', '/api/profile', (req) => {
  const r = db.prepare('SELECT data, updated_at FROM profile WHERE user_id = ?').get(currentUserId(req));
  return r ? { saved: true, updated_at: r.updated_at, ...JSON.parse(r.data) } : { saved: false };
});
route('PUT', '/api/profile', (req, body) => {
  blockSensitive({ 'banks you typed': [].concat(body.otherBanks || []).join(', '),
    'received notes': Object.values(body.received || {}).map((x) => (x && x.name) || '').join(', ') });
  const data = JSON.stringify(body);
  if (data.length > 200_000) throw new BadRequest('Too much data');
  db.prepare(`INSERT INTO profile (user_id, data) VALUES (?, ?)
    ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`).run(currentUserId(req), data);
  return { ok: true };
});
route('DELETE', '/api/profile', (req) => {
  db.prepare('DELETE FROM profile WHERE user_id = ?').run(currentUserId(req));
  return { ok: true };
});

route('GET', '/api/tracker', (req) =>
  db.prepare('SELECT * FROM tracker WHERE user_id = ? ORDER BY closed_on IS NOT NULL, opened_on DESC, id DESC')
    .all(currentUserId(req)));

function loadDeal(id) {
  if (id === '' || id == null) return null;
  const deal = db.prepare('SELECT * FROM deals WHERE id = ?').get(Number(id));
  if (!deal) throw new BadRequest('That deal no longer exists');
  return deal;
}

route('POST', '/api/tracker', (req, body) => {
  const t = cleanTracker(body, loadDeal(body.deal_id));
  const cols = Object.keys(t);
  const r = db.prepare(`INSERT INTO tracker (${cols.join(',')}, user_id) VALUES (${cols.map(() => '?').join(',')}, ?)`)
    .run(...Object.values(t), currentUserId(req));
  return db.prepare('SELECT * FROM tracker WHERE id = ?').get(r.lastInsertRowid);
});

route('PUT', '/api/tracker/(\\d+)', (req, body, id) => {
  const uid = currentUserId(req);
  const existing = db.prepare('SELECT * FROM tracker WHERE id = ? AND user_id = ?').get(id, uid);
  if (!existing) return null;
  const t = cleanTracker(body, loadDeal(body.deal_id ?? existing.deal_id));
  const sets = Object.keys(t).map((k) => `${k} = ?`).join(', ');
  db.prepare(`UPDATE tracker SET ${sets}, updated_at = datetime('now') WHERE id = ? AND user_id = ?`)
    .run(...Object.values(t), id, uid);
  return db.prepare('SELECT * FROM tracker WHERE id = ?').get(id);
});

route('DELETE', '/api/tracker/(\\d+)', (req, _b, id) => {
  const r = db.prepare('DELETE FROM tracker WHERE id = ? AND user_id = ?').run(id, currentUserId(req));
  return r.changes ? { ok: true } : null;
});

// ---------- plumbing ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'",
};

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2_000_000) { reject(new BadRequest('Too much data')); req.destroy(); } });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { const j = JSON.parse(raw); resolve(j && typeof j === 'object' ? j : {}); }
      catch { reject(new BadRequest('Could not read the form')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  if (p === '/guard.js') return sendFile(res, path.join(__dirname, 'lib', 'guard.js'));
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendFile(res, path.join(PUBLIC, 'index.html')); // single-page app
    sendFile(res, file);
  });
}
function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res);
  // Only accept writes from this app's own pages.
  if (req.method !== 'GET' && req.headers['content-type']?.split(';')[0] !== 'application/json')
    return send(res, 415, { error: 'Expected JSON' });
  for (const r of routes) {
    const m = r.method === req.method && url.pathname.match(r.re);
    if (!m) continue;
    try {
      const body = req.method === 'GET' ? {} : await readBody(req);
      const out = r.fn(req, body, m[1] && Number(m[1]));
      return out == null ? send(res, 404, { error: 'Not found' }) : send(res, 200, out);
    } catch (e) {
      if (e instanceof BadRequest) return send(res, 400, { error: e.message });
      console.error(e);
      return send(res, 500, { error: 'Something went wrong' });
    }
  }
  send(res, 404, { error: 'Not found' });
});

if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`Bank Bonus Deals is running: open http://localhost:${PORT}`));
}
module.exports = { server };
