'use strict';
// Website version only: stands in for the Mac app's small server, so the same app runs as a plain
// website. Everything is kept in this browser (localStorage) and never sent anywhere. The deals list
// is the deals.json file published with the site.
(function () {
  window.BBD_WEB = true;
  const KEY = 'bbd-web-v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const db = Object.assign({ people: [{ id: 1, name: 'Me' }], nextId: 2, profiles: {}, deals: null }, load());
  const persist = () => {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch { throw new Error("This browser's storage is full or turned off, so nothing could be saved."); }
  };

  class Bad extends Error {}
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const sensitive = (fields) => {
    for (const [label, v] of Object.entries(fields)) {
      const why = window.Guard && window.Guard.findSensitive(v);
      if (why) throw new Bad(`Not saved: ${label} ${why}. This app only keeps bank names, amounts and dates.`);
    }
  };
  const cleanName = (b) => {
    const name = String((b && b.name) || '').trim().slice(0, 40);
    if (!name) throw new Bad('Type a name');
    sensitive({ name });
    return name;
  };

  // A deals file: newer version than what's loaded, and every deal has the basics plus a source link.
  const okUrl = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
  function cleanDeals(j) {
    if (!j || !Array.isArray(j.deals) || !Number(j.version)) throw new Bad('Not a deals file');
    if (j.deals.length > 1000) throw new Bad('Too many deals in that file');
    j.deals.forEach((d, i) => {
      const where = `Deal ${i + 1}`;
      if (!d || typeof d.institution !== 'string' || !d.institution.trim()) throw new Bad(`${where}: needs a bank name`);
      if (!(Number(d.bonus_amount) >= 0)) throw new Bad(`${where}: bonus must be a dollar amount`);
      if (!okUrl(d.source_url)) throw new Bad(`${where}: needs a source link`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.last_checked || ''))) throw new Bad(`${where}: needs the date it was last checked`);
      sensitive({ [`${where} requirements`]: d.requirements || '', [`${where} notes`]: d.eligibility_note || '' });
    });
    return { version: Number(j.version), deals: j.deals };
  }
  let shipped = null;
  async function deals() {
    if (!shipped) shipped = await realFetch('deals.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({ version: 0, deals: [] }));
    // Use an update file the person loaded only while it's newer than the one published with the site.
    return db.deals && db.deals.version > shipped.version ? db.deals : shipped;
  }

  async function handle(method, path, q, body) {
    const person = Number(q.get('person')) || 1;
    if (method === 'GET' && path === '/api/deals') return (await deals()).deals;
    if (method === 'GET' && path === '/api/deals/version') return { version: (await deals()).version };
    if (method === 'POST' && path === '/api/deals/import') {
      const d = cleanDeals(body), cur = await deals();
      if (d.version <= cur.version) throw new Bad(`You already have this deals list or a newer one (version ${cur.version}).`);
      db.deals = d; persist();
      return { ok: true, version: d.version, count: d.deals.length };
    }
    if (method === 'GET' && path === '/api/people') return db.people.map((p) => {
      const prof = db.profiles[p.id] || {}, rows = (prof.plan && prof.plan.rows) || [];
      return { id: p.id, name: p.name, received: Object.values(prof.received || {}), banks: rows.length,
        planned: rows.reduce((t, r) => t + (Number(r && r.snap && r.snap.bonus_amount) || 0), 0) };
    });
    if (method === 'POST' && path === '/api/people') {
      const p = { id: db.nextId++, name: cleanName(body) };
      db.people.push(p); persist(); return p;
    }
    const m = path.match(/^\/api\/people\/(\d+)$/);
    if (method === 'PUT' && m) {
      const p = db.people.find((x) => x.id === Number(m[1]));
      if (!p) return null;
      p.name = cleanName(body); persist(); return { ok: true };
    }
    if (path === '/api/profile') {
      if (method === 'GET') { const p = db.profiles[person]; return p ? { saved: true, ...p } : { saved: false }; }
      if (method === 'DELETE') { delete db.profiles[person]; persist(); return { ok: true }; }
      if (method === 'PUT') {
        sensitive({ 'banks you typed': [].concat(body.otherBanks || []).join(', '),
          'received notes': Object.values(body.received || {}).map((x) => (x && x.name) || '').join(', ') });
        if (JSON.stringify(body).length > 400000) throw new Bad('Too much data');
        db.profiles[person] = body; persist(); return { ok: true };
      }
    }
    return undefined;
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async function (input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const i = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || i < 0) return realFetch(input, init);
    const path = url.pathname.slice(i), method = (init.method || 'GET').toUpperCase();
    try {
      const body = init.body ? JSON.parse(init.body) : {};
      const out = await handle(method, path, url.searchParams, body);
      return out === undefined || out === null ? json(404, { error: 'Not found' }) : json(200, out);
    } catch (e) {
      return json(e instanceof Bad ? 400 : 500, { error: e.message || 'Something went wrong' });
    }
  };
})();
