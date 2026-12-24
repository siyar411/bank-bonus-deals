// Small local database (one SQLite file in ./data). Uses Node's built-in SQLite,
// so nothing needs to be installed beyond Node itself.
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id           INTEGER PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Shared board: everyone sees the same deals.
CREATE TABLE IF NOT EXISTS deals (
  id                 INTEGER PRIMARY KEY,
  kind               TEXT NOT NULL CHECK (kind IN ('bank','card')),
  institution        TEXT NOT NULL,
  product            TEXT NOT NULL DEFAULT '',
  bonus_amount       INTEGER NOT NULL CHECK (bonus_amount > 0),
  dd_amount          INTEGER,            -- direct deposit needed (bank)
  spend_amount       INTEGER,            -- spend needed (card)
  days_to_complete   INTEGER,            -- window to meet requirements
  keep_open_days     INTEGER,            -- keep open this long to avoid clawback
  eligibility_months INTEGER,            -- e.g. 24 = once every 24 months
  eligibility_note   TEXT NOT NULL DEFAULT '',
  annual_fee         INTEGER NOT NULL DEFAULT 0 CHECK (annual_fee = 0 OR kind = 'bank'),
  monthly_fee_note   TEXT NOT NULL DEFAULT '',
  requirements       TEXT NOT NULL DEFAULT '',
  availability       TEXT NOT NULL DEFAULT '',
  expires_on         TEXT,
  source_url         TEXT NOT NULL,
  last_checked       TEXT NOT NULL,
  notes              TEXT NOT NULL DEFAULT '',
  archived           INTEGER NOT NULL DEFAULT 0,
  added_by           INTEGER REFERENCES users(id),
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Private tracker: every row belongs to one person.
CREATE TABLE IF NOT EXISTS tracker (
  id                INTEGER PRIMARY KEY,
  user_id           INTEGER NOT NULL REFERENCES users(id),
  deal_id           INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('bank','card')),
  institution       TEXT NOT NULL,
  product           TEXT NOT NULL DEFAULT '',
  bonus_amount      INTEGER,
  opened_on         TEXT,
  dd_amount         INTEGER,
  dd_deadline       TEXT,
  dd_done           INTEGER NOT NULL DEFAULT 0,
  spend_amount      INTEGER,
  spend_deadline    TEXT,
  spend_done        INTEGER NOT NULL DEFAULT 0,
  bonus_received_on TEXT,
  keep_open_until   TEXT,
  closed_on         TEXT,
  eligible_again_on TEXT,
  notes             TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS tracker_user ON tracker(user_id);
`);

// Upgrades for databases made by earlier versions.
const dealCols = db.prepare('PRAGMA table_info(deals)').all().map((c) => c.name);
if (!dealCols.includes('verified')) db.exec('ALTER TABLE deals ADD COLUMN verified INTEGER NOT NULL DEFAULT 0');
if (!dealCols.includes('verify_note')) db.exec("ALTER TABLE deals ADD COLUMN verify_note TEXT NOT NULL DEFAULT ''");
if (!dealCols.includes('payout_days')) db.exec('ALTER TABLE deals ADD COLUMN payout_days INTEGER');
if (!dealCols.includes('payout_from')) db.exec("ALTER TABLE deals ADD COLUMN payout_from TEXT NOT NULL DEFAULT 'requirement'");
if (!dealCols.includes('payout_note')) db.exec("ALTER TABLE deals ADD COLUMN payout_note TEXT NOT NULL DEFAULT ''");
for (const [col, def] of [['slug', 'TEXT'], ['req_type', "TEXT NOT NULL DEFAULT 'direct_deposit'"],
  ['deposit_amount', 'INTEGER'], ['hold_days', 'INTEGER'], ['doc_url', "TEXT NOT NULL DEFAULT ''"], ['excl_group', "TEXT NOT NULL DEFAULT ''"], ['regions', "TEXT NOT NULL DEFAULT ''"]]) {
  if (!dealCols.includes(col)) db.exec(`ALTER TABLE deals ADD COLUMN ${col} ${def}`);
}
db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
// Each person's saved answers, plan and progress (one row per person, stored as JSON).
db.exec(`CREATE TABLE IF NOT EXISTS profile (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id),
  data       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

// Single user for now. Accounts get added later; every tracker query already filters by user.
db.prepare(`INSERT OR IGNORE INTO users (id, display_name) VALUES (1, 'Me')`).run();

// Researched deals are replaced as a set whenever a newer list arrives (from seed/deals.json
// at startup, or from an update file loaded in the app). Deals added by people are kept.
function replaceResearched(deals, version) {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM deals WHERE added_by IS NULL').run();
    for (const d of deals) {
      const cols = Object.keys(d);
      db.prepare(`INSERT INTO deals (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(d));
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('seed_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(version));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function dealsVersion() {
  const r = db.prepare("SELECT value FROM meta WHERE key = 'seed_version'").get();
  return r ? Number(r.value) || 0 : 0;
}

module.exports = { db, DB_PATH, replaceResearched, dealsVersion };
