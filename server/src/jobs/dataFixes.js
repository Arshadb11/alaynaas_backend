/**
 * Small one-time data corrections that have no Admin screen. Each fix runs once (settings flag per fix)
 * and only touches the exact row it was written for.
 */
const db = require('../config/db');
const logger = require('../config/winston');

const FIXES = [
  {
    flag: 'seed_home_sections_v1',
    // Homepage sections editable in Admin > Storefront > Homepage (defaults in services/homeSections.defaults.js)
    run: () => db.query(
      "INSERT IGNORE INTO system_settings (`group`, `key`, `value`, `type`, `is_public`, `description`) VALUES ('homepage', 'home_sections', ?, 'json', 1, 'Homepage sections: collection, bands, brand tiles, reviews, journal, sign-up')",
      [JSON.stringify(require('../services/homeSections.defaults'))],
    ),
  },
  {
    flag: 'fix_size_4x10ml_name_ar',
    // The "4 x 10ml Set" size (Discovery Set) was created with a garbled Arabic name
    run: () => db.query(
      "UPDATE product_sizes SET name_ar = ? WHERE name = '4 x 10ml Set' AND unit = 'pcs' AND value = 4 AND name_ar <> ?",
      ['4 × 10 مل', '4 × 10 مل'],
    ),
  },
];

let running = null;

async function run() {
  for (const f of FIXES) {
    const done = await db.query('SELECT `value` FROM system_settings WHERE `key` = ?', [f.flag]);
    if (done.length) continue;
    const r = await f.run();
    await db.query(
      "INSERT IGNORE INTO system_settings (`group`, `key`, `value`, `type`, `is_public`, `description`) VALUES ('internal', ?, ?, 'string', 0, 'Internal: one-time data fix applied')",
      [f.flag, new Date().toISOString()],
    );
    logger.info(`[data-fix] ${f.flag}: ${Number(r?.affectedRows || 0)} row(s)`);
  }
}

function runOnce() {
  if (!running) running = run().catch((e) => { running = null; logger.warn(`[data-fix] ${e.message}`); });
  return running;
}

module.exports = { runOnce };
