/**
 * One-time SKU clean-up (2026-12-17).
 *
 * Format: ALY-<type>-<number>, numbered in launch order.
 *   EDP = eau de parfum, BKH = bakhoor, OIL = concentrated oil, EXC = exclusive creation, SET = set
 * Sizes are not part of the product SKU. Feeds that need one code per size (e.g. Google Shopping)
 * add the size: ALY-EDP-001-100, ALY-EDP-001-10.
 *
 * Safe to run more than once:
 * - a product is changed only while it still has its old SKU (or none);
 * - a settings flag stops it after the first full run.
 * Past orders keep the SKU they were placed with (order_items has its own copy).
 */
const db = require('../config/db');
const logger = require('../config/winston');

const FLAG = 'migration_sku_v1';
// slug: [old SKU (null = none), new SKU]
const MAP = {
  formula7: ['ALY-FS01', 'ALY-EDP-001'],
  'ember-noir': ['ALY-EN02', 'ALY-EDP-002'],
  'lost-summer': ['ALY-LS003', 'ALY-EDP-003'],
  'after-dark': ['AD-004', 'ALY-EDP-004'],
  'velvet-ember': [null, 'ALY-EDP-005'],
  'oud-smoke': ['ALY-OS', 'ALY-EDP-006'],
  'royal-incense': ['ALY-RY-IN', 'ALY-EDP-007'],
  'oud-heritage': ['ALY-OH', 'ALY-EDP-008'],
  'silk-epoque': ['ALY-SE', 'ALY-EDP-009'],
  'bakhoor-al-emarat': ['BKHR-001', 'ALY-BKH-001'],
  'turkish-rose-sandal': ['ALY-OL-001', 'ALY-OIL-001'],
  'mukhallat-taj': [null, 'ALY-OIL-002'],
  'oud-exclusive': ['EX-001', 'ALY-EXC-001'],
  'royal-chypre': ['EX-002', 'ALY-EXC-002'],
  'discovery-set': ['DS-001', 'ALY-SET-001'],
  'crown-discovery-set': ['ALY-CDS', 'ALY-SET-002'],
};

let running = null;

async function run() {
  const done = await db.query('SELECT `value` FROM system_settings WHERE `key` = ?', [FLAG]);
  if (done.length) return;
  let changed = 0;
  for (const [slug, [oldSku, newSku]] of Object.entries(MAP)) {
    const r = oldSku === null
      ? await db.query("UPDATE products SET sku = ? WHERE slug = ? AND (sku IS NULL OR sku = '')", [newSku, slug])
      : await db.query('UPDATE products SET sku = ? WHERE slug = ? AND sku = ?', [newSku, slug, oldSku]);
    changed += Number(r?.affectedRows || 0);
  }
  await db.query(
    "INSERT IGNORE INTO system_settings (`group`, `key`, `value`, `type`, `is_public`, `description`) VALUES ('internal', ?, ?, 'string', 0, 'Internal: SKU clean-up has run')",
    [FLAG, new Date().toISOString()],
  );
  logger.info(`[sku-migration] ${changed} product SKU(s) updated`);
}

/** Runs once per server start until it has completed; errors are logged and retried next start. */
function runOnce() {
  if (!running) running = run().catch((e) => { running = null; logger.warn(`[sku-migration] ${e.message}`); });
  return running;
}

module.exports = { runOnce, MAP };
