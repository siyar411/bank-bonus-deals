const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bbd-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.NO_SEED = '1';
const { server } = require('../server');
const { db } = require('../lib/db');
const { findSensitive } = require('../lib/guard');

let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const call = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const goodDeal = {
  kind: 'bank', institution: 'Example Bank', product: 'Checking', bonus_amount: '300', dd_amount: '1,000',
  days_to_complete: '90', keep_open_days: '180', eligibility_months: '24',
  source_url: 'https://example.com/offer', last_checked: '2026-12-20',
};

test('guard blocks sensitive data and allows normal text', () => {
  assert.ok(findSensitive('my ssn 123-45-6789'));
  assert.ok(findSensitive('4111 1111 1111 1111'));
  assert.ok(findSensitive('acct 123456789012'));
  assert.ok(findSensitive('password: hunter2'));
  assert.ok(findSensitive('account number 5555'));
  assert.equal(findSensitive('2 direct deposits totaling $1,000 within 90 days, opened 2026-12-20'), null);
  assert.equal(findSensitive('Call 800-555-1234 to close'), null);
});

test('deal needs a source link and last-checked date', async () => {
  assert.equal((await call('POST', '/api/deals', { ...goodDeal, source_url: '' })).status, 400);
  assert.equal((await call('POST', '/api/deals', { ...goodDeal, source_url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await call('POST', '/api/deals', { ...goodDeal, last_checked: '' })).status, 400);
  const ok = await call('POST', '/api/deals', goodDeal);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.dd_amount, 1000);
});

test('cards must have no annual fee; business is refused', async () => {
  const card = { ...goodDeal, kind: 'card', dd_amount: '', spend_amount: '500', bonus_amount: '200' };
  assert.equal((await call('POST', '/api/deals', { ...card, annual_fee: '95' })).status, 400);
  assert.equal((await call('POST', '/api/deals', { ...card, is_business: true })).status, 400);
  assert.equal((await call('POST', '/api/deals', card)).status, 200);
});

test('sensitive text is refused by the server', async () => {
  const r = await call('POST', '/api/deals', { ...goodDeal, notes: 'login: bob password: x' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /never stores/);
  const t = await call('POST', '/api/tracker', { kind: 'bank', institution: 'X', notes: 'acct 9876543210' });
  assert.equal(t.status, 400);
});

test('tracker fills dates from the deal and stays private per person', async () => {
  const deal = (await call('GET', '/api/deals')).data.find((d) => d.kind === 'bank');
  const r = await call('POST', '/api/tracker', { deal_id: deal.id, opened_on: '2026-01-01' });
  assert.equal(r.status, 200);
  assert.equal(r.data.dd_deadline, '2026-04-01');
  assert.equal(r.data.keep_open_until, '2026-06-30');
  assert.equal(r.data.eligible_again_on, '2028-01-01');
  // Someone else's row is invisible and untouchable.
  db.prepare(`INSERT INTO users (id, display_name) VALUES (2, 'Friend')`).run();
  const other = db.prepare(`INSERT INTO tracker (user_id, kind, institution) VALUES (2, 'bank', 'Secret Bank')`).run();
  const mine = (await call('GET', '/api/tracker')).data;
  assert.ok(mine.every((x) => x.user_id === 1));
  assert.equal((await call('PUT', `/api/tracker/${other.lastInsertRowid}`, { kind: 'bank', institution: 'Hacked' })).status, 404);
  assert.equal((await call('DELETE', `/api/tracker/${other.lastInsertRowid}`)).status, 404);
});

test('answers, plan and progress are saved and can be cleared', async () => {
  assert.deepEqual((await call('GET', '/api/profile')).data, { saved: false });
  const body = { haveBanks: ['Chase'], dd: 3000, progress: { 'x-1': ['2026-12-20', null, null, null] }, plan: { start: '2026-12-20', rows: [] } };
  assert.equal((await call('PUT', '/api/profile', body)).status, 200);
  const got = (await call('GET', '/api/profile')).data;
  assert.equal(got.saved, true);
  assert.deepEqual(got.haveBanks, ['Chase']);
  assert.equal(got.progress['x-1'][0], '2026-12-20');
  assert.equal((await call('PUT', '/api/profile', { otherBanks: 'acct 123456789012' })).status, 400);
  await call('DELETE', '/api/profile');
  assert.equal((await call('GET', '/api/profile')).data.saved, false);
});

test('update files replace researched deals only when newer, and are checked', async () => {
  const deal = { ...goodDeal, slug: 'example-300' };
  const ok = await call('POST', '/api/deals/import', { version: 20270101, deals: [deal, { ...deal, slug: 'example-500', bonus_amount: 500 }] });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.count, 2);
  assert.equal((await call('GET', '/api/deals/version')).data.version, 20270101);
  assert.equal((await call('POST', '/api/deals/import', { version: 20261201, deals: [deal] })).status, 400, 'older list refused');
  assert.equal((await call('POST', '/api/deals/import', { version: 20270201, deals: [{ ...deal, source_url: '' }] })).status, 400, 'deal without source refused');
  assert.equal((await call('POST', '/api/deals/import', { version: 20270201, deals: [{ ...deal, kind: 'card', annual_fee: 95 }] })).status, 400, 'fee card refused');
  const slugs = (await call('GET', '/api/deals')).data.map((d) => d.slug);
  assert.ok(slugs.includes('example-300') && slugs.includes('example-500'));
});

test('the shipped deal list is valid', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'deals.json'), 'utf8'));
  assert.ok(seed.version > 0 && seed.deals.length > 0);
  for (const d of seed.deals) {
    assert.ok(/^https?:\/\//.test(d.source_url), `${d.slug} has a source`);
    assert.match(d.last_checked, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(d.slug, 'has an id');
    if (d.kind === 'card') assert.equal(d.annual_fee, 0);
    for (const [k, v] of Object.entries(d)) if (typeof v === 'string' && k !== 'source_url' && k !== 'doc_url') assert.equal(findSensitive(v), null, `${d.slug}.${k} has nothing sensitive`);
  }
  assert.equal(new Set(seed.deals.map((d) => d.slug)).size, seed.deals.length, 'ids are unique');
});
