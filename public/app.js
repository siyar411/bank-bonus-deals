'use strict';
// Bank Bonus Deals: welcome -> a few questions -> a quarter-by-quarter plan of bank sign-up bonuses.
// Each person's answers, plan and progress are saved on this computer (data/app.db) and come back
// every time the app opens. "Start over" clears the current person's.

const $ = (s, el = document) => el.querySelector(s);
// The website version (no server) sets this; data then lives in this browser only.
const WEB = !!window.BBD_WEB;
const WHERE = WEB ? 'in this browser on this device' : 'on this computer';
const app = $('#app');

const STEPS = {
  direct_deposit: ['Signed up', 'DD set up', 'DD deposited', 'Payout hit'],
  activity: ['Signed up', 'Set up', 'Requirements met', 'Payout hit'],
  new_money: ['Signed up', 'Money deposited', 'Held long enough', 'Payout hit'],
};
const WEEKS = 52;            // plan up to a year ahead
const STALE_DAYS = 45;       // flag deals not re-checked in this long

// Board rules (they apply to every future update file too):
// - Main banks only (the big national and online banks that run sign-up bonuses again and again).
// - No credit cards for now.
// - Nothing that takes more than about 6 months to finish or get paid, or pays at year end.
const MAIN_BANKS = ['Chase', 'Bank of America', 'Wells Fargo', 'Citi', 'U.S. Bank', 'PNC', 'Capital One', 'SoFi',
  'Fifth Third', 'BMO', 'Ally', 'Discover', 'Barclays', 'Marcus by Goldman Sachs', 'American Express', 'Charles Schwab'];
const PAY = { weekly: { n: 52, label: 'Every week' }, biweekly: { n: 26, label: 'Every 2 weeks' }, semimonthly: { n: 24, label: 'Twice a month' }, monthly: { n: 12, label: 'Once a month' } };
const MAX_DAYS = 183;
function ruleOut(d) {
  if (d.kind === 'card') return 'Credit cards are off for now';
  if (!MAIN_BANKS.some((b) => norm(b) === norm(d.institution))) return 'Not one of the main banks';
  if ((d.days_to_complete || 0) > MAX_DAYS || (d.hold_days || 0) > MAX_DAYS || (d.payout_days || 0) > MAX_DAYS
    || (d.days_to_complete || 0) + (d.payout_days || 0) > MAX_DAYS + 30)
    return 'Takes more than about 6 months to finish or get paid';
  if (/year[- ]end|end of (the )?(calendar )?year|paid (annually|yearly)|over 12 months|for 12 months/i.test(`${d.requirements} ${d.payout_note}`))
    return 'Paid at year end or spread over a year';
  return '';
}

let state;
function freshState(keep = {}) {
  return {
    deals: [], hidden: [], dealsVersion: 0, people: [], person: 1, ...keep,
    screen: 'welcome',
    haveBanks: new Set(), noBanks: false, otherBanks: '',
    bankStatus: {},           // bank -> { open: true } and/or { checking: 'YYYY-MM', savings: 'YYYY-MM' } (month closed)
    dd: 3000, pace: 4, freq: 'monthly', payPer: 3000, cash: 0,
    dq: { q: '', f: 'all', sort: 'bonus' }, // All deals search/filter (not saved)
    progress: {},             // deal key -> [iso dates or null] x4
    received: {},             // deal key -> { name, amount, date }
    plan: null,               // { start, built, rows:[...], skipped:[...] }
  };
}
state = freshState();

// ---------- helpers ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n) => '$' + Math.round(n).toLocaleString('en-US');
function todayISO() { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
function addDays(iso, n) { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
function fmt(iso, opts = { month: 'short', day: 'numeric' }) { return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', opts); }
function fmtY(iso) { return fmt(iso, { month: 'short', day: 'numeric', year: 'numeric' }); }
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'source'; } }
function safeUrl(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } }
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
const dealName = (d) => (!d.product ? d.institution : d.product.toLowerCase().startsWith(d.institution.toLowerCase()) ? d.product : `${d.institution} ${d.product}`);
// Shorter name for cards: drops the "($450 option)" tag and long brackets, e.g. "U.S. Bank Smartly Checking".
const shortName = (d) => dealName(d).replace(/\s*\(\$[\d,]+ option\)/, '').replace(/\s*\([^)]{18,}\)/g, '').replace(/^U\.S\. Bank Bank /, 'U.S. Bank ');
const keyOf = (d) => d.slug || norm(d.institution + '-' + d.product + '-' + d.bonus_amount);
const reqType = (d) => d.req_type || 'direct_deposit';
const need = (d) => ({ direct_deposit: d.dd_amount, new_money: d.deposit_amount, activity: 0 }[reqType(d)] || 0);
const isLive = (d) => !d.expires_on || d.expires_on >= todayISO();
const liveDeals = () => state.deals.filter(isLive);
const checkingDeals = () => liveDeals().filter((d) => reqType(d) !== 'new_money');
const savingsDeals = () => liveDeals().filter((d) => reqType(d) === 'new_money');
const dealByKey = (k) => state.deals.find((d) => keyOf(d) === k);
// Offers in the same group are either/or (tiers of one offer, or one checking bonus per bank).
const groupsOf = (d) => (d.excl_group ? d.excl_group.split(',').map((g) => g.trim()).filter(Boolean)
  : [`${norm(d.institution)}-${reqType(d) === 'new_money' ? 'savings' : 'checking'}`]);
const speed = (d) => (d.days_to_complete || 90) + (d.payout_days ?? 30);

// Colored initials for a bank or person (color comes from the name; no logos or brand colors).
// Bank logos: each bank's own site icon, stored in icons/banks. Initials if a logo is missing.
const BANK_DOMAINS = { 'chase': 'chase.com', 'bank of america': 'bankofamerica.com', 'wells fargo': 'wellsfargo.com', 'citi': 'citi.com', 'us bank': 'usbank.com',
  'pnc': 'pnc.com', 'capital one': 'capitalone.com', 'sofi': 'sofi.com', 'fifth third': '53.com', 'bmo': 'bmo.com', 'ally': 'ally.com', 'discover': 'discover.com',
  'barclays': 'barclaysus.com', 'marcus by goldman sachs': 'marcus.com', 'american express': 'americanexpress.com', 'charles schwab': 'schwab.com' };
function logo(name, cls = '') {
  const dom = Object.entries(BANK_DOMAINS).find(([k]) => norm(k) === norm(name))?.[1];
  if (!dom) return avatar(name, cls);
  return `<span class="logo ${cls}"><img src="icons/banks/${dom}.png" alt="" loading="lazy" onerror="this.parentNode.outerHTML=this.parentNode.dataset.fb" ></span>`.replace('<span class="logo', `<span data-fb="${esc(avatar(name, cls))}" class="logo`);
}
function avatar(name, cls = '') {
  let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360;
  const ini = String(name).replace(/[^A-Za-z0-9 .]/g, '').split(/[\s.]+/).filter((w) => /^[A-Z0-9]/.test(w)).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
  return `<span class="av ${cls}" style="--h:${h}" aria-hidden="true">${esc(ini)}</span>`;
}
// Eligibility. Banks only pay new customers: not while you have the account, and not until a set number
// of months after you closed one (each deal says how many; 24 if it doesn't say).
// Older saves used { s: 'open' } or { s: 'closed', closed: 'YYYY-MM' } (that was a checking account).
function normStatus(v) {
  if (!v) return null;
  if (v.s === 'open') return { open: true };
  if (v.s === 'closed') return { checking: v.closed || todayISO().slice(0, 7) };
  return v;
}
function bankStatus(inst) {
  const n = norm(inst);
  const k = Object.keys(state.bankStatus).find((b) => norm(b) === n);
  if (k) return normStatus(state.bankStatus[k]);
  if (state.otherBanks.split(',').map(norm).filter((x) => x.length >= 3).some((x) => n.includes(x) || x.includes(n))) return { open: true };
  return null;
}
function addMonths(ym, m) { let [y, mo] = ym.split('-').map(Number); mo += m; y += Math.floor((mo - 1) / 12); mo = ((mo - 1) % 12 + 12) % 12 + 1; return `${y}-${String(mo).padStart(2, '0')}`; }
// null = you can get it now; 'open' = not while you have an account there; an ISO date = eligible again from then.
function eligibleFrom(d) {
  const st = bankStatus(d.institution);
  if (!st) return null;
  if (st.open) return 'open';
  const when = reqType(d) === 'new_money' ? st.savings : st.checking; // a closed savings account doesn't block a checking bonus, and the other way round
  if (!when) return null;
  const from = addMonths(when, (d.eligibility_months || 24) + 1) + '-01';
  return from > todayISO() ? from : null;
}
const alreadyBank = (inst) => { const st = bankStatus(inst); return !!(st && (st.open || st.checking || st.savings)); };

// Quarters: Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec. If the current quarter has under 3 weeks left,
// those weeks count toward the next quarter, so nothing gets squeezed into the last days of December.
function quarterKey(iso, start) {
  let [y, m] = iso.split('-').map(Number);
  let q = Math.floor((m - 1) / 3) + 1;
  const [sy, sm] = start.split('-').map(Number), sq = Math.floor((sm - 1) / 3) + 1;
  const qEnd = new Date(Date.UTC(sy, sq * 3, 0)).toISOString().slice(0, 10);
  if (y === sy && q === sq && daysBetween(start, qEnd) < 21) { q++; if (q > 4) { q = 1; y++; } }
  return `${y}-Q${q}`;
}
function quarterLabel(k) {
  const [y, q] = k.split('-Q').map(Number);
  return { title: `Q${q} ${y}`, months: ['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'][q - 1] };
}

// ---------- the planner ----------
// Fastest-paying bonuses go first. At most `pace` new banks per quarter, spaced a few weeks apart,
// and each bank gets enough of your direct deposits inside its time window.
// Direct deposit arriving in each week of the plan, from your real paydays (weekly, every 2 weeks,
// the 1st and 15th, or the 1st of the month).
function payPool(start, n) {
  const pool = Array(n).fill(0), per = state.payPer || state.dd, f = state.freq || 'monthly';
  const put = (iso) => { const w = Math.floor(daysBetween(start, iso) / 7); if (w >= 0 && w < n) pool[w] += per; };
  if (f === 'weekly' || f === 'biweekly') for (let d = 0; d < n * 7; d += f === 'weekly' ? 7 : 14) put(addDays(start, d + 2));
  else { let ym = start.slice(0, 7); for (let i = 0; i < n / 4 + 2; i++, ym = addMonths(ym, 1)) { put(ym + '-01'); if (f === 'semimonthly') put(ym + '-15'); } }
  return pool;
}
function makeCtx(start, minS) {
  const qk = Array.from({ length: WEEKS }, (_, w) => quarterKey(addDays(start, w * 7), start));
  return { start, minS, qk, dd: payPool(start, WEEKS), opens: [], perQ: {}, groups: new Set() };
}
const cloneCtx = (c) => ({ ...c, dd: c.dd.slice(), opens: c.opens.slice(), perQ: { ...c.perQ }, groups: new Set(c.groups) });
const gapWeeks = () => Math.max(2, Math.floor(13 / state.pace));
const winOf = (d) => Math.max(2, Math.floor((d.days_to_complete || 90) / 7));

const weekDate = (c, s) => addDays(c.start, s * 7);
function fits(d, s, c) {
  if (s < (c.minW[keyOf(d)] || 0)) return false;                         // not eligible yet
  if (c.strict && d.expires_on && weekDate(c, s) > d.expires_on) return false; // open before today's offer ends
  if (c.opens.some((o) => Math.abs(o - s) < gapWeeks())) return false;
  if ((c.perQ[c.qk[s]] || 0) >= state.pace) return false;
  const req = need(d);
  if (!req) return true;
  let free = 0;
  for (let w = s; w < Math.min(WEEKS, s + winOf(d)); w++) free += c.dd[w];
  return free + 0.01 >= req;
}
function take(d, s, c) {
  const req = need(d), win = winOf(d);
  let last = s + 1, used = 0;
  if (req) {
    let left = req; last = s;
    for (let w = s; w < Math.min(WEEKS, s + win) && left > 0.01; w++) {
      const t = Math.min(c.dd[w], left);
      if (t > 0) { c.dd[w] -= t; left -= t; last = w; used++; }
    }
    last = Math.max(last, s + 1); // deposits come on paydays: at least two weeks
  }
  c.opens.push(s); c.perQ[c.qk[s]] = (c.perQ[c.qk[s]] || 0) + 1;
  groupsOf(d).forEach((g) => c.groups.add(g));
  const payFrom = d.payout_from === 'window_end' ? s + win : last + 1;
  const spec = !!(d.expires_on && weekDate(c, s) > d.expires_on);
  return { key: keyOf(d), s, opt: s, last, payWeek: payFrom + Math.ceil((d.payout_days ?? 30) / 7), ...(spec ? { spec: true } : {}) };
}

// One pass: offers (grouped by either/or) in order; each goes in the earliest week it fits.
// `force` can pin a group to one of its options; otherwise the biggest option that fits is used.
function greedy(groups, base, force = {}, strict = true) {
  const c = cloneCtx(base), rows = [], skipped = [];
  c.strict = strict;
  for (const g of groups) {
    if (g.opts.some((d) => groupsOf(d).some((x) => c.groups.has(x)))) continue;
    const opts = force[g.id] ? [force[g.id]] : g.opts;
    let placed = null;
    for (let s = c.minS; s < WEEKS && !placed; s++) {
      const ok = opts.filter((d) => fits(d, s, c)).sort((a, b) => b.bonus_amount - a.bonus_amount);
      if (ok.length) placed = take(ok[0], s, c);
    }
    if (placed) rows.push(placed); else skipped.push(g);
  }
  return { rows, skipped, c };
}

// Builds the plan in two passes:
//  1. Offers you can open before today's end date (offers ending soonest go first, then fastest payouts).
//  2. Then, with whatever room is left, offers that end before your turn. Those count as "may return":
//     the big banks usually bring similar bonuses back, but it isn't guaranteed, so they're kept out of
//     the main total.
// It also records a "waterfall" that explains every dollar between the board total and your plan.
function buildPlan() {
  const today = todayISO();
  const old = state.plan;
  const start = old ? old.start : today;
  const minS = Math.max(0, Math.floor(daysBetween(start, today) / 7));
  const base = makeCtx(start, minS);
  base.minW = {};
  // Bonuses you've started, or moved yourself on the timeline, stay exactly where they are.
  const kept = [];
  if (old) for (const r of old.rows) {
    const d = dealByKey(r.key) || r.snap;
    if (!d || !((state.progress[r.key] || []).some(Boolean) || r.moved)) continue;
    kept.push(r);
    base.opens.push(r.s); base.perQ[base.qk[Math.min(WEEKS - 1, r.s)]] = (base.perQ[base.qk[Math.min(WEEKS - 1, r.s)]] || 0) + 1;
    groupsOf(d).forEach((g) => base.groups.add(g));
    const req = need(d), per = req / Math.max(1, r.last - r.s + 1);
    for (let w = r.s; w <= Math.min(WEEKS - 1, r.last); w++) base.dd[w] -= per;
  }
  const keptKeys = new Set(kept.map((r) => r.key));
  const keptGroups = new Set(kept.flatMap((r) => groupsOf(dealByKey(r.key) || r.snap)));
  const skipped = [], byGroup = new Map();
  for (const d of checkingDeals()) {
    if (keptKeys.has(keyOf(d)) || groupsOf(d).some((g) => keptGroups.has(g))) continue;
    const ef = eligibleFrom(d);
    const id = groupsOf(d).join('+');
    if (ef === 'open') { skipped.push({ key: keyOf(d), cat: 'have', gid: id, why: `You have a ${d.institution} account now. Banks only pay new customers.` }); continue; }
    if (ef) {
      const w = Math.ceil(daysBetween(start, ef) / 7);
      if (w >= WEEKS) { skipped.push({ key: keyOf(d), cat: 'wait', gid: id, why: `You closed a ${d.institution} account recently. Eligible again ${fmtY(ef)}.` }); continue; }
      base.minW[keyOf(d)] = w;
    }
    if (!byGroup.has(id)) byGroup.set(id, { id, opts: [] });
    byGroup.get(id).opts.push(d);
  }
  const soon = addDays(today, 70);
  const urgency = (g) => Math.min(...g.opts.map((d) => (d.expires_on && d.expires_on <= soon ? Date.parse(d.expires_on) / 864e5 : 1e9)));
  const groups = [...byGroup.values()].sort((a, b) => urgency(a) - urgency(b)
    || Math.min(...a.opts.map(speed)) - Math.min(...b.opts.map(speed)) || Math.max(...b.opts.map((d) => d.bonus_amount)) - Math.max(...a.opts.map((d) => d.bonus_amount)));
  // Pass 1: try the default, then each option of each tiered offer; keep the plan that earns most (then pays soonest).
  const score = (r) => r.rows.reduce((t, x) => t + dealByKey(x.key).bonus_amount, 0) * 1e4 - r.rows.reduce((t, x) => t + x.payWeek, 0);
  const orders = [groups, ...groups.filter((g) => urgency(g) < 1e9).map((g) => [g, ...groups.filter((x) => x !== g)])];
  let best = null;
  for (const ord of orders) {
    const tries = [greedy(ord, base)];
    for (const g of ord) if (g.opts.length > 1) for (const d of g.opts) tries.push(greedy(ord, base, { [g.id]: d }));
    for (const r of tries) if (!best || score(r) > score(best)) best = r;
  }
  // Pass 2: offers that end before there's room for them, in case they come back.
  const second = greedy(best.skipped, best.c, {}, false);
  const placedRows = [...best.rows, ...second.rows];
  const placedGroups = new Set(placedRows.flatMap((r) => groupsOf(dealByKey(r.key))));
  for (const g of second.skipped) {
    const d = g.opts.slice().sort((a, b) => need(a) - need(b))[0];
    skipped.push({ key: keyOf(d), cat: 'dd', gid: g.id, why: `Needs ${usd(need(d))} of direct deposits within ${d.days_to_complete || 90} days (about ${usd(need(d) / Math.max(1, (d.days_to_complete || 90) / 30.4))}/mo), and your ${usd(state.dd)}/mo is already going to the banks in your plan at this pace. More direct deposit or a faster pace could fit it.` });
  }
  for (const g of groups) for (const d of g.opts) if (!placedRows.some((r) => r.key === keyOf(d)) && placedGroups.has(groupsOf(d)[0]))
    skipped.push({ key: keyOf(d), cat: 'tier', gid: g.id, why: 'Picked a different option of this same offer (you can only get one).' });
  const rows = [...kept, ...placedRows].map((r) => {
    const d = dealByKey(r.key) || r.snap;
    return { ...r, opt: r.opt ?? r.s, snap: { institution: d.institution, product: d.product, bonus_amount: d.bonus_amount, req_type: reqType(d), source_url: d.source_url } };
  }).sort((a, b) => a.s - b.s);
  // Waterfall: board total (best option of each offer) down to your plan.
  const bestOf = new Map();
  for (const d of checkingDeals()) { const g = groupsOf(d).join('+'); bestOf.set(g, Math.max(bestOf.get(g) || 0, d.bonus_amount)); }
  const board = [...bestOf.values()].reduce((t, v) => t + v, 0);
  const sumCat = (cat) => { const seen = new Set(); let t = 0; for (const x of skipped) if (x.cat === cat && !seen.has(x.gid)) { seen.add(x.gid); t += bestOf.get(x.gid) || 0; } return t; };
  const placedIds = new Map(rows.map((r) => [groupsOf(dealByKey(r.key) || r.snap).join('+'), rowDeal(r).bonus_amount]));
  let tierGap = 0; for (const [g, amt] of placedIds) tierGap += Math.max(0, (bestOf.get(g) || amt) - amt);
  const fall = [
    { label: 'Banks you have now', amount: sumCat('have') },
    { label: 'Banks you closed too recently', amount: sumCat('wait') },
    { label: "Your direct deposit can't also cover", amount: sumCat('dd') },
    { label: 'Smaller option picked to fit your direct deposit', amount: tierGap },
  ].filter((x) => x.amount > 0);
  state.plan = { start, built: today, dealsVersion: state.dealsVersion, rows, skipped, board, fall, ack: old ? old.ack : false,
    picked: old && old.picked ? old.picked.filter((k) => rows.some((r) => r.key === k)) : [],
    seen: checkingDeals().map(keyOf) };
  save();
}
function rowDeal(r) { return dealByKey(r.key) || { ...r.snap, gone: true }; }
// Banks the person chose to open. Anything already started counts as chosen.
function isPicked(r) { const p = state.plan; return !!((p && p.picked && p.picked.includes(r.key)) || prog(r.key)[0] || state.received[r.key]); }
function pickedView(p = state.plan) { return { ...p, rows: p.rows.filter(isPicked) }; }
function togglePick(k) {
  const p = state.plan; p.picked = p.picked || [];
  const r = p.rows.find((x) => x.key === k);
  if (r && (prog(k)[0] || state.received[k])) return toast('Already started. Use "Reset this bank" on its card to undo.');
  p.picked = p.picked.includes(k) ? p.picked.filter((x) => x !== k) : [...p.picked, k];
  save(); const y = window.scrollY; render(); window.scrollTo(0, y);
}
// Collapsible sections remember open/closed while the app is open.
const FOLDS = {};
function fold(id, title, sub, body, openByDefault = false) {
  const open = FOLDS[id] ?? openByDefault;
  return `<details class="panel fold" data-fold="${id}" ${open ? 'open' : ''}><summary class="panel-head"><h3>${title}</h3>${sub ? `<small>${sub}</small>` : ''}</summary>${body}</details>`;
}
// The obvious "go open it" button for a chosen bank.
function offerLink(d) {
  const url = d.referral_url || d.source_url; if (!url) return '';
  const host = hostOf(url), bankSite = d.referral_url || !/doctorofcredit|nerdwallet/.test(host);
  return `<div class="go-open"><a class="btn primary go-btn" href="${esc(safeUrl(url))}" target="_blank" rel="noopener noreferrer">Open ${esc(d.institution)} ↗</a>
    <small>${d.referral_url ? `Our invite link on ${esc(host)}. ${esc(d.referral_note || '')}` : bankSite ? `Goes to the offer on ${esc(host)}.` : `Goes to the offer write-up on ${esc(host)}, which links to ${esc(d.institution)}'s sign-up page. Check the bonus amount matches before you apply.`}</small></div>`;
}
function picker(p) {
  const rows = p.rows.slice().sort((a, b) => (a.spec - b.spec) || rowDates(a).open.localeCompare(rowDates(b).open));
  const n = rows.filter(isPicked).length;
  return `<section class="panel picker" aria-label="Choose your banks">
    <div class="panel-head"><h3>Choose the banks you'll open</h3><small>${n ? `${n} of ${rows.length} chosen` : `You qualify for ${rows.length}`}</small></div>
    <p class="small">Tap a bank to add it. Its steps, link, timeline and paycheck split show up below.</p>
    <ul class="pick-list">${rows.map((r) => { const d = rowDeal(r), on = isPicked(r), locked = prog(r.key)[0] || state.received[r.key];
      return `<li><button class="pick-row ${on ? 'on' : ''}" data-pick="${esc(r.key)}" aria-pressed="${on}" ${locked ? 'aria-disabled="true"' : ''}>
        <span class="pick-box" aria-hidden="true">${on ? '✓' : '+'}</span>${avatar(d.institution)}
        <span class="pick-txt"><b>${esc(d.institution)}${d.top_pick ? ' <span class="flag top">★ Top pick</span>' : ''}</b>
          <small>${r.spec ? 'May return later (not counted)' : `Open week of ${fmt(rowDates(r).open)}`}${locked ? ' · started' : ''}</small></span>
        <span class="pick-amt">${usd(d.bonus_amount)}</span></button></li>`; }).join('')}</ul>
    ${rows.length > 1 ? `<div class="pick-btns"><button class="btn small" data-go="pick-all">Choose all</button>${n ? '<button class="btn small" data-go="pick-none">Clear</button>' : ''}</div>` : ''}
  </section>`;
}
// What changed on the board since the plan was made (only after a new deals list is loaded).
function boardChanges() {
  const p = state.plan; if (!p || !p.seen) return null;
  const seen = new Set(p.seen);
  const ended = p.rows.filter((r) => !(state.progress[r.key] || []).some(Boolean) && !dealByKey(r.key)).map((r) => r.snap.institution);
  const addedD = checkingDeals().filter((d) => !seen.has(keyOf(d)) && !eligibleFrom(d));
  const added = [...new Set(addedD.map((d) => `${d.institution} ${usd(d.bonus_amount)}`))];
  return ended.length || added.length ? { ended: [...new Set(ended)], added } : null;
}
// Can you also get a savings bonus at the same bank, on top of its checking bonus?
function doubleDip(d) {
  const mine = new Set(groupsOf(d));
  const extra = savingsDeals().filter((s) => norm(s.institution) === norm(d.institution) && !groupsOf(s).some((g) => mine.has(g)));
  if (!extra.length) return '';
  const amts = extra.map((s) => s.bonus_amount);
  const lo = Math.min(...amts), hi = Math.max(...amts);
  return `${d.institution} also pays ${lo === hi ? usd(lo) : `${usd(lo)}–${usd(hi)}`} for parking money in a new savings account, on top of this.`;
}

// ---------- saving ----------
const api = (url) => url + (url.includes('?') ? '&' : '?') + 'person=' + state.person;
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const body = profileBody();
    fetch(api('/api/profile'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => r.ok ? r.json() : r.json().then((e) => Promise.reject(e)))
      .catch((e) => toast((e && e.error) || 'Could not save. Is the app still running?'));
  }, 250);
}
function restore(p) {
  state.bankStatus = Object.fromEntries(Object.entries(p.bankStatus || Object.fromEntries((p.haveBanks || []).map((b) => [b, { s: 'open' }]))).map(([k, v]) => [k, normStatus(v)]));
  state.haveBanks = new Set(Object.keys(state.bankStatus)); state.noBanks = !!p.noBanks; state.otherBanks = p.otherBanks || '';
  state.dd = p.dd || 3000; state.pace = p.pace || 4; state.freq = PAY[p.freq] ? p.freq : 'monthly'; state.payPer = p.payPer || state.dd; state.cash = p.cash || 0;
  state.progress = p.progress || {}; state.received = p.received || {};
  // Plans from the earlier version (with cards and a chart) are rebuilt the new way, keeping started bonuses.
  state.plan = p.plan && p.plan.rows ? p.plan : null;
  if (state.plan) state.plan.rows = state.plan.rows.filter((r) => { const d = dealByKey(r.key); return d ? !ruleOut(d) && reqType(d) !== 'new_money' : true; });
}
function toast(msg, action) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('show'); action.run(); };
  t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), action ? 6000 : 4000);
}
// A short burst of confetti when a bonus lands.
function celebrate() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas'); c.className = 'confetti'; document.body.append(c);
  const dpr = devicePixelRatio || 1; c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const cols = ['#f6c453', '#8fb3ff', '#ffffff', '#c7d2fe', '#fde68a'];
  const ps = Array.from({ length: 110 }, () => ({ x: innerWidth / 2, y: innerHeight * 0.35, vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 11 - 3,
    r: Math.random() * 6 + 4, c: cols[(Math.random() * cols.length) | 0], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.3 }));
  const t0 = performance.now();
  (function frame(t) {
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of ps) { p.vy += 0.32; p.x += p.vx; p.y += p.vy; p.a += p.va; g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c; g.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); g.restore(); }
    if (t - t0 < 1800) requestAnimationFrame(frame); else c.remove();
  })(t0);
}

// ---------- screens ----------
const QUESTIONS = ['banks', 'closed', 'dd', 'pace'];
const TABS = ['plan', 'savings', 'received', 'deals', 'settings'];
function go(screen) {
  if (screen === 'home') screen = state.plan ? 'plan' : 'intro';
  if (screen === 'plan' && !state.plan) screen = 'banks';
  if (screen !== state.screen) { const t = $('.toast'); if (t) t.classList.remove('show'); }
  state.screen = screen;
  if (TABS.includes(screen) && location.hash !== '#' + screen) history.replaceState(null, '', '#' + screen);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

let lastScreen = null;
function render() {
  const s = state.screen;
  if (window.skyRedraw) window.skyRedraw();
  $('.top').hidden = s === 'welcome' || s === 'wrap';
  $('.tabs').hidden = !state.plan || s === 'welcome' || s === 'wrap';
  document.body.classList.toggle('has-tabs', !$('.tabs').hidden);
  $('#person-av').outerHTML = avatar(me()).replace('class="av ', 'id="person-av" class="av ');
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.go === s));
  const steps = [...QUESTIONS, 'plan'];
  $('.progress-dots').innerHTML = steps.includes(s) && !state.plan
    ? steps.map((x, i) => `<span class="${steps.indexOf(s) >= i ? 'on' : ''}"></span>`).join('') : '';
  $('#person').innerHTML = state.people.map((p) => `<option value="${p.id}" ${p.id === state.person ? 'selected' : ''}>${esc(p.name)}</option>`).join('')
    + '<option value="__manage">Add or rename people…</option>';
  const html = { welcome, intro, banks, closed: closedQ, dd, pace, plan, wrap, savings, received, deals, settings }[s]();
  app.innerHTML = `<section class="screen screen-${s} ${s !== lastScreen ? 'enter' : ''}">${html}</section>`;
  lastScreen = s;
  if (s === 'wrap') wrapWire();
  if (s === 'welcome') {
    const want = location.hash.slice(1);
    setTimeout(() => state.screen === 'welcome' && go(state.plan ? (TABS.includes(want) ? want : 'plan') : 'intro'), state.plan ? 1600 : 2600);
  }
}
function qNav(name) {
  const i = QUESTIONS.indexOf(name), last = i === QUESTIONS.length - 1;
  const back = i === 0 ? (state.plan ? 'plan' : 'intro') : QUESTIONS[i - 1];
  const block = name === 'banks' && !(Object.values(state.bankStatus).some((v) => v.open) || state.noBanks || state.otherBanks.trim());
  return `<div class="nav"><button class="btn" data-go="${back}">Back</button>
    <button class="btn primary" data-go="${last ? 'build' : QUESTIONS[i + 1]}" ${block ? 'disabled' : ''}>${last ? (state.plan ? 'Update my plan' : 'Build my plan') : 'Next'}</button></div>`;
}
const me = () => (state.people.find((p) => p.id === state.person) || { name: 'Me' }).name;

function welcome() {
  return `<div class="hero">
    <div class="logo-pop"><img src="/icons/icon-512.png" alt="" width="96" height="96"></div>
    <h1 class="fade-up">${state.plan ? `Welcome back${me() !== 'Me' ? ', ' + esc(me()) : ''}` : 'Welcome to Stash Galaxy'}</h1>
    <p class="fade-up delay">${state.plan ? 'Picking up where you left off.' : 'Your step-by-step plan for bank sign-up bonuses.'}</p>
  </div>`;
}

function intro() {
  const best = new Map();
  for (const d of checkingDeals()) { const g = groupsOf(d).join('+'); best.set(g, Math.max(best.get(g) || 0, d.bonus_amount)); }
  const total = [...best.values()].reduce((t, v) => t + v, 0);
  const banksN = new Set(checkingDeals().map((d) => d.institution)).size;
  return `<div class="hero">
    <h1 class="fade-up">Let's make some easy money.</h1>
    <div class="big-number fade-up delay"><small>Up to</small><span>${usd(total)}</span><small>in checking bonuses from ${banksN} banks right now</small></div>
    <p class="fade-up delay2">Banks pay new customers a few hundred dollars to open a checking account and send part of a paycheck there for a few months. Tell us which banks you've had and how you're paid, and we'll line up the bonuses you can get, in what order, and when each one pays out.</p>
    <button class="btn primary big fade-up delay2" data-go="banks">Get started</button>
    <p class="fine fade-up delay2">Bonuses are taxable income. Offers change often; the big banks bring back new ones all the time. Always confirm terms on the bank's page.</p>
  </div>`;
}

function bankChip(b, on, sub, attr) {
  return `<button class="pick ${on ? 'on' : ''}" ${attr}="${esc(b)}" aria-pressed="${on}">
    ${logo(b, 'mono')}<span>${esc(b)}<small class="st">${sub}</small></span></button>`;
}
function banks() {
  const onBoard = new Set(checkingDeals().concat(savingsDeals()).map((d) => norm(d.institution)));
  return `<div class="q">
    <p class="eyebrow">Question 1 of 4</p>
    <h2>Which banks do you have an account with now?</h2>
    <p class="sub">Checking or savings. Banks only pay bonuses to new customers, so these are skipped for now.</p>
    <div class="chips-grid">${MAIN_BANKS.map((b) => { const on = !!(state.bankStatus[b] && state.bankStatus[b].open);
      return bankChip(b, on, on ? 'Have it now' : onBoard.has(norm(b)) ? 'Has a bonus now' : '&nbsp;', 'data-bank'); }).join('')}</div>
    <div class="chips-grid"><button class="pick none ${state.noBanks ? 'on' : ''}" data-bank="__none" aria-pressed="${state.noBanks}">None of these</button></div>
    <label class="field"><span>Other banks or credit unions you have now (optional)</span>
      <input id="other-banks" value="${esc(state.otherBanks)}" placeholder="e.g. Golden 1, Schools First" autocomplete="off"></label>
    <p class="fine">Bank names only. Never type account numbers or logins here.</p>
    ${qNav('banks')}
  </div>`;
}
function closedQ() {
  const list = MAIN_BANKS.filter((b) => !(state.bankStatus[b] && state.bankStatus[b].open));
  const row = (b) => { const v = state.bankStatus[b] || {};
    const kind = (k, label) => `<div class="cl-kind ${v[k] ? 'on' : ''}">
      <button class="chip-btn ${v[k] ? 'on' : ''}" data-closedkind="${k}" data-b="${esc(b)}" aria-pressed="${!!v[k]}">${label}</button>
      ${v[k] ? `<label>Closed in <input type="month" data-closed="${esc(b)}" data-k="${k}" value="${esc(v[k])}" max="${todayISO().slice(0, 7)}"></label>` : ''}</div>`;
    return `<li class="cl-row ${v.checking || v.savings ? 'on' : ''}">${logo(b, 'mono')}<b>${esc(b)}</b><div class="cl-kinds">${kind('checking', 'Checking')}${kind('savings', 'Savings')}</div></li>`; };
  const any = list.some((b) => state.bankStatus[b] && (state.bankStatus[b].checking || state.bankStatus[b].savings));
  return `<div class="q">
    <p class="eyebrow">Question 2 of 4</p>
    <h2>Which banks have you closed accounts with?</h2>
    <p class="sub">Pick checking, savings or both, and roughly when you closed it. Most banks make you wait 1 to 2 years before you can get another bonus.</p>
    <ul class="cl-list">${list.map(row).join('')}</ul>
    <p class="fine">${any ? 'Your best guess on the month is fine. The plan shows when you can get each bonus again.' : 'Never closed any? Just tap Next.'}</p>
    ${qNav('closed')}
  </div>`;
}

function dd() {
  const per = state.payPer || state.dd;
  return `<div class="q">
    <p class="eyebrow">Question 3 of 4</p>
    <h2>How much direct deposit do you get?</h2>
    <p class="sub">Your take-home pay that arrives by direct deposit. We'll send part of it to one or two new banks at a time so each gets what it needs.</p>
    <h3>How often are you paid?</h3>
    <div class="presets">${Object.entries(PAY).map(([k, v]) => `<button class="chip-btn ${state.freq === k ? 'on' : ''}" data-freq="${k}">${v.label}</button>`).join('')}</div>
    <h3>Take-home pay per paycheck</h3>
    <div class="money-input"><span>$</span><input id="dd" inputmode="numeric" value="${per}" aria-label="Take-home pay per paycheck"><span class="per">/ paycheck</span></div>
    <p class="per-month" id="per-month">= about <b>${usd(state.dd)}</b> a month</p>
    <p class="tip">Most employers let you split your paycheck between accounts in their payroll site. That's how one paycheck covers a new bank each month or so.</p>
    ${qNav('dd')}
  </div>`;
}

function pace() {
  const opts = [
    [2, 'Easy', 'About one new bank every 6 weeks. Very little to keep track of.'],
    [3, 'Balanced', 'One new bank about every month.'],
    [4, 'Most money', 'Gets the most dollars, but more to juggle at once: new logins, payroll splits and fee rules for several banks.'],
  ];
  return `<div class="q">
    <p class="eyebrow">Question 4 of 4</p>
    <h2>How many new banks per quarter?</h2>
    <p class="sub">This does take some admin work on your side. Each bank means applying (about 15 minutes), changing your payroll split, checking the deposits and bonus land, then moving the money out later.
      <b>2 per quarter is super easy. 4 per quarter gets the most money but takes a bit more work.</b></p>
    <div class="pace-list">${opts.map(([v, t, d]) => `<button class="pace-opt ${state.pace === v ? 'on' : ''}" data-pace="${v}" aria-pressed="${state.pace === v}">
      <span class="pace-n">${v}</span><span><b>${t}</b> · ${v} per quarter<small>${d}</small></span></button>`).join('')}</div>
    <p class="tip">Doing this with a partner? Each person can have their own plan (add them in Settings after this). Two people can roughly double what a household earns.</p>
    ${qNav('pace')}
  </div>`;
}

const prog = (k) => state.progress[k] || [null, null, null, null];
const stepsFor = (d) => STEPS[d.req_type || 'direct_deposit'] || STEPS.direct_deposit;

// Dates for one bank. Planned dates are estimates; once you tap a step, its real date is used and the
// later dates move with it (for example, opening a week late pushes the deposit deadline and payout).
function rowDates(r) {
  const p = state.plan, d = rowDeal(r), st = prog(r.key);
  const planned = addDays(p.start, r.s * 7);
  const open = st[0] || planned, shift = daysBetween(planned, open);
  const deadline = addDays(open, d.days_to_complete || 90);
  const doneBy = st[2] || addDays(p.start, (r.last + 1) * 7 + shift);
  const pay = (state.received[r.key] || {}).date || (st[2] ? addDays(st[2], d.payout_days ?? 30) : addDays(p.start, r.payWeek * 7 + shift));
  return { planned, open, deadline, doneBy, pay, closeAfter: addDays(open, 180) };
}
function stepDue(r, i) {
  const t = rowDates(r);
  return [t.open, addDays(t.open, 10), t.doneBy < t.deadline ? t.doneBy : t.deadline, t.pay][i] || t.open;
}
function upNext(limit = 4) {
  const p = state.plan, out = [];
  for (const r of p.rows.filter(isPicked)) {
    const st = prog(r.key), i = st.findIndex((x) => !x);
    if (i < 0 || state.received[r.key]) continue;
    const d = rowDeal(r), labels = stepsFor(d), t = reqType(d);
    const what = [`Open ${d.institution}`, t === 'direct_deposit' ? `Set up direct deposit to ${d.institution}` : `Set up ${d.institution}`,
      t === 'direct_deposit' ? `Finish ${usd(need(d))} of direct deposits at ${d.institution}` : `Finish the requirements at ${d.institution}`,
      `Watch for the ${usd(d.bonus_amount)} ${d.institution} bonus`][i];
    out.push({ key: r.key, i, label: labels[i], what, due: stepDue(r, i), d });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due)).slice(0, limit);
}
function dueChip(iso) {
  const n = daysBetween(todayISO(), iso);
  if (n < 0) return `<span class="due late">${-n}d late</span>`;
  if (n === 0) return '<span class="due soon">Today</span>';
  if (n <= 14) return `<span class="due soon">in ${n}d</span>`;
  return `<span class="due">${fmt(iso)}</span>`;
}
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>';

// Payouts by month: received (gold/orange) stacked under still-expected (blue). Hover or tap a bar for numbers.
function payoutChart(p) {
  const months = [], idx = new Map();
  const first = todayISO().slice(0, 7);
  const lastPay = p.rows.map((r) => rowDates(r).pay).sort().pop().slice(0, 7);
  const recMonths = Object.values(state.received).map((x) => x.date.slice(0, 7));
  let m = [first, ...recMonths].sort()[0];
  const end = [lastPay, first].sort()[1];
  while (m <= end && months.length < 18) {
    idx.set(m, months.length); months.push({ m, exp: 0, got: 0, names: [] });
    const [y, mo] = m.split('-').map(Number); m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  for (const r of p.rows) {
    const d = rowDeal(r), rec = state.received[r.key];
    if (r.spec && !rec) continue;
    const k = rowDates(r).pay.slice(0, 7);
    if (!idx.has(k)) continue;
    const slot = months[idx.get(k)];
    if (rec) slot.got += rec.amount; else if (!r.spec) slot.exp += d.bonus_amount;
    slot.names.push(`${d.institution} ${usd(rec ? rec.amount : d.bonus_amount)}${rec ? ' ✓' : ''}`);
  }
  for (const [k, x] of Object.entries(state.received)) if (!p.rows.some((r) => r.key === k) && idx.has(x.date.slice(0, 7))) {
    const slot = months[idx.get(x.date.slice(0, 7))]; slot.got += x.amount; slot.names.push(`${x.name} ${usd(x.amount)} ✓`);
  }
  const max = Math.max(100, ...months.map((x) => x.exp + x.got));
  const W = 640, H = 200, padL = 40, padB = 24, padT = 16, bw = (W - padL) / months.length;
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const ticks = [0, max / 2, max].map((v) => Math.round(v / 50) * 50);
  const mLabel = (k) => fmt(k + '-15', { month: 'short' });
  const bars = months.map((x, i) => {
    const bx = padL + i * bw + bw * 0.18, w = bw * 0.64;
    const gotH = (H - padT - padB) * (x.got / max), expH = (H - padT - padB) * (x.exp / max);
    const base = H - padB;
    const r = Math.min(4, w / 2);
    const seg = (cls, top, h, round) => h <= 0 ? '' : round
      ? `<path class="${cls}" d="M${bx},${top + h} v${-(h - r)} q0,${-r} ${r},${-r} h${w - 2 * r} q${r},0 ${r},${r} v${h - r} z"/>`
      : `<rect class="${cls}" x="${bx}" y="${top}" width="${w}" height="${h}"/>`;
    const gap = x.got && x.exp ? 2 : 0;
    const total = x.exp + x.got;
    return `<g class="bar" data-i="${i}">
      ${seg('got', base - gotH, gotH, !x.exp)}
      ${seg('exp', base - gotH - gap - expH, expH, true)}
      ${total ? `<text class="val" x="${bx + w / 2}" y="${base - gotH - gap - expH - 5}" text-anchor="middle">${total >= 1000 ? '$' + (total / 1000).toFixed(1) + 'k' : usd(total)}</text>` : ''}
      <text class="axis" x="${bx + w / 2}" y="${H - 6}" text-anchor="middle">${mLabel(x.m)}</text>
      <rect class="hit" x="${padL + i * bw}" y="${padT}" width="${bw}" height="${H - padT}"/>
    </g>`;
  }).join('');
  chartData = months;
  return `<div class="chart" id="payout-chart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bonus payouts by month">
      ${ticks.map((v) => `<line class="gridline" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? '$' + v / 1000 + 'k' : '$' + v}</text>`).join('')}
      ${bars}
    </svg>
    <div class="tooltip" role="status"></div>
    <div class="legend"><span><i style="background:var(--series-2)"></i>Received</span><span><i style="background:var(--series-1)"></i>Expected (estimate)</span></div>
    <details class="chart-table"><summary>Show as a table</summary>
      <table class="rec"><thead><tr><th>Month</th><th class="num">Received</th><th class="num">Expected</th></tr></thead><tbody>
      ${months.filter((x) => x.exp || x.got).map((x) => `<tr><td>${fmt(x.m + '-15', { month: 'long', year: 'numeric' })}</td><td class="num">${usd(x.got)}</td><td class="num">${usd(x.exp)}</td></tr>`).join('')}
      </tbody></table></details>
  </div>`;
}
let chartData = [];

// Totals: "firm" bonuses are open now and fit before today's end date; "may return" ones are planned
// after today's offer ends, in case the bank brings it back (they usually do, but it isn't promised).
function planTotals(p) {
  const firm = p.rows.filter((r) => !r.spec || state.received[r.key]), spec = p.rows.filter((r) => r.spec && !state.received[r.key]);
  const sum = (rs) => rs.reduce((t, r) => t + rowDeal(r).bonus_amount, 0);
  return { total: sum(firm), spec: sum(spec), specN: spec.length, lastWeek: p.rows.reduce((m, r) => Math.max(m, r.payWeek), 0) };
}
function quarterRows(p) {
  const quarters = new Map();
  for (const r of p.rows) {
    const k = quarterKey(rowDates(r).open, p.start);
    if (!quarters.has(k)) quarters.set(k, []);
    quarters.get(k).push(r);
  }
  return [...quarters.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}
function plan() {
  const p = state.plan;
  const { total, spec, specN } = planTotals(p);
  const ch = boardChanges();
  const banner = ch ? `<div class="banner"><div><b>New deals were loaded since your plan was made.</b>
      ${ch.added.length ? `<br>New you could add: ${esc(ch.added.join(', '))}.` : ''}
      ${ch.ended.length ? `<br>Left the board: ${esc(ch.ended.join(', '))}.` : ''}
      <br><small>Bonuses you've started or moved stay put.</small></div><button class="btn primary small" data-go="rebuild">Update my plan</button></div>` : '';
  const ack = p.ack ? '' : `<div class="banner ok"><div><b>Your plan is saved ${WHERE}.</b> It comes back every time you open the app.
      You can change your answers any time, drag banks on the timeline, or discard it and start again.</div>
      <div class="btns"><button class="btn small" data-go="discard">Discard plan</button><button class="btn primary small" data-go="ack">Got it</button></div></div>`;
  if (!p.rows.length) {
    return `${banner}<div class="q"><h2>No bonuses fit yet</h2><p class="sub">With these answers none of today's offers fit. Try a higher direct deposit amount or a faster pace.</p>
      <div class="nav"><button class="btn primary" data-go="banks">Change my answers</button></div>${waterfall(p)}${skippedList(p)}</div>`;
  }
  const got = p.rows.filter((r) => state.received[r.key]).reduce((t, r) => t + state.received[r.key].amount, 0);
  const pct = total ? Math.min(100, Math.round((got / total) * 100)) : 0;
  const nextPay = (p.rows.some(isPicked) ? p.rows.filter(isPicked) : p.rows).filter((r) => !state.received[r.key] && !r.spec).map((r) => ({ r, date: rowDates(r).pay })).sort((a, b) => a.date.localeCompare(b.date))[0];
  const qs = quarterRows(p);
  const firmN = p.rows.length - specN;
  const todo = upNext(3);
  const pv = pickedView(p), pqs = quarterRows(pv), pickedTotal = planTotals(pv).total;
  return `    <section class="summary" aria-label="Plan summary">
      <div class="label">${me() === 'Me' ? 'Your plan' : esc(me()) + "'s plan"} · ${firmN} bank${firmN === 1 ? '' : 's'} over ${qs.length} quarter${qs.length === 1 ? '' : 's'}</div>
      <div class="amount">${usd(total)}</div>
      <div class="meta">in bonuses open to you today${spec ? `, plus <b>${usd(spec)}</b> from ${specN} offer${specN === 1 ? '' : 's'} that may return (not counted)` : ''}</div>
      <div class="meter" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Received so far"><i style="width:${pct}%"></i></div>
      ${pv.rows.length ? `<div class="meta picked-line">You chose <b>${pv.rows.length}</b> bank${pv.rows.length === 1 ? '' : 's'} worth <b>${usd(pickedTotal)}</b>${planTotals(pv).spec ? ` (+${usd(planTotals(pv).spec)} that may return)` : ''}</div>` : ''}
      <div class="row"><span><b>${usd(got)}</b> received</span><span>${nextPay ? `Next payout <b>${esc(rowDeal(nextPay.r).institution)}</b> ~${fmt(nextPay.date)}` : 'All paid out'}</span></div>
      <div class="actions"><button class="btn small" data-go="banks">Change my answers</button><button class="btn small" data-go="ics">Add to my calendar</button><button class="btn small" data-go="wrap">Replay my bonus reel</button></div>
    </section>
    ${picker(p)}
    ${banner}${ack}
    ${pv.rows.length ? `
    ${fold('next', 'Up next', 'Tap the circle when it\'s done', todo.length ? `<ul class="todo">${todo.map((t) => `<li>
        <button class="check-btn" data-step="${t.i}" data-key="${esc(t.key)}" aria-label="Mark ${esc(t.label)} done for ${esc(t.d.institution)}">${CHECK}</button>
        ${avatar(t.d.institution)}
        <div class="txt"><b>${esc(t.what)}</b><small>Step ${t.i + 1} of 4 · ${esc(t.label)}</small></div>${dueChip(t.due)}</li>`).join('')}</ul>`
        : '<p class="empty">All clear. Nothing due right now.</p>', true)}
    ${fold('steps', 'Steps for your banks', `${pv.rows.length} bank${pv.rows.length === 1 ? '' : 's'} · ${usd(pickedTotal)}`, pqs.map(([k, rows]) => { const L = quarterLabel(k); return `<section class="quarter">
      <h2 class="q-title">${L.title} <small>${L.months} · ${rows.length} bank${rows.length === 1 ? '' : 's'} · ${usd(rows.filter((r) => !r.spec).reduce((t, r) => t + rowDeal(r).bonus_amount, 0))}</small></h2>
      <div class="list">${rows.map(rowCard).join('')}</div></section>`; }).join(''), true)}
    ${gantt(pv)}
    ${fold('payouts', 'Payouts by month', `${usd(Math.max(0, pickedTotal - got))} still coming`, payoutChart(pv))}
    ${paycheckPlan(pv)}` : '<p class="empty pick-empty">Choose at least one bank above to see its steps, sign-up link, timeline and paycheck plan.</p>'}
    ${waterfall(p)}
    ${skippedList(p)}
    ${guide()}
    <p class="fine">Saved ${WHERE} only (back it up from Settings). Plan made ${fmtY(p.built)}. Dates are estimates from each bank's stated rules; confirm terms on the bank's page before applying.
    No ads. One referral link (SoFi, marked on its card): the site owner gets a bonus if you use it.</p>`;
}
// ---------- the bonus reel: swipe through each bonus, then land on the plan ----------
// Realistic planets: [light, base, dark, ring, atmosphere glow]
const PLANETS = [['#f0907a', '#a8302a', '#2a0908', '#e6a45c', '255,140,110'], ['#c4e4ff', '#3d7bc4', '#081a35', '#cfe2f2', '130,180,255'],
  ['#f3dfb4', '#c49a5c', '#2e1f0e', '#eadbb8', '255,220,160'], ['#b4f2e4', '#2f8f86', '#06221f', '#bfe9df', '120,230,210'],
  ['#ddcbff', '#6d55b8', '#140d2c', '#d9ccff', '180,150,255'], ['#e2e2e2', '#8a8f99', '#18191d', '#d4d4d4', '210,215,230'], ['#d4ec9f', '#6c9a3c', '#14200a', '#e3efc0', '190,240,140']];
function planet(i, size, opts = {}) {
  const [l, m, d, r, a] = PLANETS[i % PLANETS.length], ring = opts.ring ?? i % 2 === 0, moon = opts.moon ?? i % 3 !== 1;
  return `<div class="planet" style="--pl:${l};--pm:${m};--pd:${d};--pr:${r};--pa:${a};--ps:${size}px;--tilt:${-14 - (i * 7) % 16}deg;--seed:${(i * 53) % 100}">
    ${ring ? '<i class="p-ring back"></i>' : ''}<div class="p-sphere"><i class="p-tex"></i><i class="p-shade"></i></div>${ring ? '<i class="p-ring front"></i>' : ''}
    ${moon ? '<i class="p-moon"></i>' : ''}</div>`;
}
function wrap() {
  const p = state.plan; if (!p) return '';
  const { total, spec, specN } = planTotals(p);
  const rows = p.rows.filter((r) => !r.spec).map((r) => ({ r, d: rowDeal(r), T: rowDates(r) })).sort((a, b) => a.T.open.localeCompare(b.T.open));
  const qs = quarterRows(p).length;
  const slides = [
    `<div class="w-slide w-intro"><span class="w-kick">[ Flight plan ]</span>
      <h2>You qualify for<br><b>${rows.length} bonus${rows.length === 1 ? '' : 'es'}</b></h2>
      <p>Worth <b>${usd(total)}</b> over ${qs} quarter${qs === 1 ? '' : 's'}. One stop at a time.</p><span class="w-hint">Swipe up to launch ↑</span></div>`,
    ...rows.map(({ d, T }, i) => `<div class="w-slide w-bank">
      <div class="w-stage"><div class="w-approach">${planet(i, 230)}</div>
        <div class="w-lock"><span class="w-lock-box"></span><span class="w-lock-tag">${logo(d.institution)}<span>Target<b>${esc(d.institution)}</b></span></span></div></div>
      <span class="w-kick">[ Stop ${i + 1} / ${rows.length} ]${d.top_pick ? ' ★ Top pick' : ''}</span>
      <div class="w-amt">${usd(d.bonus_amount)}</div>
      <ul class="w-facts">
        <li><span>Open</span><b>Week of ${fmt(T.open)}</b></li>
        ${reqType(d) === 'direct_deposit' && need(d) ? `<li><span>Do</span><b>${usd(need(d))} direct deposit in ${d.days_to_complete || 90} days</b></li>` : `<li><span>Do</span><b>${reqType(d) === 'new_money' ? `Deposit ${usd(need(d))}` : 'Meet the activity rules'}</b></li>`}
        <li><span>Paid</span><b>~${fmt(T.pay)}</b></li>
      </ul>
      ${d.verified ? '' : '<small class="w-note">Not verified on the bank\'s page yet</small>'}
    </div>`),
    ...(spec ? [`<div class="w-slide w-spec"><div class="w-stage small"><div class="w-approach">${planet(rows.length, 120, { ring: false })}</div></div>
      <span class="w-kick">[ Beyond the route ]</span><h2>+${usd(spec)}</h2>
      <p>${specN} more offer${specN === 1 ? '' : 's'} could come back later in your year. Not counted in your total.</p></div>`] : []),
    `<div class="w-slide w-end"><span class="w-kick">[ Route complete ]</span>
      <div class="w-route">${rows.map((x, i) => planet(i, 40, { moon: false })).join('<i class="w-dash"></i>')}</div>
      <div class="w-amt">${usd(total)}</div>
      <p>from ${rows.length} bank${rows.length === 1 ? '' : 's'}${spec ? `, plus ${usd(spec)} that may return` : ''}</p>
      <button class="btn primary big" data-go="plan">See my plan</button></div>`,
  ];
  return `<div class="cockpit" aria-hidden="true"><i class="ck tl"></i><i class="ck tr"></i><i class="ck bl"></i><i class="ck br"></i><i class="reticle"></i></div>
    <div class="w-bars" aria-hidden="true">${slides.map(() => '<i></i>').join('')}</div>
    <button class="w-skip" data-go="plan">Skip</button>
    <div class="w-reel" tabindex="0" aria-label="Your bonuses, one per page. Scroll or swipe to move through them.">${slides.join('')}</div>`;
}
function wrapWire() {
  const reel = $('.w-reel'); if (!reel) return;
  const bars = [...document.querySelectorAll('.w-bars i')];
  const slides = [...reel.querySelectorAll('.w-slide')];
  const sync = () => { const i = Math.round(reel.scrollTop / reel.clientHeight); bars.forEach((b, j) => b.classList.toggle('on', j <= i));
    if (i !== cur) { cur = i; if (window.skyBoost && i > 0) window.skyBoost(1800); }
    slides.forEach((sl, j) => sl.classList.toggle('active', j === i)); };
  let cur = 0;
  reel.addEventListener('scroll', sync, { passive: true }); sync(); reel.focus({ preventScroll: true });
  // Tap the bottom half to go forward, the top half to go back (like stories).
  reel.addEventListener('click', (e) => {
    if (e.target.closest('button,a')) return;
    const dir = e.clientY > innerHeight / 2 ? 1 : -1;
    reel.scrollBy({ top: dir * reel.clientHeight, behavior: 'smooth' });
  });
}

// Explains every dollar between the deals on the board and your plan.
function waterfall(p) {
  if (!p.board) return '';
  const { total, spec } = planTotals(p);
  const fall = p.fall || [];
  const other = p.board - fall.reduce((t, x) => t + x.amount, 0) - total - spec;
  return `<details class="panel waterfall"><summary>Why ${usd(total)} and not ${usd(p.board)}?</summary>
    <table class="rec"><tbody>
      <tr><td>All checking bonuses on the board today (biggest option of each)</td><td class="num">${usd(p.board)}</td></tr>
      ${fall.map((x) => `<tr><td>− ${esc(x.label)}</td><td class="num">−${usd(x.amount)}</td></tr>`).join('')}
      ${Math.abs(other) >= 1 ? `<tr><td>${other > 0 ? '− Started or moved bonuses, other differences' : '+ Started or moved bonuses'}</td><td class="num">${other > 0 ? '−' : '+'}${usd(Math.abs(other))}</td></tr>` : ''}
      ${spec ? `<tr><td>− Offers that end before your turn (shown as "may return")</td><td class="num">−${usd(spec)}</td></tr>` : ''}
      <tr class="tot"><td><b>Your plan, open today</b></td><td class="num"><b>${usd(total)}</b></td></tr>
    </tbody></table>
    <p class="small">The full list with reasons is under "Not in your plan" at the bottom.</p></details>`;
}
// Month-by-month: how much of your paycheck to send to each bank.
function paycheckPlan(p) {
  const jobs = routing(p).filter((j) => Object.keys(j.byMonth).length);
  const months = [...new Set(jobs.flatMap((j) => Object.keys(j.byMonth)))].sort().slice(0, 12);
  if (!months.length) return '';
  const short = jobs.some((j) => j.left > 1);
  return fold('paycheck', 'Paycheck plan', `About ${usd(state.dd)}/mo of direct deposit`, `
    <table class="rec route"><thead><tr><th>Month</th><th>Send to</th><th class="num">Total</th></tr></thead><tbody>
    ${months.map((m) => { const parts = jobs.filter((j) => j.byMonth[m] >= 1).map((j) => ({ n: j.d.institution, a: j.byMonth[m] }));
      const t = parts.reduce((x, y) => x + y.a, 0);
      const r10 = (v) => Math.round(v / 10) * 10;
      return `<tr><td>${fmt(m + '-15', { month: 'short', year: '2-digit' })}</td><td>${parts.map((x) => `${esc(x.n)} <b>${usd(r10(x.a))}</b>`).join(' · ')}</td><td class="num">${usd(parts.reduce((a, x) => a + r10(x.a), 0))}</td></tr>`; }).join('')}
    </tbody></table>
    <p class="small">${short ? '<span class="flag warn">Some banks don\'t fit</span> See the timeline warnings. ' : ''}Based on your paydays (${PAY[state.freq || 'monthly'].label.toLowerCase()}, ${usd(state.payPer || state.dd)} each). The rest of your pay can go wherever it goes now. Rounded to $10. Set the split in your employer's payroll site; months with an extra payday show more.</p>`);
}
function guide() {
  return `<details class="panel guide"><summary>New to bank bonuses? Read this first</summary>
    <p><b>What counts as direct deposit.</b> Usually your paycheck, a pension, or government benefits sent by payroll. Transfers from your own accounts, Zelle and Venmo usually don't count. Each bank's rule is in its "Details and source".</p>
    <p><b>Splitting your paycheck.</b> Most employers let you send a set amount to a second account in their payroll site. Add the new bank's account there, send the amount in the Paycheck plan, and switch it back once the bank's requirement is met.</p>
    <p><b>The work on your side.</b> Each bank takes about 15 minutes to open, a payroll change or two, and a check that the bonus landed. Then you move the money out and, after a while, close the account if you want.</p>
    <p><b>Fees.</b> Most of these accounts waive the monthly fee with direct deposit or a minimum balance. Check the "Fee" line before you open, and keep a small deposit going if that's what waives it.</p>
    <p><b>Closing early.</b> Many banks take the bonus back or charge a fee if you close within a few months. The app suggests a "safe to close" date of about 6 months after opening (an estimate; check the bank's terms).</p>
    <p><b>Opening several accounts.</b> Banks look at your banking history (ChexSystems), and some also check credit. Opening many accounts in a short time can get applications denied. That's why the plan spaces them a few weeks apart.</p>
    <p><b>Taxes.</b> Bonuses count as interest income. Banks usually send a 1099-INT the next January. The Received tab keeps a yearly total for you.</p>
    <p class="small">General information, not financial or tax advice.</p>
  </details>
  <details class="panel guide"><summary>How your plan is made</summary>
    <p>1. Start from today's checking bonuses at the main banks (California). Banks you have now, or closed too recently for that bank's rule, are left out until you're eligible again.</p>
    <p>2. Offers ending soonest go first, then the ones that pay out fastest. Each bank opens on the earliest week where your direct deposit can cover its requirement in time, at most ${state.pace} new banks a quarter, a few weeks apart.</p>
    <p>3. For offers with several sizes, it tries each and keeps the combination that earns the most.</p>
    <p>4. If an offer ends before there's room for it, it's shown as "may return" and kept out of your total.</p>
    <p>Deals come from Doctor of Credit, NerdWallet and banks' own pages, with the source and the date it was checked on each one. "Verified" means it was confirmed on the bank's own page.</p>
  </details>`;
}
function rowCard(r) {
  const d = rowDeal(r), st = prog(r.key), labels = stepsFor(d), t = reqType(d), rec = state.received[r.key];
  const T = rowDates(r);
  const n = st.filter(Boolean).length;
  const pill = rec ? `<span class="pill paid">Paid ${usd(rec.amount)}</span>` : r.spec ? '<span class="pill spec">May return</span>' : n ? `<span class="pill go">${n} of 4</span>` : '';
  const dip = d.gone ? '' : doubleDip(d);
  const job = routing(pickedView()).find((j) => j.r.key === r.key);
  const mo = job ? Object.values(job.byMonth) : [];
  const perMo = mo.length ? Math.ceil(mo.reduce((a, b) => a + b, 0) / mo.length / 50) * 50 : 0;
  const left = daysBetween(todayISO(), T.deadline);
  const ef = d.gone ? null : eligibleFrom(d);
  const tiers = d.gone ? [] : checkingDeals().filter((x) => x !== d && groupsOf(x).join('+') === groupsOf(d).join('+') && x.bonus_amount > d.bonus_amount && reqType(x) === t).sort((a, b) => a.bonus_amount - b.bonus_amount);
  return `<article class="card ${rec ? 'complete' : ''} ${r.spec && !rec ? 'spec' : ''}" id="row-${esc(r.key)}">
    <div class="card-head">${avatar(d.institution)}
      <div class="who"><span class="kind">${esc(d.institution)}</span>${pill}<h3>${esc(shortName(d))}</h3></div>
      <div class="bonus">${usd(d.bonus_amount)}</div>
    </div>
    <p class="facts">${t === 'direct_deposit' ? `Needs ${usd(need(d))} direct deposit within ${d.days_to_complete || 90} days` : t === 'activity' ? 'Activity requirement (see details)' : ''} ·
      ${d.expires_on ? `Offer ends ${fmt(d.expires_on)}` : 'No end date'} · Checked ${fmt(d.last_checked || todayISO())} · ${d.verified ? '<span class="flag ok">Verified</span>' : '<span class="flag warn">Not verified</span>'}</p>
    ${d.gone || st[0] ? '' : (d.top_pick ? `<p class="perk-head"><span class="flag top">★ Top pick</span> ${esc(d.top_pick)}</p>` : '') + offerLink(d)}
    ${d.gone && !st[0] ? `<p class="flag warn">This offer left the board. Tap "Update my plan" to replace it.</p>` : ''}
    ${r.spec && !st[0] && !rec ? `<p class="note warn-note">Today's offer ends ${fmtY(d.expires_on)}, before this bank's turn. ${esc(d.institution)} usually brings back a similar bonus, but it isn't guaranteed, so it isn't counted in your total. Drag it earlier on the timeline if you'd rather open it now.</p>` : ''}
    ${ef && ef !== 'open' && !st[0] ? `<p class="note">You're eligible again from ${fmtY(ef)}, so it's planned after that.</p>` : ''}
    <div class="timeline">
      <div><small>Open</small><b>${st[0] ? fmt(st[0]) : 'Week of ' + fmt(T.open)}</b><span>${st[0] ? 'Opened' : 'Use the Open button above'}</span></div>
      <div><small>${t === 'activity' ? 'Activity' : 'Deposits'}</small><b>${st[2] ? 'Done ' + fmt(st[2]) : 'Due by ' + fmt(T.deadline)}</b><span>${st[2] ? '' : st[0] ? (left >= 0 ? `${left} days left` : `<span class="late">${-left} days late</span>`) : t === 'activity' ? 'See details for what counts' : `Plan: done ~${fmt(T.doneBy)}${perMo ? `, about ${usd(perMo)}/mo` : ''}`}</span></div>
      <div><small>Payout</small><b>${rec ? fmt(rec.date) : '~' + fmt(T.pay)}</b><span>${rec ? `Safe to close after ~${fmt(T.closeAfter)}` : `About ${d.payout_days ?? 30} days after you finish (estimate)`}</span></div>
    </div>
    ${tiers.length && !st[2] && !rec ? `<p class="note">Bigger option: ${tiers.map((x) => `send ${usd(need(x) - need(d))} more (${usd(need(x))} total) to get <b>${usd(x.bonus_amount)}</b>`).join(', or ')}. Change it in All deals or raise your direct deposit.</p>` : ''}
    ${dip ? `<p class="dip"><b>Double dip:</b> ${esc(dip)} Not counted in your plan total. <button class="link" data-go="savings">See Savings ›</button></p>` : ''}
    ${stepButtons(r.key, d, labels)}
    ${d.gone ? '' : details(d)}
  </article>`;
}

// ---------- timeline (drag to move) ----------
// Each bank is a bar: opening + deposits (solid), then waiting for the payout (light), then the $ payout.
// The soft highlight behind each bar is the best spot the planner found. Drag a bar (or focus it and
// use the arrow keys) to start that bank on a different week; the dates and quarters follow it.
// Where each paycheck goes. Each week's direct deposit goes first to the bank whose deadline is soonest,
// which finds a way to fit every bank whenever one exists. Used for the "Paycheck plan" table, the
// "send about $X/mo" on each bank, and the warnings when moved banks no longer fit.
function routing(p) {
  const jobs = p.rows.map((r) => { const d = rowDeal(r), st = prog(r.key);
    const active = reqType(d) === 'direct_deposit' && need(d) && !st[2] && !state.received[r.key];
    const s0 = st[0] ? Math.max(0, Math.floor(daysBetween(p.start, st[0]) / 7)) : r.s;
    return { r, d, s: s0, left: active ? need(d) : 0, end: s0 + winOf(d), got: new Set(), byMonth: {} }; });
  const lastW = Math.max(0, ...jobs.map((j) => j.end));
  const pool = payPool(p.start, lastW + 1);
  for (let w = Math.max(0, Math.floor(daysBetween(p.start, todayISO()) / 7)); w < lastW; w++) {
    let money = pool[w]; const m = addDays(p.start, w * 7).slice(0, 7);
    for (const j of jobs.filter((j) => j.left > 0.01 && j.s <= w && w < j.end).sort((a, b) => a.end - b.end)) {
      const t = Math.min(money, j.left); j.left -= t; money -= t;
      if (t > 0) j.byMonth[m] = (j.byMonth[m] || 0) + t;
      jobs.forEach((o) => { if (o !== j && o.s <= w && w < o.end) o.got.add(j.r.key); });
    }
  }
  return jobs;
}
function clashes(p) {
  const out = {};
  for (const j of routing(p)) {
    const msgs = [];
    if (j.left > 1) {
      const names = [...j.got].map((k) => rowDeal(p.rows.find((x) => x.key === k)).institution);
      msgs.push(`Needs ${usd(need(j.d))} of direct deposits within ${j.d.days_to_complete || 90} days, but ${names.length ? names.join(', ') + ' overlap' + (names.length === 1 ? 's' : '') + ' and your' : 'your'} ${usd(state.dd)}/mo can't cover all of them in time. Move one of them apart.`);
    }
    if (j.r.moved && j.d.expires_on && j.d.expires_on < addDays(p.start, j.r.s * 7) && !prog(j.r.key)[0]) msgs.push(`Today's offer ends ${fmt(j.d.expires_on)}, before this new start date.`);
    out[j.r.key] = msgs;
  }
  return out;
}
function gantt(p) {
  const w0 = Math.min(...p.rows.map((r) => Math.min(r.s, r.opt ?? r.s)), Math.max(0, Math.floor(daysBetween(p.start, todayISO()) / 7)));
  const wEnd = Math.max(w0 + 26, ...p.rows.map((r) => r.payWeek + 2), Math.min(WEEKS, w0 + 40));
  const n = wEnd - w0, warn = clashes(p);
  const moved = p.rows.some((r) => r.moved);
  // month labels + quarter lines
  const marks = [];
  for (let w = 0; w < n; w++) {
    const a = addDays(p.start, (w0 + w) * 7), b = addDays(a, 6);
    if ((w === 0 && +a.slice(8) < 20) || (w > 0 && a.slice(5, 7) !== addDays(a, -7).slice(5, 7))) marks.push(`<span class="g-m ${['01', '04', '07', '10'].includes(a.slice(5, 7)) ? 'qs' : ''}" style="left:calc(${w} * var(--wk))">${fmt(a, { month: 'short' })}${a.slice(5, 7) === '01' ? ' ’' + a.slice(2, 4) : ''}</span>`);
    void b;
  }
  const todayW = daysBetween(p.start, todayISO()) / 7 - w0;
  const rows = p.rows.map((r) => {
    const d = rowDeal(r), st = prog(r.key), rec = state.received[r.key];
    const locked = !!st[0], opt = r.opt ?? r.s, ws = warn[r.key] || [];
    const pos = (w) => `calc(${w - w0} * var(--wk))`, len = (k) => `calc(${k} * var(--wk))`;
    const work = r.last + 1 - r.s, wait = Math.max(1, r.payWeek - r.last - 1);
    const open = addDays(p.start, r.s * 7);
    const label = `${d.institution}, ${usd(d.bonus_amount)}. Opens week of ${fmt(open)}, payout about ${fmt(addDays(p.start, r.payWeek * 7))}.` +
      (locked ? ' Already opened, so it stays put.' : ' Drag, or use the left and right arrow keys, to move it.') + (ws.length ? ' ' + ws.join(' ') : '');
    return `<div class="g-row">
      <div class="g-name">${avatar(d.institution)}<span><b>${esc(d.institution)}</b><small>${usd(d.bonus_amount)}${r.spec && !rec ? ' · may return' : ''}${r.moved ? ' · moved' : ''}</small></span></div>
      <div class="g-track">
        <i class="g-best" style="left:${pos(opt)};width:${len(r.payWeek - r.s + 1)}" title="Best spot: week of ${fmt(addDays(p.start, opt * 7))}"></i>
        <div class="g-bar ${locked ? 'locked' : ''} ${rec ? 'paid' : ''} ${ws.length ? 'warn' : ''} ${r.spec && !rec ? 'spec' : ''}" data-gkey="${esc(r.key)}" tabindex="0" role="slider"
          aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${WEEKS - 1}" aria-valuenow="${r.s}" aria-valuetext="Week of ${fmt(open)}" title="${esc(label)}"
          style="left:${pos(r.s)};width:${len(r.payWeek - r.s + 1)}">
          <i class="g-work" style="width:${len(work)}"></i><i class="g-wait" style="width:${len(wait)}"></i><i class="g-pay">$</i>
          ${ws.length ? '<em class="g-flag">!</em>' : ''}
        </div>
      </div></div>`;
  }).join('');
  return fold('timeline', 'Your timeline', moved ? '<button class="btn small" data-go="reset-moves">Reset to best plan</button>' : 'Drag a bank to move it', `
    <div class="gantt" style="--n:${n}">
      <div class="g-row g-head"><div class="g-name"></div><div class="g-track">${marks.join('')}</div></div>
      <div class="g-body">
        <div class="g-grid"><div class="g-name"></div><div class="g-track">${todayW >= 0 && todayW <= n ? `<i class="g-today" style="left:calc(${todayW} * var(--wk))"><span>Today</span></i>` : ''}</div></div>
        ${rows}
      </div>
    </div>
    <div class="legend g-legend"><span><i class="lg-best"></i>Best spot</span><span><i style="background:var(--series-1)"></i>Open + deposits</span><span><i class="lg-wait"></i>Waiting for payout</span><span><i class="lg-pay">$</i>Payout (estimate)</span></div>
    ${p.rows.some((r) => (warn[r.key] || []).length) ? `<ul class="g-warns">${p.rows.filter((r) => (warn[r.key] || []).length).map((r) => `<li><b>${esc(rowDeal(r).institution)}:</b> ${esc(warn[r.key].join(' '))}</li>`).join('')}</ul>` : ''}`);
}
function moveRow(key, s) {
  const p = state.plan, r = p.rows.find((x) => x.key === key);
  const minS = Math.max(0, Math.floor(daysBetween(p.start, todayISO()) / 7));
  s = Math.max(minS, Math.min(WEEKS - 1, s));
  if (!r || prog(key)[0] || s === r.s) return false;
  const dw = s - r.s;
  r.s += dw; r.last += dw; r.payWeek += dw;
  r.moved = r.s !== (r.opt ?? r.s);
  if (!r.moved) delete r.moved;
  p.rows.sort((a, b) => a.s - b.s);
  save();
  const y = window.scrollY, sc = $('.gantt') && $('.gantt').scrollLeft;
  render(); window.scrollTo(0, y); if ($('.gantt')) $('.gantt').scrollLeft = sc;
  return true;
}
let drag = null;
document.addEventListener('pointerdown', (e) => {
  const bar = e.target.closest && e.target.closest('.g-bar');
  if (!bar || bar.classList.contains('locked') || e.button > 0) return;
  const wk = bar.parentElement.getBoundingClientRect().width / +getComputedStyle($('.gantt')).getPropertyValue('--n');
  const r = state.plan.rows.find((x) => x.key === bar.dataset.gkey);
  drag = { bar, x: e.clientX, wk, s: r.s, dw: 0, id: e.pointerId };
  bar.setPointerCapture(e.pointerId); bar.classList.add('dragging');
});
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const p = state.plan, minS = Math.max(0, Math.floor(daysBetween(p.start, todayISO()) / 7));
  drag.dw = Math.max(minS - drag.s, Math.min(WEEKS - 1 - drag.s, Math.round((e.clientX - drag.x) / drag.wk)));
  drag.bar.style.transform = `translateX(${drag.dw * drag.wk}px)`;
  drag.bar.dataset.tip = drag.dw ? `Week of ${fmt(addDays(p.start, (drag.s + drag.dw) * 7))}` : '';
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  d.bar.classList.remove('dragging'); d.bar.style.transform = ''; delete d.bar.dataset.tip;
  if (d.dw) { const name = rowDeal(state.plan.rows.find((x) => x.key === d.bar.dataset.gkey)).institution, from = d.s;
    if (moveRow(d.bar.dataset.gkey, d.s + d.dw)) toast(`Moved ${name} to the week of ${fmt(addDays(state.plan.start, (d.s + d.dw) * 7))}`, { label: 'Undo', run: () => moveRow(d.bar.dataset.gkey, from) }); }
  else if (e.type === 'pointerup') { const el = document.getElementById('row-' + d.bar.dataset.gkey); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); } }
}
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);
document.addEventListener('keydown', (e) => {
  const bar = e.target.closest && e.target.closest('.g-bar');
  if (!bar || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  if (bar.classList.contains('locked')) return toast('Already opened, so this one stays put.');
  const r = state.plan.rows.find((x) => x.key === bar.dataset.gkey);
  if (moveRow(r.key, r.s + (e.key === 'ArrowRight' ? 1 : -1))) { const nb = $(`.g-bar[data-gkey="${CSS.escape(r.key)}"]`); if (nb) nb.focus(); }
});
function resetMoves() {
  const p = state.plan;
  for (const r of p.rows) if (r.moved && !prog(r.key)[0]) { const dw = (r.opt ?? r.s) - r.s; r.s += dw; r.last += dw; r.payWeek += dw; delete r.moved; }
  p.rows.sort((a, b) => a.s - b.s);
  save(); render(); toast('Back to the best plan.');
}

function stepButtons(key, d, labels) {
  const st = prog(key), nx = st.findIndex((x) => !x);
  return `<div class="steps" role="group" aria-label="Progress for ${esc(d.institution)}">
      ${labels.map((l, i) => `<button class="step ${st[i] ? 'on' : i === nx ? 'next' : ''}" data-step="${i}" data-key="${esc(key)}" aria-pressed="${!!st[i]}">
        <span class="tick">${st[i] ? '✓' : i + 1}</span><span>${l}</span>${st[i] ? `<small>${fmt(st[i])}</small>` : ''}</button>`).join('')}
    </div>
    ${st.some(Boolean) || state.received[key] ? `<div class="reset-row"><button class="link reset" data-reset="${esc(key)}">Reset this bank</button><small>Clears all 4 steps${state.received[key] ? ' and the received bonus' : ''}. You can undo it.</small></div>` : ''}
    ${st.some(Boolean) ? `<details class="dates"><summary>Fix a date</summary><div class="date-grid">
      ${labels.map((l, i) => st[i] ? `<label>${esc(l)}<input type="date" data-edit-step="${i}" data-key="${esc(key)}" value="${st[i]}" max="${todayISO()}"></label>` : '').join('')}
      ${state.received[key] ? `<label>Amount received<input type="number" min="0" step="1" data-edit-amount="${esc(key)}" value="${state.received[key].amount}"></label>` : ''}
    </div><p class="small">Tapping a step uses today's date. Change it here if it happened on another day; the later estimates move with it.</p></details>` : ''}`;
}

// Top pick + invite link, shown on a deal that has them (from deals.json).
function perks(d) {
  if (!d || (!d.top_pick && !d.referral_url)) return '';
  return `<div class="perk">
    ${d.top_pick ? `<p class="perk-head"><span class="flag top">★ Top pick</span> ${esc(d.top_pick)}</p>` : ''}
    ${d.referral_url ? `<a class="btn primary small" href="${esc(safeUrl(d.referral_url))}" target="_blank" rel="noopener noreferrer">Open with our invite link ↗</a>
      <p class="small">${esc(d.referral_note || 'This is a referral link: whoever shared it also gets a bonus when you use it.')}</p>` : ''}
  </div>`;
}

function details(d) {
  const stale = daysBetween(d.last_checked, todayISO()) > STALE_DAYS;
  return `<details><summary>Details and source</summary>
      ${d.requirements ? `<p>${esc(d.requirements)}</p>` : ''}
      ${d.eligibility_note ? `<p><b>Eligibility:</b> ${esc(d.eligibility_note)}</p>` : ''}
      ${d.monthly_fee_note ? `<p><b>Fee:</b> ${esc(d.monthly_fee_note)}</p>` : ''}
      ${d.payout_note ? `<p><b>Payout timing:</b> ${esc(d.payout_note)}</p>` : ''}
      <p>${d.expires_on ? `Offer ends ${fmtY(d.expires_on)}.` : 'No end date stated.'}</p>
      <p>${d.verified ? '<span class="flag ok">Verified on bank\'s page</span>' : '<span class="flag warn">Not verified on bank\'s page</span>'} ${esc(d.verify_note || '')}</p>
      ${stale ? `<p class="flag warn">Last checked over ${STALE_DAYS} days ago; re-check before applying.</p>` : ''}
      <p class="src">Source: <a href="${esc(safeUrl(d.source_url))}" target="_blank" rel="noopener noreferrer">${esc(hostOf(d.source_url))} ↗</a>
        ${d.doc_url && d.doc_url !== d.source_url ? ` · <a href="${esc(safeUrl(d.doc_url))}" target="_blank" rel="noopener noreferrer">${esc(hostOf(d.doc_url))} ↗</a>` : ''} · Checked ${fmtY(d.last_checked)}</p>
    </details>`;
}

function skippedList(p) {
  if (!p.skipped.length) return '';
  const titles = { have: 'You have an account there now', wait: 'Not eligible yet', dd: "Your direct deposit can't also cover these", tier: 'Other options of offers in your plan' };
  const cats = ['have', 'wait', 'dd', 'tier'].map((c) => [c, p.skipped.filter((x) => (x.cat || 'dd') === c && dealByKey(x.key))]).filter(([, l]) => l.length);
  return `<details class="skipped"><summary>Not in your plan (${p.skipped.length})</summary>
    ${cats.map(([c, l]) => `<h4>${titles[c]}</h4><ul>${l.map((s) => { const d = dealByKey(s.key); return `<li><b>${esc(dealName(d))}</b> (${usd(d.bonus_amount)}): ${esc(s.why)}</li>`; }).join('')}</ul>`).join('')}
  </details>`;
}

// Offers grouped by either/or (tiers of one offer are one card).
function offerGroups(list) {
  const m = new Map();
  for (const d of list) { const g = groupsOf(d).join('+'); if (!m.has(g)) m.set(g, []); m.get(g).push(d); }
  return [...m.values()].map((ds) => ds.sort((a, b) => need(a) - need(b) || a.bonus_amount - b.bonus_amount));
}
const rateOf = (d) => (d.bonus_amount / Math.max(1, need(d))) * (365 / (d.hold_days || 90)) * 100;

// Savings bonuses: park money you already have at a new bank for a few months. Kept apart from the
// checking plan; the plan flags banks where you can do both ("double dip"). Sorted by the smallest
// deposit needed.
function savings() {
  const groups = offerGroups(savingsDeals()).sort((a, b) => need(a[0]) - need(b[0]));
  const inPlan = new Set((state.plan ? state.plan.rows : []).map((r) => norm(rowDeal(r).institution)));
  const cash = state.cash || 0;
  return `<div class="q wide">
    <h2>Savings bonuses</h2>
    <p class="sub">These pay you to move money you already have into a new account and leave it there for a few months. They don't need direct deposit, so they're separate from your plan and not in its total. Only use money you won't need soon.</p>
    <label class="field cash"><span>Cash you could park for a few months (optional)</span>
      <span class="money-input small"><span>$</span><input id="cash" inputmode="numeric" value="${cash || ''}" placeholder="0" aria-label="Cash you could park"></span></label>
    <p class="small">Sorted by the smallest deposit needed. ${cash ? `Offers you can cover with ${usd(cash)} are highlighted.` : 'Add an amount to see which ones you can cover.'}</p>
    <div class="list">${groups.length ? groups.map((ds) => {
      const started = ds.find((d) => prog(keyOf(d)).some(Boolean) || state.received[keyOf(d)]);
      const fit = ds.filter((d) => need(d) <= cash);
      const d = started || (cash ? fit[fit.length - 1] : null) || ds[0];
      const hold = d.hold_days || 90;
      const ef = eligibleFrom(d), dip = inPlan.has(norm(d.institution)) && !groupsOf(d).some((g) => g.endsWith('-checking'));
      const can = !cash || need(d) <= cash;
      return `<article class="card ${state.received[keyOf(d)] ? 'complete' : ''} ${can ? '' : 'dim'}">
        <div class="card-head">${avatar(d.institution)}<div class="who"><span class="kind">${dip ? 'Double dip with your plan' : 'Savings bonus'}</span><h3>${esc(shortName(d))}</h3></div><div class="bonus">${usd(d.bonus_amount)}</div></div>
        ${ds.length > 1 ? `<ul class="tiers">${ds.map((x) => `<li class="${x === d ? 'on' : ''} ${cash && need(x) > cash ? 'over' : ''}"><b>${usd(x.bonus_amount)}</b> for ${usd(need(x))}<span>${rateOf(x).toFixed(1)}%/yr</span></li>`).join('')}</ul><p class="small">Pick one: these are sizes of the same offer.</p>` : ''}
        <div class="timeline">
          <div><small>Move in</small><b>${usd(need(d))}</b><span>${cash && !can ? `${usd(need(d) - cash)} more than you entered` : 'new money'}</span></div>
          <div><small>Keep it</small><b>~${hold} days</b><span>then it's yours to move</span></div>
          <div><small>Worth</small><b class="rate">${rateOf(d).toFixed(1)}%/yr</b><span>extra, on top of interest (estimate)</span></div>
        </div>
        <p class="facts">${d.expires_on ? `Offer ends ${fmt(d.expires_on)}` : 'No end date'} · Checked ${fmt(d.last_checked)} · ${d.verified ? '<span class="flag ok">Verified</span>' : '<span class="flag warn">Not verified</span>'}</p>
        ${ef === 'open' ? `<p class="flag warn">You said you have ${esc(d.institution)} now. Check the eligibility rules.</p>` : ef ? `<p class="flag warn">Eligible again from ${fmtY(ef)}.</p>` : ''}
        ${stepButtons(keyOf(d), d, STEPS.new_money)}
        ${details(d)}
      </article>`; }).join('') : '<p>No savings bonuses from the main banks right now.</p>'}</div>
  </div>`;
}

// Bonuses received: yours, and everyone's in the household.
function received() {
  const mine = Object.entries(state.received).map(([k, x]) => ({ k, ...x })).sort((a, b) => b.date.localeCompare(a.date));
  const myTotal = mine.reduce((t, x) => t + x.amount, 0);
  const others = state.people.map((p) => (p.id === state.person ? { ...p, received: mine, planned: state.plan ? planTotals(state.plan).total : 0, banks: state.plan ? state.plan.rows.length : 0 } : p));
  const house = others.reduce((t, p) => t + p.received.reduce((s, x) => s + x.amount, 0), 0);
  const housePlanned = others.reduce((t, p) => t + (p.planned || 0), 0);
  const yr = String(new Date().getFullYear());
  const years = [...new Set(mine.map((x) => x.date.slice(0, 4)))].sort().reverse();
  return `<div class="q wide">
    <h2>Bonuses received</h2>
    <p class="sub">A bonus shows here when you tap <b>Payout hit</b> on it. Fix a date or amount under "Fix a date" on the bank's card.</p>
    <div class="stat-row">
      <div class="stat gold"><span>${usd(myTotal)}</span><small>${esc(me())}, all time</small></div>
      <div class="stat"><span>${usd(mine.filter((x) => x.date.startsWith(yr)).reduce((t, x) => t + x.amount, 0))}</span><small>${esc(me())}, ${yr}</small></div>
      <div class="stat"><span>${usd(house)}</span><small>Everyone received</small></div>
    </div>
    <h3 class="group">${esc(me())}</h3>
    ${mine.length ? `<table class="rec"><thead><tr><th>Date</th><th>Bonus</th><th class="num">Amount</th></tr></thead><tbody>
      ${mine.map((x) => `<tr><td>${fmtY(x.date)}</td><td>${esc(x.name)}</td><td class="num">${usd(x.amount)}</td></tr>`).join('')}</tbody></table>`
      : '<p class="small">Nothing yet. Tap "Payout hit" on a bank in your plan when the money lands.</p>'}
    ${years.length ? `<h3 class="group">For taxes</h3><table class="rec"><thead><tr><th>Tax year</th><th class="num">Bonuses</th><th class="num">Total</th></tr></thead><tbody>
      ${years.map((y) => { const l = mine.filter((x) => x.date.startsWith(y)); return `<tr><td>${y}</td><td class="num">${l.length}</td><td class="num">${usd(l.reduce((t, x) => t + x.amount, 0))}</td></tr>`; }).join('')}</tbody></table>
      <p class="small">Bonuses count as interest income. Banks usually send a 1099-INT by the end of January for the year before; compare it with this list. General information, not tax advice.</p>` : ''}
    ${others.length > 1 ? `<h3 class="group">Household</h3><table class="rec"><thead><tr><th>Person</th><th class="num">Banks planned</th><th class="num">Planned</th><th class="num">Received</th></tr></thead><tbody>
      ${others.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.banks || 0}</td><td class="num">${usd(p.planned || 0)}</td><td class="num">${usd(p.received.reduce((s, x) => s + x.amount, 0))}</td></tr>`).join('')}
      <tr class="tot"><td><b>Together</b></td><td class="num"></td><td class="num"><b>${usd(housePlanned)}</b></td><td class="num"><b>${usd(house)}</b></td></tr></tbody></table>
      <p class="small">Planned totals include "may return" offers for other people.</p>` : `<p class="tip">Doing this with a partner? <button class="link" data-go="settings">Add a person in Settings</button>. Each person gets their own plan and their totals add up here.</p>`}
  </div>`;
}

// All deals: one card per offer (sizes of the same offer together), with search, filters and sorting.
function dealStatus(ds) {
  const p = state.plan;
  const inPlan = p && p.rows.find((r) => ds.some((d) => keyOf(d) === r.key));
  if (inPlan) { const L = quarterLabel(quarterKey(rowDates(inPlan).open, p.start)); return { f: 'plan', html: `<span class="flag ok">In your plan · ${L.title}${inPlan.spec ? ' · may return' : ''}</span>` }; }
  const ef = eligibleFrom(ds[0]);
  if (ef === 'open') return { f: 'no', html: '<span class="flag warn">You have this bank now</span>' };
  if (ef) return { f: 'no', html: `<span class="flag warn">Eligible again ${fmtY(ef)}</span>` };
  const sk = p && p.skipped.find((x) => ds.some((d) => keyOf(d) === x.key));
  if (sk) return { f: 'now', html: `<span class="flag">Not in plan: ${esc(sk.cat === 'dd' ? 'needs more direct deposit' : sk.cat === 'tier' ? 'other option picked' : 'see reason')}</span>` };
  return { f: 'now', html: '<span class="flag">You can get this</span>' };
}
function deals() {
  const newest = state.deals.reduce((m, d) => (d.last_checked > m ? d.last_checked : m), '');
  const q = state.dq, term = norm(q.q);
  const soon = addDays(todayISO(), 30);
  let groups = offerGroups(checkingDeals()).concat(offerGroups(savingsDeals()));
  const all = groups.length, banksN = new Set(groups.map((ds) => ds[0].institution)).size, optsN = groups.reduce((t, ds) => t + ds.length, 0);
  groups = groups.map((ds) => ({ ds, st: dealStatus(ds), top: ds[ds.length - 1], sav: reqType(ds[0]) === 'new_money' }))
    .filter((g) => !term || norm(dealName(g.top) + g.top.requirements).includes(term))
    .filter((g) => q.f === 'all' || (q.f === 'soon' ? g.ds.some((d) => d.expires_on && d.expires_on <= soon) : q.f === 'savings' ? g.sav : q.f === 'checking' ? !g.sav : g.st.f === q.f));
  const sorts = { bonus: (a, b) => b.top.bonus_amount - a.top.bonus_amount, need: (a, b) => need(a.ds[0]) - need(b.ds[0]),
    ends: (a, b) => (a.top.expires_on || '9999').localeCompare(b.top.expires_on || '9999'), bank: (a, b) => a.top.institution.localeCompare(b.top.institution) };
  groups.sort(sorts[q.sort] || sorts.bonus);
  const inPlanKeys = new Set(state.plan ? state.plan.rows.map((r) => r.key) : []);
  const fbtn = (k, l) => `<button class="${q.f === k ? 'on' : ''}" data-dqf="${k}">${l}</button>`;
  return `<div class="q wide"><h2>All deals</h2>
    <p class="sub">${all} offers from ${banksN} banks (${optsN} options counting different sizes of the same offer). Main banks, checked for California${newest ? `, last researched ${fmtY(newest)}` : ''}. Offers past their end date drop off automatically.</p>
    <div class="deal-tools">
      <input type="search" id="dq" value="${esc(q.q)}" placeholder="Search banks or terms" aria-label="Search deals">
      <label class="sort">Sort <select id="dq-sort">${[['bonus', 'Biggest bonus'], ['need', 'Least deposit needed'], ['ends', 'Ending soonest'], ['bank', 'Bank name']].map(([k, l]) => `<option value="${k}" ${q.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <div class="seg wrapseg">${fbtn('all', 'All')}${fbtn('now', 'Can get now')}${fbtn('plan', 'In my plan')}${fbtn('no', "Can't get yet")}${fbtn('soon', 'Ending in 30 days')}${fbtn('checking', 'Checking')}${fbtn('savings', 'Savings')}</div>
    <p class="small legend-note"><span class="flag ok">Verified</span> confirmed on the bank's own page. <span class="flag warn">Not verified</span> from Doctor of Credit or NerdWallet; check the bank's page before applying.</p>
    <div class="list">${groups.length ? groups.map(({ ds, st, top, sav }) => `<article class="card">
      <div class="card-head">${avatar(top.institution)}<div class="who"><span class="kind">${sav ? 'Savings' : 'Checking'} · ${esc(top.institution)}</span><h3>${esc(shortName(top))}</h3></div><div class="bonus">${ds.length > 1 ? '<small>up to</small> ' : ''}${usd(top.bonus_amount)}</div></div>
      <p>${st.html}</p>
      ${ds.length > 1 ? `<ul class="tiers">${ds.map((x) => `<li class="${inPlanKeys.has(keyOf(x)) ? 'on' : ''}"><b>${usd(x.bonus_amount)}</b> for ${need(x) ? usd(need(x)) + (sav ? ' deposit' : ' direct deposit') : 'activity'}${x.days_to_complete ? ` in ${x.days_to_complete} days` : ''}</li>`).join('')}</ul>` : ''}
      <p class="facts">${need(top) && ds.length === 1 ? `Needs ${usd(need(top))} ${sav ? 'deposit' : 'direct deposit'}${top.days_to_complete ? ` within ${top.days_to_complete} days` : ''} · ` : ''}${top.expires_on ? `Ends ${fmt(top.expires_on)}` : 'No end date'} · Checked ${fmt(top.last_checked)} · ${top.verified ? '<span class="flag ok">Verified</span>' : '<span class="flag warn">Not verified</span>'}</p>
      ${top.monthly_fee_note ? `<p class="small"><b>Fee:</b> ${esc(top.monthly_fee_note)}</p>` : ''}
      ${!sav && state.plan && st.f !== 'plan' ? `<div class="row-btns"><button class="btn small" data-started="${esc(keyOf(ds.find((x) => !need(x) || need(x) <= state.dd * 3) || ds[0]))}">I already started this</button></div>` : ''}
      ${perks(top)}
      ${details(top)}
    </article>`).join('') : '<p class="empty">No deals match. Try another filter.</p>'}</div>
    ${state.hidden.length ? `<details class="skipped"><summary>Left off by the board rules (${state.hidden.length})</summary>
      <p class="small">Main banks only, no credit cards for now, nothing that takes over about 6 months or pays at year end.</p><ul>
      ${state.hidden.map((h) => `<li><b>${esc(dealName(h.d))}</b> (${usd(h.d.bonus_amount)}): ${esc(h.why)}</li>`).join('')}</ul></details>` : ''}
  </div>`;
}

// Settings: people, backups, calendar, deal updates, start over.
function settings() {
  const newest = state.deals.reduce((m, d) => (d.last_checked > m ? d.last_checked : m), '');
  return `<div class="q wide"><h2>Settings</h2>
    <section class="panel"><div class="panel-head"><h3>People</h3><small>Each person's plan is separate</small></div>
      <ul class="people">${state.people.map((p) => `<li>${avatar(p.name)}<input value="${esc(p.name)}" data-rename="${p.id}" aria-label="Name for ${esc(p.name)}" maxlength="40">
        ${p.id === state.person ? '<span class="flag ok">Showing</span>' : `<button class="btn small" data-switch="${p.id}">Switch to</button>`}</li>`).join('')}</ul>
      <form id="add-person" class="inline-form"><input name="name" placeholder="Name (first name is fine)" maxlength="40" aria-label="New person's name"><button class="btn small primary">Add person</button></form>
    </section>
    <section class="panel"><div class="panel-head"><h3>Reminders</h3></div>
      <p class="small">Download your plan's dates (open, set up deposit, deposit deadline, payout, safe to close) as a calendar file, then open it to add them to Calendar on your Mac or phone. Nothing is sent anywhere.</p>
      <button class="btn small" data-go="ics" ${state.plan ? '' : 'disabled'}>Download calendar file</button>
    </section>
    <section class="panel"><div class="panel-head"><h3>Backup</h3></div>
      <p class="small">Everything is saved ${WHERE} only${WEB ? '. Nothing is sent to any server, and clearing your browser data erases it' : ''}. Download a backup now and then (keep it somewhere safe), and load it again if anything is lost or to move to another device.</p>
      <div class="row-btns"><button class="btn small" data-go="export">Download backup</button>
        <label class="btn small">Load a backup<input type="file" id="restore-file" accept=".json,application/json" hidden></label></div>
    </section>
    <section class="panel"><div class="panel-head"><h3>Deals list</h3><small>${newest ? 'Last researched ' + fmtY(newest) : ''}</small></div>
      <p class="small">When you get a new <code>bank-bonus-deals-update</code> file, load it here${WEB ? '' : ' (the start-up script also loads one from Downloads automatically)'}. Your plan and progress stay.</p>
      <label class="btn small">Load update file<input type="file" id="update-file" accept=".json,application/json" hidden></label>
    </section>
    <section class="panel"><div class="panel-head"><h3>About</h3></div>
      <p class="small">No ads. One referral link: SoFi's invite link, marked on its card; the site owner gets a referral bonus if you use it. It never asks for logins, passwords, account numbers, card numbers or SSNs. Deals list each source and the date it was checked.${WEB ? ' Your answers and plan stay in your browser; this site has no accounts and no tracking.' : ''} Not financial or tax advice: offers change, so always confirm the terms on the bank's own page before you apply.</p>
    </section>
    <section class="panel danger"><div class="panel-head"><h3>Start over</h3></div>
      <p class="small">Clears ${esc(me())}'s answers, plan, progress and received list ${WHERE}. Download a backup first if you might want them.</p>
      <button class="btn small danger-btn" data-go="restart">Start over for ${esc(me())}…</button>
    </section>
  </div>`;
}

// ---------- events ----------
const ACTIONS = {
  'reset-moves': () => resetMoves(),
  ack: () => { state.plan.ack = true; save(); render(); },
  'pick-all': () => { state.plan.picked = state.plan.rows.filter((r) => !r.spec).map((r) => r.key); save(); const y = scrollY; render(); scrollTo(0, y); },
  'pick-none': () => { state.plan.picked = []; save(); const y = scrollY; render(); scrollTo(0, y); },
  discard: () => { if (!confirm('Discard this plan? Your answers stay; progress on started bonuses is kept.')) return; state.plan = null; save(); go('intro'); },
  ics: () => downloadIcs(),
  export: () => exportBackup(),
  restart: () => pickPerson('__restart'),
};
document.addEventListener('toggle', (e) => { const f = e.target.dataset && e.target.dataset.fold; if (f) FOLDS[f] = e.target.open; }, true);
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.closest('form#add-person')) return;
  if (b.closest('summary')) e.preventDefault();
  if (b.dataset.pick) return togglePick(b.dataset.pick);
  if (b.dataset.go) {
    readInputs();
    if (ACTIONS[b.dataset.go]) return ACTIONS[b.dataset.go]();
    if (b.dataset.go === 'build' || b.dataset.go === 'rebuild') { buildPlan(); return go(state.plan.rows.length ? 'wrap' : 'plan'); }
    return go(b.dataset.go);
  }
  if (b.dataset.bank) {
    readInputs();
    if (b.dataset.bank === '__none') { state.noBanks = !state.noBanks; state.bankStatus = {}; }
    else {
      state.noBanks = false;
      const k = b.dataset.bank, cur = state.bankStatus[k] || {};
      if (cur.open) delete cur.open; else cur.open = true;
      if (Object.keys(cur).length) state.bankStatus[k] = cur; else delete state.bankStatus[k];
    }
    return render();
  }
  if (b.dataset.closedkind) {
    const k = b.dataset.b, kind = b.dataset.closedkind, cur = state.bankStatus[k] || {};
    if (cur[kind]) delete cur[kind]; else cur[kind] = addMonths(todayISO().slice(0, 7), -6);
    if (Object.keys(cur).length) state.bankStatus[k] = cur; else delete state.bankStatus[k];
    save(); const y = scrollY; render(); scrollTo(0, y); return;
  }
  if (b.dataset.freq) { readInputs(); state.freq = b.dataset.freq; setDD(); return render(); }
  if (b.dataset.pace) { readInputs(); state.pace = +b.dataset.pace; return render(); }
  if (b.dataset.step) return toggleStep(b.dataset.key, +b.dataset.step);
  if (b.dataset.dqf) { state.dq.f = b.dataset.dqf; return render(); }
  if (b.dataset.started) return addStarted(b.dataset.started);
  if (b.dataset.reset) return resetBank(b.dataset.reset);
  if (b.dataset.switch) return switchTo(+b.dataset.switch);
});
document.addEventListener('pointerover', (e) => {
  const g = e.target.closest && e.target.closest('#payout-chart g.bar');
  const tip = $('#payout-chart .tooltip');
  if (!tip) return;
  if (!g) { tip.classList.remove('show'); return; }
  const x = chartData[+g.dataset.i]; if (!x) return;
  const box = $('#payout-chart').getBoundingClientRect(), r = g.getBoundingClientRect();
  tip.innerHTML = `<b>${fmt(x.m + '-15', { month: 'long', year: 'numeric' })}</b><br>Received ${usd(x.got)} · Expected ${usd(x.exp)}${x.names.length ? '<br>' + x.names.map(esc).join('<br>') : ''}`;
  tip.style.left = `${Math.min(box.width - 80, Math.max(80, r.left - box.left + r.width / 2))}px`;
  tip.style.top = `${r.top - box.top + 30}px`;
  tip.classList.add('show');
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-jump]');
  if (!a) return;
  e.preventDefault();
  const el = document.getElementById('row-' + a.dataset.jump);
  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1400); }
});
function setDD() { state.dd = Math.round(((state.payPer || 0) * PAY[state.freq || 'monthly'].n) / 12); }
document.addEventListener('input', (e) => {
  const id = e.target.id;
  if (id === 'dd') { const v = +e.target.value.replace(/[^0-9]/g, ''); state.payPer = v; setDD(); const m = $('#per-month'); if (m) m.innerHTML = `= about <b>${usd(state.dd)}</b> a month`; }
  if (id === 'other-banks') { state.otherBanks = e.target.value; const nx = $('.nav .primary'); if (nx) nx.disabled = !(Object.keys(state.bankStatus).length || state.noBanks || state.otherBanks.trim()); }
  if (id === 'dq') {
    state.dq.q = e.target.value; const pos = e.target.selectionStart; render();
    const el = $('#dq'); if (el) { el.focus(); el.setSelectionRange(pos, pos); }
  }
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'person') return pickPerson(t.value);
  if (t.id === 'dq-sort') { state.dq.sort = t.value; return render(); }
  if (t.dataset.closed) { const v = state.bankStatus[t.dataset.closed]; if (v) { v[t.dataset.k || 'checking'] = t.value || todayISO().slice(0, 7); save(); } return; }
  if (t.id === 'cash') { state.cash = Math.max(0, +t.value.replace(/[^0-9]/g, '') || 0); save(); return render(); }
  if (t.dataset.editStep) {
    const k = t.dataset.key, i = +t.dataset.editStep, v = t.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > todayISO()) return toast('Pick a date up to today.');
    const st = state.progress[k] = prog(k).slice(); st[i] = v;
    if (i === 3 && state.received[k]) state.received[k].date = v;
    save(); const y = window.scrollY; render(); window.scrollTo(0, y); return toast('Date updated. Later estimates moved with it.');
  }
  if (t.dataset.editAmount) { const k = t.dataset.editAmount; if (state.received[k]) { state.received[k].amount = Math.max(0, Math.round(+t.value || 0)); save(); render(); toast('Amount updated.'); } return; }
  if (t.dataset.rename) {
    const name = t.value.trim(); if (!name) return render();
    try { const r = await fetch(`/api/people/${t.dataset.rename}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      if (!r.ok) throw await r.json(); await loadPeople(); render(); toast('Name saved.'); } catch (err) { toast((err && err.error) || 'Could not rename'); render(); }
    return;
  }
  if (t.id === 'restore-file' && t.files[0]) return restoreBackup(t.files[0]);
  if (t.id !== 'update-file' || !t.files[0]) return;
  try {
    const j = JSON.parse(await e.target.files[0].text());
    const r = await fetch('/api/deals/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(j) });
    const out = await r.json();
    if (!r.ok) throw new Error(out.error);
    await loadDeals();
    toast(`Loaded ${out.count} deals.${state.plan ? ' Check your plan for changes.' : ''}`);
    render();
  } catch (err) { toast('Could not load that file: ' + (err.message || 'not a deals file')); }
});
function toggleStep(k, i, quiet) {
  const before = { p: state.progress[k] ? state.progress[k].slice() : null, r: state.received[k] ? { ...state.received[k] } : null };
  const st = state.progress[k] = prog(k).slice();
  st[i] = st[i] ? null : todayISO();
  if (!st.some(Boolean)) delete state.progress[k];
  const d = dealByKey(k) || (state.plan && (state.plan.rows.find((r) => r.key === k) || {}).snap);
  if (i === 3) {
    if (st[3] && d) state.received[k] = { name: dealName(d), amount: d.bonus_amount, date: st[3] };
    else delete state.received[k];
  }
  save();
  const y = window.scrollY; render(); window.scrollTo(0, y);
  if (quiet || !d) return;
  const undo = { label: 'Undo', run: () => {
    if (before.p) state.progress[k] = before.p; else delete state.progress[k];
    if (before.r) state.received[k] = before.r; else delete state.received[k];
    save(); const yy = window.scrollY; render(); window.scrollTo(0, yy);
  } };
  if (st[i] && i === 3) { celebrate(); toast(`+${usd(d.bonus_amount)} from ${d.institution}. Logged in Received.`, undo); }
  else if (st[i]) toast(`${stepsFor(d)[i]}: ${d.institution} ✓`, undo);
  else toast(`Unmarked ${stepsFor(d)[i]} for ${d.institution}`, undo);
}
// Clears every step (and the received bonus) for one bank, with Undo.
function resetBank(k) {
  const before = { p: state.progress[k] ? state.progress[k].slice() : null, r: state.received[k] ? { ...state.received[k] } : null };
  delete state.progress[k]; delete state.received[k];
  save(); const y = window.scrollY; render(); window.scrollTo(0, y);
  const d = dealByKey(k) || (state.plan && (state.plan.rows.find((r) => r.key === k) || {}).snap) || { institution: 'this bank' };
  toast(`Reset ${d.institution}: all steps cleared`, { label: 'Undo', run: () => {
    if (before.p) state.progress[k] = before.p; if (before.r) state.received[k] = before.r;
    save(); const yy = window.scrollY; render(); window.scrollTo(0, yy);
  } });
}
function readInputs() {
  const dd = $('#dd');
  if (dd) { const v = Math.max(0, +dd.value.replace(/[^0-9]/g, '')); if (v) { state.payPer = v; setDD(); } }
  const ob = $('#other-banks'); if (ob) state.otherBanks = ob.value;
}

document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'add-person') return;
  e.preventDefault();
  const name = e.target.name.value.trim();
  if (!name) return toast('Type a name first.');
  try {
    const r = await fetch('/api/people', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const j = await r.json(); if (!r.ok) throw j;
    toast(`Added ${j.name}. Answer the questions to make their plan.`);
    await switchTo(j.id);
  } catch (err) { toast((err && err.error) || 'Could not add that person'); }
});

// A bonus you'd already started before using the app (or outside the plan): add it, opened today.
function addStarted(key) {
  const d = dealByKey(key), p = state.plan;
  if (!d || !p) return;
  const gs = new Set(groupsOf(d));
  const clash = p.rows.find((r) => groupsOf(rowDeal(r)).some((g) => gs.has(g)));
  if (clash && prog(clash.key).some(Boolean)) return toast(`You've already started ${rowDeal(clash).institution} in your plan.`);
  if (clash) p.rows = p.rows.filter((r) => r !== clash);
  const s = Math.max(0, Math.floor(daysBetween(p.start, todayISO()) / 7)), win = winOf(d);
  p.rows.push({ key, s, opt: s, last: s + win - 1, payWeek: s + win + Math.ceil((d.payout_days ?? 30) / 7),
    snap: { institution: d.institution, product: d.product, bonus_amount: d.bonus_amount, req_type: reqType(d), source_url: d.source_url } });
  p.rows.sort((a, b) => a.s - b.s);
  p.skipped = p.skipped.filter((x) => !groupsOf(dealByKey(x.key) || {}).some((g) => gs.has(g)));
  state.progress[key] = [todayISO(), null, null, null];
  save(); go('plan');
  toast(`Added ${d.institution}, opened today. Fix the date on its card if you opened it earlier.`);
}

// Calendar file (.ics) with every upcoming step. Made on this computer; nothing is sent anywhere.
function downloadIcs() {
  const p = state.plan; if (!p) return;
  const ev = [], stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const add = (date, title, desc, uid) => ev.push(['BEGIN:VEVENT', `UID:${uid}@bank-bonus-deals.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${date.replace(/-/g, '')}`,
    `DTEND;VALUE=DATE:${addDays(date, 1).replace(/-/g, '')}`, `SUMMARY:${title.replace(/[,;\\]/g, ' ')}`, `DESCRIPTION:${desc.replace(/[,;\\]/g, ' ').replace(/\n/g, ' ')}`,
    'BEGIN:VALARM', 'TRIGGER:-PT15H', 'ACTION:DISPLAY', `DESCRIPTION:${title.replace(/[,;\\]/g, ' ')}`, 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  for (const r of p.rows.filter(isPicked)) {
    if (r.spec && !prog(r.key)[0]) continue;
    const d = rowDeal(r), st = prog(r.key), T = rowDates(r), id = r.key.replace(/[^a-z0-9-]/gi, '');
    if (!st[0]) add(T.open, `Open ${d.institution} for the ${usd(d.bonus_amount)} bonus`, `Offer source: ${safeUrl(d.source_url)}`, id + '-open');
    if (!st[1] && reqType(d) === 'direct_deposit') add(addDays(T.open, 10), `Set up direct deposit to ${d.institution}`, 'Split your paycheck in your payroll site.', id + '-dd');
    if (!st[2]) add(addDays(T.deadline, -7), `${d.institution}: deposit deadline in 1 week`, `Finish ${usd(need(d))} by ${fmtY(T.deadline)}.`, id + '-due');
    if (!state.received[r.key]) add(T.pay, `Check for the ${d.institution} ${usd(d.bonus_amount)} bonus`, 'Estimate. Tap Payout hit in the app when it lands.', id + '-pay');
    add(T.closeAfter, `${d.institution}: OK to close if you want (estimate)`, 'Check the early-closure terms first.', id + '-close');
  }
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bank Bonus Deals//EN', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n');
  downloadFile(`bank-bonus-plan-${norm(me())}.ics`, ics, 'text/calendar');
  toast('Calendar file downloaded. Open it to add the dates to Calendar.');
}
function downloadFile(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function profileBody() {
  return { haveBanks: Object.keys(state.bankStatus), bankStatus: state.bankStatus, noBanks: state.noBanks, otherBanks: state.otherBanks,
    dd: state.dd, freq: state.freq, payPer: state.payPer, pace: state.pace, cash: state.cash,
    progress: state.progress, received: state.received, plan: state.plan };
}
function exportBackup() {
  downloadFile(`bank-bonus-backup-${norm(me())}-${todayISO()}.json`, JSON.stringify({ app: 'bank-bonus-deals', person: me(), saved: todayISO(), profile: profileBody() }, null, 1), 'application/json');
  toast('Backup downloaded to your Downloads folder.');
}
async function restoreBackup(file) {
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'bank-bonus-deals' || !j.profile) throw new Error('That is not a Stash Galaxy backup.');
    if (!confirm(`Load this backup (from ${j.saved || 'unknown date'}) into ${me()}'s plan? It replaces what's there now.`)) return;
    const r = await fetch(api('/api/profile'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(j.profile) });
    if (!r.ok) throw new Error((await r.json()).error);
    await switchTo(state.person); toast('Backup loaded.');
  } catch (err) { toast('Could not load that backup: ' + (err.message || 'not a backup file')); }
}

async function pickPerson(v) {
  const post = (url, method, body) => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => r.json().then((j) => (r.ok ? j : Promise.reject(j))));
  try {
    if (v === '__manage') return go('settings');
    if (v === '__add') {
      const name = prompt('Name for the new person (first name is fine):');
      if (!name) return render();
      const p = await post('/api/people', 'POST', { name });
      await switchTo(p.id);
    } else if (v === '__rename') {
      const name = prompt('New name:', me());
      if (name) await post(`/api/people/${state.person}`, 'PUT', { name });
      await loadPeople(); render();
    } else if (v === '__restart') {
      if (!confirm(`Start over for ${me()}? This clears ${me()}'s answers, plan, progress and received list ${WHERE}.`)) return render();
      await fetch(api('/api/profile'), { method: 'DELETE', headers: { 'Content-Type': 'application/json' } });
      await switchTo(state.person);
    } else await switchTo(+v);
  } catch (err) { toast((err && err.error) || 'Could not do that'); render(); }
}
async function switchTo(id) {
  clearTimeout(saveTimer);
  const t = $('.toast'); if (t) t.classList.remove('show');
  localStorage.setItem('bbd-person', String(id));
  state = freshState({ deals: state.deals, hidden: state.hidden, dealsVersion: state.dealsVersion, people: state.people, person: id });
  await loadPeople();
  const prof = await fetch(api('/api/profile')).then((r) => r.json());
  if (prof.saved) restore(prof);
  go(state.plan ? 'plan' : 'intro');
}

// ---------- start ----------
async function loadDeals() {
  const [all, v] = await Promise.all([fetch('/api/deals').then((r) => r.json()), fetch('/api/deals/version').then((r) => r.json())]);
  state.hidden = all.filter(ruleOut).map((d) => ({ d, why: ruleOut(d) }));
  state.deals = all.filter((d) => !ruleOut(d)); state.dealsVersion = v.version;
}
async function loadPeople() { state.people = await fetch('/api/people').then((r) => r.json()); }
(async () => {
  try {
    await Promise.all([loadDeals(), loadPeople()]);
    const want = +localStorage.getItem('bbd-person');
    state.person = state.people.some((p) => p.id === want) ? want : (state.people[0] || { id: 1 }).id;
    const prof = await fetch(api('/api/profile')).then((r) => r.json());
    if (prof.saved) restore(prof);
    if (state.plan && prof.plan && state.plan.rows.length !== prof.plan.rows.length) buildPlan();
    go('welcome');
  } catch (err) { console.error(err); app.innerHTML = '<p class="q">Could not load deals. Is the app running?</p>'; }
})();
// ---------- background: a quiet starfield with the odd shooting star ----------
(function sky() {
  const c = document.createElement('canvas'); c.id = 'sky'; c.setAttribute('aria-hidden', 'true'); document.body.prepend(c);
  const g = c.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dog = new Image(), pup = new Image(); dog.src = 'icons/dog-sun.png'; pup.src = 'icons/dog-small.png';
  let boostUntil = 0, boostLen = 1;
  let W, H, dpr, sys = null, stars = [], fly = [], prevT = 0, shoots = [], nextShoot = performance.now() + 1200, last = 0, raf = 0;
  function size() {
    dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    c.width = W * dpr; c.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Two layers: lots of faint dust, plus fewer brighter stars.
    const n = Math.min(420, Math.round((W * H) / 3600));
    stars = Array.from({ length: n }, (_, i) => { const big = i % 5 === 0;
      return { x: Math.random() * W, y: Math.random() * H, r: big ? Math.random() * 1.1 + 0.6 : Math.random() * 0.55 + 0.2,
        a: big ? Math.random() * 0.5 + 0.35 : Math.random() * 0.35 + 0.12, s: Math.random() * 0.0015 + 0.0004, p: Math.random() * 6.28,
        c: big && Math.random() < 0.25 ? (Math.random() < 0.5 ? '#ffe7b8' : '#c9d8ff') : '#dbe4ff' }; });
    // Flying through space: stars come out of the middle of the screen toward you.
    const m = Math.min(900, Math.round((W * H) / 1400));
    fly = Array.from({ length: m }, () => newFly(Math.random()));
    // A small solar system tucked into the top corner. Planets take minutes to go round.
    const unit = Math.min(W, H) * (W < 700 ? 0.24 : 0.2);
    sys = { x: W * (W < 700 ? 0.74 : 0.8), y: H * (W < 700 ? 0.2 : 0.22), sun: W < 700 ? 36 : 52, tilt: -0.32, flat: 0.36, planets: [
      { r: unit * 0.9, size: 1.8, col: '#b8c4d9', per: 70e3, p: 1.2 },
      { r: unit * 1.45, size: 2.8, col: '#e9b87a', per: 140e3, p: 4.1 },
      { r: unit * 2.1, size: 3.2, col: '#8fb3ff', per: 230e3, p: 2.3 },
      { r: unit * 3.0, size: 4.6, col: '#d9c49a', per: 420e3, p: 5.4, ring: true },
    ] };
    draw(performance.now());
  }
  function newFly(z) {
    const tint = Math.random();
    return { x: (Math.random() * 2 - 1) * 1.2, y: (Math.random() * 2 - 1) * 1.2, z: Math.max(0.04, z), c: tint < 0.12 ? '255,231,184' : tint < 0.24 ? '201,216,255' : '230,236,255' };
  }
  function proj(f) { return [W / 2 + (f.x / f.z) * W * 0.5, H / 2 + (f.y / f.z) * H * 0.5]; }
  function draw(t) {
    g.clearRect(0, 0, W, H);
    const dt = still ? 0 : Math.min(60, t - (prevT || t)); prevT = t;
    const bk = boostUntil > t ? Math.sin(Math.PI * (1 - (boostUntil - t) / boostLen)) : 0; // 0 → 1 → 0 while jumping to the next planet
    const v = 0.000016 * dt * (1 + bk * 40); // normally a slow drift: about a minute from far away to passing you
    for (const f of fly) {
      const z0 = f.z; f.z -= v;
      let [x, y] = proj(f);
      if (f.z < 0.04 || x < -20 || x > W + 20 || y < -20 || y > H + 20) { Object.assign(f, newFly(1)); continue; }
      const near = 1 - f.z, a = Math.min(1, near * 1.2) * 0.7, r = near * near * 1.4 + 0.25;
      if (bk > 0.05 && near > 0.2) { // streak when close, like moving fast
        const [px, py] = proj({ x: f.x, y: f.y, z: Math.min(1, z0 + v * 4) });
        g.strokeStyle = `rgba(${f.c},${a * 0.6})`; g.lineWidth = r; g.beginPath(); g.moveTo(px, py); g.lineTo(x, y); g.stroke();
      }
      g.fillStyle = `rgba(${f.c},${a})`; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
    }
    for (const s of stars) {
      g.globalAlpha = still ? s.a : s.a * (0.65 + 0.35 * Math.sin(t * s.s + s.p));
      g.fillStyle = s.c; g.beginPath(); g.arc(s.x, s.y, s.r, 0, 6.283); g.fill();
    }
    g.globalAlpha = 1;
    if (sys && ['intro', 'welcome'].includes(state.screen)) {
      const T = still ? 0 : t, R = sys.sun;
      const pos = sys.planets.map((pl) => { const ang = pl.p + (T / pl.per) * 6.283; return { pl, x: Math.cos(ang) * pl.r, y: Math.sin(ang) * pl.r * sys.flat }; });
      const planet = ({ pl, x, y }) => {
        g.globalAlpha = y < 0 ? 0.5 : 0.85;
        if (pl.ring) { g.strokeStyle = 'rgba(217,196,154,0.55)'; g.lineWidth = 1; g.beginPath(); g.ellipse(x, y, pl.size * 2.1, pl.size * 0.7, 0, 0, 6.283); g.stroke(); }
        g.fillStyle = pl.col; g.beginPath(); g.arc(x, y, pl.size, 0, 6.283); g.fill(); g.globalAlpha = 1;
      };
      g.save(); g.translate(sys.x, sys.y); g.rotate(sys.tilt);
      g.strokeStyle = 'rgba(143,179,255,0.1)'; g.lineWidth = 1;
      for (const pl of sys.planets) { g.beginPath(); g.ellipse(0, 0, pl.r, pl.r * sys.flat, 0, 0, 6.283); g.stroke(); }
      pos.filter((q) => q.y < 0).forEach(planet); // behind the sun
      g.restore();
      // the sun: a warm glow with the dog in the middle
      g.save(); g.translate(sys.x, sys.y);
      const pulse = still ? 1 : 1 + 0.04 * Math.sin(t / 1400);
      const glow = g.createRadialGradient(0, 0, R * 0.7, 0, 0, R * 3.6 * pulse);
      glow.addColorStop(0, 'rgba(255,214,130,0.85)'); glow.addColorStop(0.3, 'rgba(255,190,100,0.35)'); glow.addColorStop(1, 'rgba(255,170,90,0)');
      g.fillStyle = glow; g.beginPath(); g.arc(0, 0, R * 3.6 * pulse, 0, 6.283); g.fill();
      g.shadowColor = 'rgba(255,210,120,0.9)'; g.shadowBlur = R * 0.8;
      if (dog.complete && dog.naturalWidth) g.drawImage(dog, -R, -R, R * 2, R * 2);
      else { g.fillStyle = 'rgba(255,226,170,0.9)'; g.beginPath(); g.arc(0, 0, R * 0.4, 0, 6.283); g.fill(); }
      g.shadowBlur = 0;
      g.strokeStyle = 'rgba(255,222,150,0.95)'; g.lineWidth = 2.5; g.beginPath(); g.arc(0, 0, R + 1.5, 0, 6.283); g.stroke();
      g.rotate(sys.tilt); pos.filter((q) => q.y >= 0).forEach(planet); // in front of the sun
      g.restore();
    }
    for (const sh of shoots) {
      const k = (t - sh.t0) / sh.d; if (k >= 1) continue;
      const x = sh.x + sh.vx * k, y = sh.y + sh.vy * k, len = 120;
      const tx = x - (sh.vx / sh.m) * len * 1.4, ty = y - (sh.vy / sh.m) * len * 1.4;
      const a = k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88;
      const grad = g.createLinearGradient(x, y, tx, ty);
      grad.addColorStop(0, `rgba(255,236,200,${0.85 * a})`); grad.addColorStop(1, 'rgba(143,179,255,0)');
      g.strokeStyle = grad; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke();
      if (pup.complete && pup.naturalWidth) {
        const r = sh.r; g.save(); g.globalAlpha = a; g.translate(x, y); g.rotate(sh.spin * k);
        g.drawImage(pup, -r, -r, r * 2, r * 2); g.restore(); g.globalAlpha = 1;
      }
    }
  }
  function loop(t) {
    raf = requestAnimationFrame(loop);
    if (t - last < 33) return; last = t; // about 30 frames a second is plenty
    shoots = shoots.filter((sh) => t - sh.t0 < sh.d);
    if (t > nextShoot && shoots.length < 3) {
      const vx = -(320 + Math.random() * 300), vy = 160 + Math.random() * 160;
      shoots.push({ x: W * (0.3 + Math.random() * 0.75), y: H * Math.random() * 0.55, vx, vy, m: Math.hypot(vx, vy), t0: t,
        d: 1300 + Math.random() * 700, r: 15 + Math.random() * 7, spin: (Math.random() - 0.5) * 2 });
      nextShoot = t + 2200 + Math.random() * 3500;
    }
    draw(t);
  }
  addEventListener('resize', size);
  window.skyRedraw = () => draw(performance.now());
  window.skyBoost = (ms) => { if (!still) { boostLen = ms; boostUntil = performance.now() + ms; } };
  document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); if (!document.hidden && !still) raf = requestAnimationFrame(loop); });
  size();
  if (!still) raf = requestAnimationFrame(loop);
})();
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (TABS.includes(h) && h !== state.screen && state.screen !== 'welcome') go(h); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
