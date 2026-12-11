/**
 * AtelierService: the scent game (storefront /atelier), played online and at events, and its leads
 * (Admin > Storefront > Atelier).
 *
 * Flow: play (anonymous, stored with a code) → the engine picks six samples (2ml perfume vials,
 * bakhoor pieces, oud ma'attar pieces: any mix, from the answers), saved with the creation → then either
 *   online: the guest orders the samples free and pays only delivery (one set per code, and per phone
 *           number within ATELIER_SAMPLES_PER_PHONE_DAYS), or buys full sizes / 10ml as usual;
 *   events: the guest claims with name + WhatsApp and the team hands the samples over at the stand.
 * Statuses live in shared/atelier-constants.
 * The table and settings are created on first use, so no manual migration is needed.
 */
const crypto = require('crypto');
const db = require('../config/db');
const redisClient = require('../config/redis');
const loggerService = require('./logger.service');
const { compose, OPTIONS, sampleSet, setStory } = require('./atelier.engine');
const {
  ATELIER_STATUSES: STATUSES, ATELIER_SAMPLE_COUNT, ATELIER_SAMPLE_KINDS, ATELIER_SAMPLES_PER_PHONE_DAYS,
} = require('../../../shared/atelier-constants.cjs');

const err = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const SIZES = ['30', '50', '100'];
const GIFT_EN = 'Your five samples are complimentary. Order them and try them at home.';
const GIFT_AR = 'عيناتك الخمس هدية منا. اطلبها وجرّبها في البيت.';
const SIX_GIFT_EN = 'Your six samples are free. Order them and you only pay for delivery.';
const SIX_GIFT_AR = 'عيناتك الست مجانية. اطلبها وادفع رسوم التوصيل فقط.';
const FOUR_GIFT_EN = 'Leave your name and WhatsApp to claim your four samples and your finishing touch. At our stand we hand them to you right away; online, we message you to arrange them.';
const FOUR_GIFT_AR = 'اترك اسمك ورقم واتساب لتحصل على عيناتك الأربع ولمستك الأخيرة. في جناحنا نسلّمها لك فورًا، وعبر الموقع نراسلك لترتيبها.';
const RITUAL_GIFT_EN = 'Order your whole ritual and we add complimentary 2ml samples to your parcel.';
const RITUAL_GIFT_AR = 'اطلب طقسك كاملًا ونضيف إلى طلبك عينات مجانية بحجم 2 مل.';

const SETTINGS = [
  ['atelier_enabled', 'true', 'boolean', 'Show the Atelier (compose your perfume) page'],
  ['atelier_price_30', '', 'string', 'Atelier price for 30ml (AED, empty hides the size)'],
  ['atelier_price_50', '', 'string', 'Atelier price for 50ml (AED, empty hides the size)'],
  ['atelier_price_100', '', 'string', 'Atelier price for 100ml (AED, empty hides the size)'],
  ['atelier_gift_en', GIFT_EN, 'string', 'Atelier: the free samples offer (English)'],
  ['atelier_gift_ar', GIFT_AR, 'string', 'Atelier: the free samples offer (Arabic)'],
  ['atelier_samples_delivery', '18', 'string', 'Atelier: delivery fee (AED) for an order of free samples only'],
];
// Earlier offer texts (custom formula, Crown Ritual, four samples) move to the current text unless the team edited them
const OLD_GIFT = {
  atelier_gift_en: [['Reserve your formula and receive a complimentary discovery set of four 2ml fragrances.', RITUAL_GIFT_EN, FOUR_GIFT_EN, SIX_GIFT_EN], GIFT_EN],
  atelier_gift_ar: [['احجز تركيبتك واحصل مجانًا على مجموعة استكشاف من أربعة عطور بحجم 2 مل.', RITUAL_GIFT_AR, FOUR_GIFT_AR, SIX_GIFT_AR], GIFT_AR],
};

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS atelier_creations (
          id INT AUTO_INCREMENT PRIMARY KEY,
          code VARCHAR(12) NOT NULL UNIQUE,
          seed INT UNSIGNED NOT NULL,
          lang VARCHAR(5) NOT NULL DEFAULT 'en',
          answers JSON NOT NULL,
          formula JSON NOT NULL,
          label_name VARCHAR(40) NULL,
          name VARCHAR(100) NULL,
          phone VARCHAR(40) NULL,
          email VARCHAR(150) NULL,
          size VARCHAR(5) NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'created',
          admin_note TEXT NULL,
          ip VARCHAR(64) NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          reserved_at TIMESTAMP NULL,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_atelier_status (status, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // The order that took this creation's free samples (one set per creation)
      const col = await db.query("SHOW COLUMNS FROM atelier_creations LIKE 'samples_order_id'");
      if (!col.length) await db.query('ALTER TABLE atelier_creations ADD COLUMN samples_order_id INT NULL DEFAULT NULL');
      // Readable result links are longer than the old AL-XXXXX codes
      const codeCol = await db.query("SHOW COLUMNS FROM atelier_creations LIKE 'code'");
      if (codeCol.length && /varchar\((\d+)\)/i.test(codeCol[0].Type) && Number(RegExp.$1) < 64) await db.query('ALTER TABLE atelier_creations MODIFY code VARCHAR(64) NOT NULL');
      for (const [key, value, type, description] of SETTINGS) {
        await db.query(
          'INSERT IGNORE INTO system_settings (`group`, `key`, `value`, `type`, `is_public`, `description`) VALUES (?, ?, ?, ?, 1, ?)',
          ['atelier', key, value, type, description]
        );
      }
      for (const [key, [olds, to]] of Object.entries(OLD_GIFT)) {
        for (const from of olds) await db.query('UPDATE system_settings SET `value` = ? WHERE `key` = ? AND `value` = ?', [to, key, from]);
      }
      if (redisClient) { try { await redisClient.del('settings:public'); } catch { /* ignore */ } }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/* ── The live catalog for the sample set (in-stock products with their notes), cached for 5 minutes ── */
let catalogCache = { at: 0, items: null };
async function catalog() {
  if (catalogCache.items && Date.now() - catalogCache.at < 5 * 60 * 1000) return catalogCache.items;
  const store = require('./store.service');
  let all = [];
  for (let page = 1; page <= 6; page++) {
    const r = await store.listProducts({ limit: 50, page, country_code: 'AE' });
    all = all.concat(r.products || []);
    if ((r.products || []).length < 50) break;
  }
  const items = all.filter((p) => p.in_stock && p.price > 0 && !p.is_bundle).map((p) => ({
    id: p.id, slug: p.slug, name: p.name, name_ar: p.name_ar || p.name, category_slug: p.category_slug,
    category: { en: p.category_name, ar: p.category_name_ar || p.category_name },
    line: { en: p.short_description || '', ar: p.short_description_ar || p.short_description || '' },
    price: p.price, size: p.size_label, image: p.primary_image, variants: p.variants || [],
    families: String(p.family_slugs || '').split(',').filter(Boolean), notes: [],
  }));
  if (items.length) {
    const ids = items.map((p) => p.id);
    const notes = await db.query(
      `SELECT pfn.product_id, fn.name, pfn.note_level AS level FROM product_fragrance_notes pfn
       JOIN fragrance_notes fn ON fn.id = pfn.note_id WHERE pfn.product_id IN (${ids.map(() => '?').join(',')})`, ids);
    const byId = Object.fromEntries(items.map((p) => [p.id, p]));
    notes.forEach((n) => byId[n.product_id]?.notes.push({ name: n.name, level: n.level }));
  }
  catalogCache = { at: Date.now(), items };
  return items;
}
const productView = (p) => p && ({
  id: p.id, slug: p.slug, name: p.name, name_ar: p.name_ar, category: p.category, line: p.line,
  price: p.price, size: p.size, image: p.image, variants: p.variants,
});

/** The set as saved with the creation: what the team sends or hands over, even if the catalog changes later. */
const SET_VERSION = 3; // 3 = five perfume vials (2 = six of any kind, 1 = four perfumes + a finish)
function snapshotOf({ samples }) {
  return {
    v: SET_VERSION,
    samples: samples.map((s) => ({ kind: s.kind, product: productView(s.product), match: s.match, why: s.why, how: s.how })),
  };
}
const formatOf = (kind) => ATELIER_SAMPLE_KINDS[kind] || ATELIER_SAMPLE_KINDS.vial;
/** Refresh a saved product with today's price, picture and sizes when it is still in the catalog. */
const refresh = (saved, items) => {
  const now = items.find((p) => p.id === saved?.id);
  return now ? productView(now) : saved;
};

/**
 * Result link code, readable: the result's name plus a short random ending, e.g. "majesty-of-the-shore-k7m2".
 * (Older results use "AL-XXXXX"; both keep working.)
 */
const newCode = (nameEn) => {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o/1/i/l
  let s = '';
  crypto.randomBytes(4).forEach((b) => { s += alphabet[b % alphabet.length]; });
  const slug = String(nameEn || 'my-scent').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '') || 'my-scent';
  return `${slug}-${s}`;
};
/** Old codes are upper case ("AL-XXXXX"), new ones lower case. */
const normCode = (c) => { const v = String(c || '').trim(); return /^al-[a-z0-9]{5}$/i.test(v) ? v.toUpperCase() : v.toLowerCase(); };
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

/** Keep only known answer values (the engine never sees free input except the label name). */
function cleanAnswers(a = {}) {
  const one = (k) => (OPTIONS[k].includes(a[k]) ? a[k] : undefined);
  const many = (k, max) => (Array.isArray(a[k]) ? [...new Set(a[k].filter((x) => OPTIONS[k].includes(x)))].slice(0, max) : []);
  return {
    who: one('who') || 'self',
    mood: many('mood', 2),
    place: one('place'),
    occasion: one('occasion'),
    loves: many('loves', 3),
    avoid: many('avoid', 3),
    intensity: Math.min(5, Math.max(1, parseInt(a.intensity, 10) || 3)),
  };
}

const publicView = (row) => ({
  code: row.code,
  formula: parse(row.formula),
  label_name: row.label_name || '',
  reserved: row.status !== 'created',
  samples_ordered: Boolean(row.samples_order_id),
  created_at: row.created_at,
});

class AtelierService {
  async create({ answers, label_name, lang }, ip) {
    await ensureSchema();
    const a = cleanAnswers(answers);
    if (!a.mood.length || !a.place || !a.occasion) throw err('Please answer every question');
    const seed = crypto.randomBytes(4).readUInt32BE(0);
    const formula = compose(a, seed);
    formula.set = snapshotOf(sampleSet(a, await catalog(), ATELIER_SAMPLE_COUNT));
    const label = String(label_name || '').replace(/[<>]/g, '').trim().slice(0, 40) || null;
    for (let i = 0; i < 4; i++) {
      const code = newCode(formula.name && formula.name.en);
      try {
        await db.query(
          'INSERT INTO atelier_creations (code, seed, lang, answers, formula, label_name, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [code, seed, lang === 'ar' ? 'ar' : 'en', JSON.stringify(a), JSON.stringify(formula), label, ip || null]
        );
        return { code, formula, label_name: label || '', reserved: false };
      } catch (e) {
        if (e.code !== 'ER_DUP_ENTRY') throw e; // retry only on a (very unlikely) code clash
      }
    }
    throw err('Could not save your creation, please try again', 500);
  }

  async get(code) {
    await ensureSchema();
    const [row] = await db.query('SELECT * FROM atelier_creations WHERE code = ? AND status <> ?', [normCode(code), 'archived']);
    if (!row) throw err('Creation not found', 404);
    const view = publicView(row);
    const answers = parse(row.answers);
    const items = await catalog();
    const set = await this._set(row, items);
    const { set: _omit, ...formula } = view.formula;
    return {
      ...view,
      formula,
      story: setStory(answers, view.formula.name, set.samples.length),
      samples: set.samples.map((s) => ({ ...s, format: { en: formatOf(s.kind).en, ar: formatOf(s.kind).ar }, product: refresh(s.product, items) })),
    };
  }

  /** The creation's saved set; older creations (other set versions) get today's six-sample set, saved for next time. */
  async _set(row, items) {
    const formula = parse(row.formula);
    // Current set, or samples already ordered / handed over: keep what the customer was promised
    if (formula.set?.v === SET_VERSION || (formula.set && (row.samples_order_id || ['ordered', 'gift_given'].includes(row.status)))) return formula.set;
    formula.set = snapshotOf(sampleSet(parse(row.answers), items || await catalog(), ATELIER_SAMPLE_COUNT));
    await db.query('UPDATE atelier_creations SET formula = ? WHERE id = ?', [JSON.stringify(formula), row.id]);
    return formula.set;
  }

  /**
   * For checkout: the free sample lines of a creation, after checking it can still be ordered.
   * @returns {{ id, code, lines: [{ product_id, product_name, product_name_ar, size_name, image_url }] }}
   */
  async samplesForOrder(code, phone) {
    await ensureSchema();
    const [row] = await db.query('SELECT * FROM atelier_creations WHERE code = ?', [normCode(code)]);
    if (!row || row.status === 'archived') throw err('These samples are no longer available. Play the Atelier again to get a new set.');
    if (row.samples_order_id) throw err('The free samples of this result were already ordered.');
    const digits = String(phone || '').replace(/\D/g, '').slice(-9);
    if (digits.length >= 7) {
      const recent = await db.query(
        `SELECT o.customer_phone FROM atelier_creations a JOIN orders o ON o.id = a.samples_order_id
         WHERE o.status <> 'cancelled' AND o.created_at > NOW() - INTERVAL ${Number(ATELIER_SAMPLES_PER_PHONE_DAYS)} DAY`
      );
      if (recent.some((o) => String(o.customer_phone || '').replace(/\D/g, '').slice(-9) === digits)) {
        throw err(`Free samples are limited to one set per phone number every ${ATELIER_SAMPLES_PER_PHONE_DAYS} days.`);
      }
    }
    const set = await this._set(row);
    const lines = set.samples.map((s) => ({
      product_id: s.product.id,
      product_name: s.product.name,
      product_name_ar: s.product.name_ar || s.product.name,
      size_name: formatOf(s.kind).size,
      image_url: s.product.image || null,
    }));
    if (!lines.length) throw err('These samples are no longer available. Play the Atelier again to get a new set.');
    return { id: row.id, code: row.code, lines };
  }

  /** After the order is saved: link it to the creation, which now counts as ordered. */
  async markSamplesOrdered(id, orderId, orderNumber) {
    await db.query(
      `UPDATE atelier_creations SET samples_order_id = ?, status = IF(status IN ('created', 'reserved', 'contacted'), 'ordered', status),
         admin_note = CONCAT_WS(' · ', NULLIF(admin_note, ''), ?) WHERE id = ?`,
      [orderId, `Free samples: order ${orderNumber}`, id]
    );
  }

  async reserve(code, { name, phone, email, size }) {
    await ensureSchema();
    const [row] = await db.query('SELECT id, status FROM atelier_creations WHERE code = ?', [normCode(code)]);
    if (!row || row.status === 'archived') throw err('Creation not found', 404);
    await db.query(
      `UPDATE atelier_creations SET name = ?, phone = ?, email = ?, size = ?,
         status = IF(status = 'created', 'reserved', status), reserved_at = COALESCE(reserved_at, CURRENT_TIMESTAMP)
       WHERE id = ?`,
      [name, phone, email || null, SIZES.includes(String(size)) ? String(size) : null, row.id]
    );
    return { reserved: true };
  }

  /* ── Admin ── */
  async listAdmin({ status, q, page = 1, limit = 30 } = {}) {
    await ensureSchema();
    const where = [];
    const params = [];
    if (STATUSES.includes(status)) { where.push('status = ?'); params.push(status); }
    else if (status === 'all') where.push("status <> 'archived'"); // every creation, reserved or not
    else where.push("status NOT IN ('created', 'archived')"); // default view: leads (reserved and later)
    if (q) { where.push('(code LIKE ? OR name LIKE ? OR phone LIKE ?)'); const like = `%${String(q).trim()}%`; params.push(like, like, like); }
    const w = `WHERE ${where.join(' AND ')}`;
    const lim = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
    const off = (Math.max(1, parseInt(page, 10) || 1) - 1) * lim;
    const rows = await db.query(
      `SELECT id, code, lang, answers, formula, label_name, name, phone, email, size, status, admin_note, created_at, reserved_at
       FROM atelier_creations ${w} ORDER BY COALESCE(reserved_at, created_at) DESC, id DESC LIMIT ${lim} OFFSET ${off}`,
      params
    );
    const [{ total }] = await db.query(`SELECT COUNT(*) AS total FROM atelier_creations ${w}`, params);
    const counts = await db.query('SELECT status, COUNT(*) AS n FROM atelier_creations GROUP BY status');
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    counts.forEach((c) => { byStatus[c.status] = Number(c.n); });
    return {
      items: rows.map((r) => ({ ...r, answers: parse(r.answers), formula: parse(r.formula) })),
      total: Number(total),
      counts: byStatus,
    };
  }

  async update(id, { status, admin_note }, adminId, req) {
    await ensureSchema();
    const [row] = await db.query('SELECT id, code FROM atelier_creations WHERE id = ?', [id]);
    if (!row) throw err('Creation not found', 404);
    if (status !== undefined && !STATUSES.includes(status)) throw err('Invalid status');
    await db.query(
      'UPDATE atelier_creations SET status = COALESCE(?, status), admin_note = COALESCE(?, admin_note) WHERE id = ?',
      [status ?? null, admin_note ?? null, id]
    );
    await loggerService.logAction({
      userId: adminId, userEmail: req?.user?.email, action: 'UPDATE_ATELIER_CREATION', category: 'settings',
      targetType: 'atelier_creation', targetId: id, targetLabel: `${row.code}${status ? ` (${status})` : ''}`, req,
    });
    return { success: true };
  }

  async remove(id, adminId, req) {
    await ensureSchema();
    const [row] = await db.query('SELECT id, code FROM atelier_creations WHERE id = ?', [id]);
    if (!row) throw err('Creation not found', 404);
    await db.query('DELETE FROM atelier_creations WHERE id = ?', [id]);
    await loggerService.logAction({
      userId: adminId, userEmail: req?.user?.email, action: 'DELETE_ATELIER_CREATION', category: 'settings',
      targetType: 'atelier_creation', targetId: id, targetLabel: row.code, req,
    });
    return { success: true };
  }
}

module.exports = new AtelierService();
module.exports.STATUSES = STATUSES;
module.exports.ensureSchema = ensureSchema;
