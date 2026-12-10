/**
 * Abandoned carts (Admin > Abandoned carts).
 *
 * The checkout saves a draft as soon as the shopper has typed a valid email or phone number
 * (POST /api/store/checkout-draft, keyed by a random token kept in their browser).
 * A draft is "abandoned" when no order followed within 30 minutes.
 * When an order is placed, matching drafts (same token, email or phone) are closed:
 *   ordered    the shopper finished on their own
 *   recovered  they finished after the team reminded them (email or WhatsApp)
 * The reminder link /cart?restore=<token> puts the exact bag back.
 *
 * Shoppers who never typed contact details cannot be contacted; they are summarised from analytics.
 */
const crypto = require('crypto');
const db = require('../config/db');
const mail = require('./mail.service');
const layout = require('./email-layout');

const err = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const phoneKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);
const ABANDON_AFTER_MIN = 30;

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = db.query(`
      CREATE TABLE IF NOT EXISTS checkout_drafts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        token CHAR(32) NOT NULL UNIQUE,
        name VARCHAR(150) NULL,
        email VARCHAR(150) NULL,
        phone VARCHAR(30) NULL,
        phone_key VARCHAR(12) NULL,
        lang VARCHAR(5) NULL,
        items JSON NOT NULL,
        item_count INT NOT NULL DEFAULT 0,
        value DECIMAL(12,2) NOT NULL DEFAULT 0,
        status VARCHAR(12) NOT NULL DEFAULT 'open',
        order_number VARCHAR(64) NULL,
        reminded_at DATETIME NULL,
        reminded_via VARCHAR(12) NULL,
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        INDEX idx_cd_status_updated (status, updated_at),
        INDEX idx_cd_email (email),
        INDEX idx_cd_phone (phone_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const utcNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const asUtc = (d) => (d ? (d instanceof Date ? d : new Date(`${String(d).replace(' ', 'T')}Z`)).toISOString() : null);
const parseItems = (v) => { if (Array.isArray(v)) return v; try { return JSON.parse(v || '[]'); } catch { return []; } };

/** Keep only the fields the storefront bag needs, with safe sizes. */
function cleanItems(items) {
  return (Array.isArray(items) ? items : []).slice(0, 30).map((i) => {
    const name = typeof i.name === 'object' && i.name ? { en: String(i.name.en || '').slice(0, 150), ar: String(i.name.ar || '').slice(0, 150) } : String(i.name || '').slice(0, 150);
    return {
      id: String(i.id || '').slice(0, 80), productId: Number(i.productId) || null, slug: String(i.slug || '').slice(0, 150),
      qty: Math.max(1, Math.min(99, parseInt(i.qty, 10) || 1)), price: Math.max(0, Number(i.price) || 0),
      name, image: String(i.image || '').slice(0, 500), size: String(i.size || '').slice(0, 50), variant: i.variant ? String(i.variant).slice(0, 50) : null,
      ...(i.samples ? { samples: i.samples } : {}),
    };
  }).filter((i) => i.id);
}

class AbandonedService {
  /** Storefront: create or update the shopper's draft. Returns { token }. */
  async saveDraft({ token, name, email, phone, lang, items }) {
    await ensureSchema();
    const list = cleanItems(items);
    const e = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? String(email).trim().toLowerCase().slice(0, 150) : null;
    const pk = phoneKey(phone);
    if (!list.length || (!e && pk.length < 9)) return { token: token || null }; // nothing worth keeping yet
    const value = Math.round(list.reduce((n, i) => n + i.price * i.qty, 0) * 100) / 100;
    const count = list.reduce((n, i) => n + i.qty, 0);
    const now = utcNow();
    const fields = [name ? String(name).trim().slice(0, 150) : null, e, pk.length >= 9 ? String(phone).trim().slice(0, 30) : null, pk.length >= 9 ? pk : null, lang === 'ar' ? 'ar' : 'en', JSON.stringify(list), count, value];

    if (token && /^[a-f0-9]{32}$/.test(token)) {
      const r = await db.query(
        `UPDATE checkout_drafts SET name = COALESCE(?, name), email = COALESCE(?, email), phone = COALESCE(?, phone), phone_key = COALESCE(?, phone_key),
           lang = ?, items = ?, item_count = ?, value = ?, updated_at = ? WHERE token = ? AND status = 'open'`,
        [...fields, now, token]
      );
      if (r.affectedRows) return { token };
    }
    const fresh = crypto.randomBytes(16).toString('hex');
    await db.query(
      `INSERT INTO checkout_drafts (token, name, email, phone, phone_key, lang, items, item_count, value, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [fresh, ...fields, now, now]
    );
    return { token: fresh };
  }

  /** Storefront: the bag saved in a draft (for the "complete your order" link). */
  async getDraftItems(token) {
    if (!/^[a-f0-9]{32}$/.test(String(token || ''))) throw err('This link is not valid.', 404);
    await ensureSchema();
    const [d] = await db.query('SELECT items, status FROM checkout_drafts WHERE token = ?', [token]);
    if (!d) throw err('This link is not valid.', 404);
    return { items: parseItems(d.items), status: d.status };
  }

  /** Called after an order is placed: close the shopper's open drafts. */
  async closeForOrder({ token, email, phone, orderNumber }) {
    await ensureSchema();
    const pk = phoneKey(phone);
    const e = email ? String(email).trim().toLowerCase() : '';
    await db.query(
      `UPDATE checkout_drafts SET status = IF(reminded_at IS NULL, 'ordered', 'recovered'), order_number = ?, updated_at = ?
        WHERE status = 'open' AND (token = ? OR (email IS NOT NULL AND email = ?) OR (phone_key IS NOT NULL AND phone_key = ?))
          AND updated_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)`,
      [orderNumber, utcNow(), token || '-', e || '-', pk.length >= 9 ? pk : '-']
    );
  }

  /* ───────── Admin ───────── */

  async list({ view = 'abandoned', page = 1 } = {}) {
    await ensureSchema();
    const lim = 25;
    const off = (Math.max(1, parseInt(page, 10) || 1) - 1) * lim;
    const where = view === 'recovered' ? "status = 'recovered'"
      : view === 'contacted' ? `status = 'open' AND reminded_at IS NOT NULL AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${ABANDON_AFTER_MIN} MINUTE)`
        : `status = 'open' AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${ABANDON_AFTER_MIN} MINUTE)`;
    const rows = await db.query(`SELECT * FROM checkout_drafts WHERE ${where} ORDER BY updated_at DESC LIMIT ${lim} OFFSET ${off}`);
    const [{ total }] = await db.query(`SELECT COUNT(*) AS total FROM checkout_drafts WHERE ${where}`);
    const [s] = await db.query(
      `SELECT
         SUM(status = 'open' AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${ABANDON_AFTER_MIN} MINUTE)) AS open_n,
         SUM(CASE WHEN status = 'open' AND updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${ABANDON_AFTER_MIN} MINUTE) THEN value ELSE 0 END) AS open_value,
         SUM(status = 'recovered') AS recovered_n, SUM(CASE WHEN status = 'recovered' THEN value ELSE 0 END) AS recovered_value,
         SUM(reminded_at IS NOT NULL) AS reminded_n
       FROM checkout_drafts WHERE created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)`
    );
    // Shoppers who added to cart but never gave contact details (last 30 days, from analytics)
    let anonymous = { sessions: 0, value: 0 };
    try {
      const [a] = await db.query(
        `SELECT COUNT(*) AS sessions, COALESCE(SUM(v), 0) AS value FROM (
           SELECT e.session_id, SUM(CASE WHEN e.type = 'add_to_cart' THEN e.value ELSE 0 END) AS v,
                  SUM(e.type = 'purchase') AS bought, SUM(e.type = 'checkout') AS checked
             FROM analytics_events e WHERE e.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
              AND e.type IN ('add_to_cart','checkout','purchase')
            GROUP BY e.session_id) x
         WHERE x.v > 0 AND x.bought = 0`
      );
      anonymous = { sessions: Number(a.sessions || 0), value: Math.round(Number(a.value || 0)) };
    } catch { /* analytics not set up yet */ }

    return {
      carts: rows.map((r) => ({
        id: r.id, name: r.name, email: r.email, phone: r.phone, lang: r.lang, items: parseItems(r.items), item_count: r.item_count,
        value: Number(r.value), status: r.status, order_number: r.order_number, reminded_at: asUtc(r.reminded_at), reminded_via: r.reminded_via,
        created_at: asUtc(r.created_at), updated_at: asUtc(r.updated_at), restore_url: restoreUrl(r),
      })),
      total: Number(total), limit: lim,
      stats: {
        abandoned: Number(s.open_n || 0), abandoned_value: Number(s.open_value || 0),
        recovered: Number(s.recovered_n || 0), recovered_value: Number(s.recovered_value || 0), reminded: Number(s.reminded_n || 0),
        anonymous_sessions: anonymous.sessions, anonymous_value: anonymous.value,
      },
    };
  }

  /** Email the shopper a link back to their bag (English or Arabic). */
  async sendReminder(id) {
    await ensureSchema();
    const [d] = await db.query('SELECT * FROM checkout_drafts WHERE id = ?', [id]);
    if (!d) throw err('Cart not found', 404);
    if (!d.email) throw err('This shopper left a phone number only. Use WhatsApp instead.');
    if (d.status !== 'open') throw err('This cart already became an order.');
    const ar = d.lang === 'ar';
    const items = parseItems(d.items);
    const names = items.map((i) => `${i.qty} × ${(ar && i.name && i.name.ar) || (i.name && i.name.en) || i.name}${i.size && !/^(set|standard)$/i.test(i.size) ? ` (${i.size})` : ''}`).join('\n');
    const first = String(d.name || '').trim().split(/\s+/)[0];
    const { replyTo } = await mail.loadConfig();
    const msg = layout.simple({
      lang: ar ? 'ar' : 'en', support: replyTo,
      title: ar ? 'حقيبتك بانتظارك' : 'Your bag is waiting',
      paragraphs: ar
        ? [first ? `مرحباً ${first}،` : 'مرحباً،', 'لاحظنا أنك لم تُكمل طلبك. احتفظنا بحقيبتك كما تركتها:', names, 'التوصيل في جميع أنحاء الإمارات، والدفع عند الاستلام.']
        : [first ? `Dear ${first},` : 'Hello,', 'You left something behind. We kept your bag exactly as it was:', names, 'Delivery across the UAE, and you pay when it arrives.'],
      cta: { href: restoreUrl(d), label: ar ? 'إكمال طلبي' : 'Complete my order' },
      closing: ar ? 'لديك سؤال؟ ما عليك سوى الرد على هذه الرسالة.' : 'Questions? Simply reply to this email.',
    });
    const r = await mail.send({ to: d.email, subject: ar ? 'حقيبتك لدى ALAYNAA’S بانتظارك' : 'Your ALAYNAA’S bag is waiting', ...msg }, { strict: true });
    await db.query("UPDATE checkout_drafts SET reminded_at = ?, reminded_via = 'email' WHERE id = ?", [utcNow(), id]);
    return { sent: r.sent, email: d.email };
  }

  /** The team messaged the shopper on WhatsApp (link opened from the admin). */
  async markContacted(id, via = 'whatsapp') {
    await ensureSchema();
    const r = await db.query('UPDATE checkout_drafts SET reminded_at = ?, reminded_via = ? WHERE id = ? AND status = \'open\'', [utcNow(), via === 'email' ? 'email' : 'whatsapp', id]);
    if (!r.affectedRows) throw err('Cart not found', 404);
    return { ok: true };
  }

  async dismiss(id) {
    await ensureSchema();
    await db.query("UPDATE checkout_drafts SET status = 'dismissed' WHERE id = ? AND status = 'open'", [id]);
    return { ok: true };
  }

  /** Drafts older than 90 days are removed (personal data is not kept longer than useful). */
  async purge() {
    await ensureSchema();
    await db.query('DELETE FROM checkout_drafts WHERE updated_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 90 DAY)');
  }
}

function restoreUrl(d) {
  return `${layout.SITE}${d.lang === 'ar' ? '/ar' : ''}/cart?restore=${d.token}`;
}

module.exports = new AbandonedService();
