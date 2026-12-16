/**
 * Adds prepared journal guides as UNPUBLISHED drafts (once per slug; never overwrites an entry).
 * Review, edit and publish them in Admin > Journal. Content lives in jobs/content/.
 * A settings flag per batch stops it after the first complete run.
 */
const db = require('../config/db');
const logger = require('../config/winston');
const journalService = require('../services/journal.service');

const BATCHES = [
  { flag: 'journal_seed_guides_1', items: () => require('./content/journal-guides-1') },
];

let running = null;

async function run() {
  for (const b of BATCHES) {
    const done = await db.query('SELECT `value` FROM system_settings WHERE `key` = ?', [b.flag]);
    if (done.length) continue;
    let added = 0;
    for (const a of b.items()) {
      const [exists] = await db.query('SELECT id FROM journal_entries WHERE slug = ?', [a.slug]);
      if (exists) continue;
      await journalService.create({ ...a, isPublished: false, isFeatured: false, publishedAt: new Date().toISOString() }, null, null);
      added += 1;
    }
    await db.query(
      "INSERT IGNORE INTO system_settings (`group`, `key`, `value`, `type`, `is_public`, `description`) VALUES ('internal', ?, ?, 'string', 0, 'Internal: journal drafts added')",
      [b.flag, new Date().toISOString()],
    );
    logger.info(`[journal-seed] ${b.flag}: ${added} draft(s) added`);
  }
}

function runOnce() {
  if (!running) running = run().catch((e) => { running = null; logger.warn(`[journal-seed] ${e.message}`); });
  return running;
}

module.exports = { runOnce };
