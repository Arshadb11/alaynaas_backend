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
  { flag: 'journal_seed_guides_2', items: () => require('./content/journal-guides-2') },
  { flag: 'journal_seed_guides_3', items: () => require('./content/journal-guides-3') },
];

/**
 * The first 11 short brand stories (about 100 words each) are unpublished, NOT deleted, once at least one
 * of the new guides is published, so the journal is never empty. They stay in Admin > Journal and can be
 * published again there. Their old links redirect to /journal on the storefront.
 */
const RETIRE_FLAG = 'journal_retire_short_stories_1';
const RETIRE = [
  'why-alaynaas-exists', 'the-first-fragrance', 'what-makes-a-fragrance-memorable', 'behind-the-bottle',
  'before-a-fragrance-is-released', 'the-search-for-the-right-materials', 'learning-fragrance-from-the-ground-up',
  'when-a-formula-doesnt-work', 'building-alaynaas-from-the-uae', 'the-story-behind-lost-summer',
  'why-we-dont-want-another-generic-perfume',
];
const NEW_GUIDES = ['how-to-make-perfume-last-longer-uae-heat', 'winter-perfumes-uae'];

async function retireShortStories() {
  const done = await db.query('SELECT `value` FROM system_settings WHERE `key` = ?', [RETIRE_FLAG]);
  if (done.length) return true;
  const live = await db.query(
    `SELECT COUNT(*) AS n FROM journal_entries WHERE is_published = 1 AND slug IN (${NEW_GUIDES.map(() => '?').join(',')})`,
    NEW_GUIDES,
  );
  if (!Number(live[0]?.n)) return false; // wait until a new guide is published
  const r = await db.query(
    `UPDATE journal_entries SET is_published = 0, is_featured = 0 WHERE slug IN (${RETIRE.map(() => '?').join(',')})`,
    RETIRE,
  );
  await db.query(
    "INSERT IGNORE INTO system_settings (`group`, `key`, `value`, `type`, `is_public`, `description`) VALUES ('internal', ?, ?, 'string', 0, 'Internal: short journal stories unpublished')",
    [RETIRE_FLAG, new Date().toISOString()],
  );
  logger.info(`[journal-seed] ${Number(r?.affectedRows || 0)} short stories unpublished`);
  return true;
}

let running = null;
let retired = false;
let lastRetireCheck = 0;

/** Checked at most every 10 minutes per server instance until it has happened. */
async function maybeRetire() {
  if (retired || Date.now() - lastRetireCheck < 10 * 60 * 1000) return;
  lastRetireCheck = Date.now();
  try { retired = await retireShortStories(); } catch (e) { logger.warn(`[journal-seed] retire: ${e.message}`); }
}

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
  return running.then(() => maybeRetire());
}

module.exports = { runOnce };
