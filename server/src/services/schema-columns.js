/**
 * Adds a column to an existing table the first time it is needed (no manual migration).
 * Safe to call on every request: checked once per process, and a concurrent "duplicate column" is ignored.
 */
const db = require('../config/db');

const done = new Map();

function ensureColumn(table, column, definition) {
  const key = `${table}.${column}`;
  if (!done.has(key)) {
    done.set(key, (async () => {
      const [row] = await db.query(
        'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, column]
      );
      if (Number(row.n)) return;
      try {
        await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
      } catch (e) {
        if (e.errno !== 1060 && e.code !== 'ER_DUP_FIELDNAME') throw e; // added meanwhile by another request
      }
    })().catch((e) => { done.delete(key); throw e; }));
  }
  return done.get(key);
}

/** Language the customer used on the website ('en' | 'ar'), for their emails. */
const ensureOrderLang = () => ensureColumn('orders', 'customer_lang', "VARCHAR(5) NULL");
const ensureCustomerLang = () => ensureColumn('customers', 'lang', "VARCHAR(5) NULL");

module.exports = { ensureColumn, ensureOrderLang, ensureCustomerLang };
