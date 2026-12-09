/**
 * AnalyticsService: first-party store analytics (Admin > Analytics), no Google involved.
 *
 * The storefront sends small events to POST /api/store/collect:
 *   page_view, product_view, add_to_cart, checkout, purchase, and a "ping" every 30s while a tab is open.
 * Visitors are identified only by a random id kept in their browser (no cookies, no IP address stored).
 * Country and city come from the hosting provider's geo headers; device/browser from the user agent.
 *
 *   analytics_events  one row per event (pings excluded), times in UTC
 *   analytics_live    one row per session with last_seen, current page and stage (browsing/cart/checkout/purchased)
 *
 * Reports use Dubai time (UTC+4). Sales figures come from the orders table (the source of truth);
 * sessions, funnel, pages, sources and locations come from the events.
 */
const db = require('../config/db');
const { UAParser } = require('ua-parser-js');

const TZ_HOURS = 4; // Asia/Dubai, no daylight saving
const LIVE_MINUTES = 5;
const EVENT_TYPES = ['page_view', 'product_view', 'add_to_cart', 'checkout', 'purchase'];
const STAGE_RANK = { browsing: 0, cart: 1, checkout: 2, purchased: 3 };
const STAGE_OF = { add_to_cart: 'cart', checkout: 'checkout', purchase: 'purchased' };
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|monitor|preview|facebookexternalhit|whatsapp\/|telegrambot|curl|wget|python|axios|node-fetch|go-http/i;

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS analytics_events (
          id BIGINT AUTO_INCREMENT PRIMARY KEY,
          created_at DATETIME NOT NULL,
          session_id VARCHAR(24) NOT NULL,
          visitor_id VARCHAR(24) NOT NULL,
          is_new TINYINT(1) NOT NULL DEFAULT 0,
          type VARCHAR(20) NOT NULL,
          path VARCHAR(300) NULL,
          product_id INT NULL,
          order_number VARCHAR(64) NULL,
          value DECIMAL(12,2) NULL,
          source VARCHAR(60) NULL,
          medium VARCHAR(60) NULL,
          campaign VARCHAR(100) NULL,
          referrer VARCHAR(120) NULL,
          device VARCHAR(12) NULL,
          browser VARCHAR(30) NULL,
          os VARCHAR(30) NULL,
          country CHAR(2) NULL,
          city VARCHAR(80) NULL,
          lang VARCHAR(5) NULL,
          INDEX idx_ae_created (created_at),
          INDEX idx_ae_type_created (type, created_at),
          INDEX idx_ae_session (session_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      await db.query(`
        CREATE TABLE IF NOT EXISTS analytics_live (
          session_id VARCHAR(24) PRIMARY KEY,
          visitor_id VARCHAR(24) NOT NULL,
          started_at DATETIME NOT NULL,
          last_seen DATETIME NOT NULL,
          path VARCHAR(300) NULL,
          stage VARCHAR(12) NOT NULL DEFAULT 'browsing',
          source VARCHAR(60) NULL,
          device VARCHAR(12) NULL,
          country CHAR(2) NULL,
          city VARCHAR(80) NULL,
          INDEX idx_al_seen (last_seen)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/* ───────── Collecting ───────── */

const cut = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));

/** Where a session came from: UTM source first, then the referring site, else Direct. */
function classifySource({ utm_source, utm_medium, ref }) {
  if (utm_source) return { source: cut(String(utm_source).toLowerCase(), 60), medium: cut(utm_medium && String(utm_medium).toLowerCase(), 60) };
  const h = String(ref || '').toLowerCase().replace(/^www\./, '');
  if (!h || /(^|\.)alaynaas\.com$/.test(h)) return { source: 'Direct', medium: null };
  const rules = [
    [/(^|\.)google\./, 'Google', 'search'], [/(^|\.)bing\.com$/, 'Bing', 'search'], [/duckduckgo|yahoo\.|yandex|ecosia/, 'Other search', 'search'],
    [/instagram\.com$/, 'Instagram', 'social'], [/facebook\.com$|fb\.me$/, 'Facebook', 'social'], [/tiktok\.com$/, 'TikTok', 'social'],
    [/(^|\.)t\.co$|twitter\.com$|(^|\.)x\.com$/, 'X', 'social'], [/snapchat\.com$/, 'Snapchat', 'social'], [/youtube\.com$|youtu\.be$/, 'YouTube', 'social'],
    [/whatsapp\.com$|wa\.me$/, 'WhatsApp', 'social'], [/linkedin\.com$|lnkd\.in$/, 'LinkedIn', 'social'], [/pinterest\./, 'Pinterest', 'social'],
    [/chatgpt\.com$|openai\.com$|perplexity\.ai$|claude\.ai$|gemini\.google/, 'AI assistants', 'referral'],
  ];
  for (const [re, name, medium] of rules) if (re.test(h)) return { source: name, medium };
  return { source: cut(h, 60), medium: 'referral' };
}

function geo(req) {
  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
  let city = req.headers['x-vercel-ip-city'] || '';
  try { city = decodeURIComponent(city); } catch { /* keep raw */ }
  return { country: /^[A-Z]{2}$/.test(country) ? country : null, city: cut(city, 80) };
}

function deviceOf(ua) {
  const r = new UAParser(ua).getResult();
  const type = r.device.type === 'mobile' ? 'Mobile' : r.device.type === 'tablet' ? 'Tablet' : 'Desktop';
  return { device: type, browser: cut(r.browser.name, 30), os: cut(r.os.name, 30) };
}

const utcNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

class AnalyticsService {
  /** Store one event from the storefront. Silently ignores bots and malformed input. */
  async collect(body, req) {
    const ua = String(req.headers['user-agent'] || '');
    if (!ua || BOT.test(ua)) return { ok: true };
    const s = String(body.s || ''); const v = String(body.v || '');
    if (!/^[a-z0-9]{8,24}$/i.test(s) || !/^[a-z0-9]{8,24}$/i.test(v)) return { ok: true };
    const type = String(body.t || '');
    if (type !== 'ping' && !EVENT_TYPES.includes(type)) return { ok: true };
    await ensureSchema();

    const now = utcNow();
    const path = cut(String(body.p || '').split('#')[0], 300);
    const { country, city } = geo(req);
    const { device, browser, os } = deviceOf(ua);
    const { source, medium } = classifySource({ utm_source: body.us, utm_medium: body.um, ref: body.r });
    const stage = STAGE_OF[type] || 'browsing';

    // Live session row (also kept fresh by pings)
    await db.query(
      `INSERT INTO analytics_live (session_id, visitor_id, started_at, last_seen, path, stage, source, device, country, city)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE last_seen = VALUES(last_seen), path = COALESCE(VALUES(path), path),
         stage = CASE WHEN FIELD(VALUES(stage), 'browsing','cart','checkout','purchased') > FIELD(stage, 'browsing','cart','checkout','purchased') THEN VALUES(stage) ELSE stage END`,
      [s, v, now, now, path, stage, source, device, country, city]
    );
    if (type === 'ping') return { ok: true };

    const pid = parseInt(body.pid, 10);
    const val = Number(body.val);
    await db.query(
      `INSERT INTO analytics_events (created_at, session_id, visitor_id, is_new, type, path, product_id, order_number, value, source, medium, campaign, referrer, device, browser, os, country, city, lang)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [now, s, v, body.nv ? 1 : 0, type, path, Number.isFinite(pid) && pid > 0 ? pid : null, cut(body.o, 64),
        Number.isFinite(val) ? Math.max(0, Math.min(val, 9999999)) : null, source, medium, cut(body.uc, 100),
        cut(String(body.r || '').replace(/^www\./, ''), 120), device, browser, os, country, city, body.l === 'ar' ? 'ar' : 'en']
    );
    return { ok: true };
  }

  /** Drop events older than `months` (kept small for reporting speed) and stale live rows. */
  async purge(months = 25) {
    await ensureSchema();
    await db.query('DELETE FROM analytics_events WHERE created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MONTH) LIMIT 50000', [months]);
    await db.query('DELETE FROM analytics_live WHERE last_seen < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 DAY)');
  }

  /* ───────── Live view ───────── */

  async live() {
    await ensureSchema();
    const rows = await db.query(
      `SELECT session_id, path, stage, source, device, country, city, last_seen, started_at
         FROM analytics_live WHERE last_seen >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE)`,
      [LIVE_MINUTES]
    );
    const count = (key) => {
      const m = new Map();
      rows.forEach((r) => { const k = typeof key === 'function' ? key(r) : r[key]; if (k) m.set(k, (m.get(k) || 0) + 1); });
      return [...m.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n).slice(0, 8);
    };

    // Today in Dubai time
    const { startUtc } = dayRange(0);
    const [today] = await db.query(
      `SELECT COUNT(DISTINCT session_id) AS sessions, COUNT(DISTINCT visitor_id) AS visitors,
         COUNT(DISTINCT CASE WHEN type = 'add_to_cart' THEN session_id END) AS carts,
         COUNT(DISTINCT CASE WHEN type = 'checkout' THEN session_id END) AS checkouts,
         COUNT(DISTINCT CASE WHEN type = 'purchase' THEN session_id END) AS purchases
       FROM analytics_events WHERE created_at >= ?`,
      [startUtc]
    );
    const sales = await salesBetween(startUtc, utcNow());

    const recent = await db.query(
      `SELECT e.created_at, e.type, e.path, e.value, e.order_number, e.city, e.country, e.device, p.name AS product
         FROM analytics_events e LEFT JOIN products p ON p.id = e.product_id
        WHERE e.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY) AND e.type <> 'page_view'
        ORDER BY e.id DESC LIMIT 15`
    );

    return {
      now: rows.length,
      stages: { browsing: rows.filter((r) => r.stage === 'browsing').length, cart: rows.filter((r) => r.stage === 'cart').length, checkout: rows.filter((r) => r.stage === 'checkout').length, purchased: rows.filter((r) => r.stage === 'purchased').length },
      pages: count('path'),
      locations: count((r) => (r.city ? `${r.city}, ${r.country || ''}`.replace(/, $/, '') : r.country)),
      sources: count('source'),
      devices: count('device'),
      today: {
        sessions: Number(today.sessions), visitors: Number(today.visitors), carts: Number(today.carts), checkouts: Number(today.checkouts),
        purchases: Number(today.purchases), sales: sales.total, orders: sales.orders,
      },
      recent: recent.map((r) => ({ at: asUtc(r.created_at), type: r.type, path: r.path, product: r.product, value: r.value == null ? null : Number(r.value), order: r.order_number, place: r.city || r.country, device: r.device })),
      window_minutes: LIVE_MINUTES,
    };
  }

  /* ───────── Reports ───────── */

  /** `from` / `to` are Dubai dates (YYYY-MM-DD), inclusive. Compares with the same-length period before. */
  async report({ from, to }) {
    await ensureSchema();
    const range = dubaiRange(from, to);
    const prev = previousRange(range);
    const [cur, before] = await Promise.all([this.summary(range), this.summary(prev)]);

    const day = `DATE(DATE_ADD(created_at, INTERVAL ${TZ_HOURS} HOUR))`;
    const daily = await db.query(
      `SELECT ${day} AS d, COUNT(DISTINCT session_id) AS sessions, COUNT(DISTINCT visitor_id) AS visitors,
         SUM(type = 'page_view') AS views
       FROM analytics_events WHERE created_at >= ? AND created_at < ? GROUP BY d ORDER BY d`,
      [range.startUtc, range.endUtc]
    );
    const orders = await ordersBetween(range.startUtc, range.endUtc);
    const days = eachDay(range.from, range.to).map((d) => {
      const e = daily.find((r) => dstr(r.d) === d) || {};
      const o = orders.filter((x) => x.day === d);
      return { day: d, sessions: Number(e.sessions || 0), visitors: Number(e.visitors || 0), views: Number(e.views || 0), orders: o.length, sales: round(o.reduce((n, x) => n + x.total, 0)) };
    });

    const sessionsBy = async (col, limit = 8) => db.query(
      `SELECT ${col} AS label, COUNT(DISTINCT session_id) AS sessions,
         COUNT(DISTINCT CASE WHEN type = 'purchase' THEN session_id END) AS converted
       FROM analytics_events WHERE created_at >= ? AND created_at < ? AND ${col} IS NOT NULL
       GROUP BY ${col} ORDER BY sessions DESC LIMIT ${limit}`,
      [range.startUtc, range.endUtc]
    );
    const [sources, devices, countries, cities, pages, products] = await Promise.all([
      sessionsBy('source'), sessionsBy('device', 4), sessionsBy('country'), sessionsBy('city'),
      db.query(
        `SELECT path AS label, COUNT(*) AS views, COUNT(DISTINCT session_id) AS sessions
           FROM analytics_events WHERE type = 'page_view' AND created_at >= ? AND created_at < ?
          GROUP BY path ORDER BY views DESC LIMIT 10`,
        [range.startUtc, range.endUtc]
      ),
      db.query(
        `SELECT e.product_id AS id, p.name AS label, p.slug,
           SUM(e.type = 'product_view') AS views, SUM(e.type = 'add_to_cart') AS carts
         FROM analytics_events e JOIN products p ON p.id = e.product_id
        WHERE e.created_at >= ? AND e.created_at < ? AND e.type IN ('product_view','add_to_cart')
        GROUP BY e.product_id, p.name, p.slug ORDER BY views DESC LIMIT 10`,
        [range.startUtc, range.endUtc]
      ),
    ]);
    const sold = await db.query(
      `SELECT oi.product_id AS id, SUM(oi.quantity) AS units, SUM(oi.line_total) AS revenue
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.created_at >= ? AND o.created_at < ? AND o.deleted_at IS NULL AND o.status NOT IN ('cancelled','refunded','failed')
        GROUP BY oi.product_id`,
      [toDbTime(range.startUtc), toDbTime(range.endUtc)]
    );
    const soldMap = new Map(sold.map((r) => [r.id, r]));
    const toRows = (rows) => rows.map((r) => ({ label: r.label, sessions: Number(r.sessions), converted: Number(r.converted || 0) }));

    return {
      range: { from: range.from, to: range.to, prev_from: prev.from, prev_to: prev.to },
      totals: cur, previous: before,
      days,
      funnel: [
        { key: 'sessions', label: 'Sessions', n: cur.sessions },
        { key: 'product', label: 'Viewed a product', n: cur.product_sessions },
        { key: 'cart', label: 'Added to cart', n: cur.cart_sessions },
        { key: 'checkout', label: 'Reached checkout', n: cur.checkout_sessions },
        { key: 'purchase', label: 'Placed an order', n: cur.purchase_sessions },
      ],
      sources: toRows(sources), devices: toRows(devices), countries: toRows(countries), cities: toRows(cities),
      pages: pages.map((r) => ({ label: r.label, views: Number(r.views), sessions: Number(r.sessions) })),
      products: products.map((r) => {
        const s = soldMap.get(r.id);
        return { id: r.id, label: r.label, slug: r.slug, views: Number(r.views), carts: Number(r.carts), units: s ? Number(s.units) : 0, revenue: s ? round(Number(s.revenue)) : 0 };
      }),
    };
  }

  async summary(range) {
    const [e] = await db.query(
      `SELECT COUNT(DISTINCT session_id) AS sessions, COUNT(DISTINCT visitor_id) AS visitors, SUM(type = 'page_view') AS views,
         COUNT(DISTINCT CASE WHEN type = 'product_view' THEN session_id END) AS product_sessions,
         COUNT(DISTINCT CASE WHEN type = 'add_to_cart' THEN session_id END) AS cart_sessions,
         COUNT(DISTINCT CASE WHEN type = 'checkout' THEN session_id END) AS checkout_sessions,
         COUNT(DISTINCT CASE WHEN type = 'purchase' THEN session_id END) AS purchase_sessions,
         COUNT(DISTINCT CASE WHEN is_new = 0 THEN visitor_id END) AS returning
       FROM analytics_events WHERE created_at >= ? AND created_at < ?`,
      [range.startUtc, range.endUtc]
    );
    const s = await salesBetween(range.startUtc, range.endUtc);
    const sessions = Number(e.sessions || 0);
    const visitors = Number(e.visitors || 0);
    return {
      sales: s.total, orders: s.orders, aov: s.orders ? round(s.total / s.orders) : 0,
      sessions, visitors, views: Number(e.views || 0),
      product_sessions: Number(e.product_sessions || 0), cart_sessions: Number(e.cart_sessions || 0),
      checkout_sessions: Number(e.checkout_sessions || 0), purchase_sessions: Number(e.purchase_sessions || 0),
      conversion: sessions ? round((Number(e.purchase_sessions || 0) / sessions) * 100) : 0,
      returning_rate: visitors ? round((Number(e.returning || 0) / visitors) * 100) : 0,
    };
  }
}

/* ───────── Time helpers (Dubai days, UTC storage) ───────── */

const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dstr = (d) => (d instanceof Date ? fmt(d) : String(d).slice(0, 10));
const asUtc = (d) => (d instanceof Date ? d : new Date(`${String(d).replace(' ', 'T')}Z`)).toISOString();

/** Dubai date string for `offsetDays` from today, plus its UTC start. */
function dayRange(offsetDays) {
  const dubaiNow = new Date(Date.now() + TZ_HOURS * 3600e3);
  const day = new Date(Date.UTC(dubaiNow.getUTCFullYear(), dubaiNow.getUTCMonth(), dubaiNow.getUTCDate() + offsetDays));
  const start = new Date(day.getTime() - TZ_HOURS * 3600e3);
  return { day: fmt(day), startUtc: start.toISOString().slice(0, 19).replace('T', ' ') };
}

function dubaiRange(from, to) {
  const valid = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const today = dayRange(0).day;
  let f = valid(from) ? from : dayRange(-29).day;
  let t = valid(to) ? to : today;
  if (t > today) t = today;
  if (f > t) f = t;
  // at most 366 days
  const span = (Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / 864e5;
  if (span > 365) f = fmt(new Date(Date.parse(`${t}T00:00:00Z`) - 365 * 864e5));
  const start = new Date(Date.parse(`${f}T00:00:00Z`) - TZ_HOURS * 3600e3);
  const end = new Date(Date.parse(`${t}T00:00:00Z`) + 864e5 - TZ_HOURS * 3600e3);
  const sql = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
  return { from: f, to: t, startUtc: sql(start), endUtc: sql(end) };
}

function previousRange(r) {
  const days = (Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 864e5 + 1;
  const to = fmt(new Date(Date.parse(`${r.from}T00:00:00Z`) - 864e5));
  const from = fmt(new Date(Date.parse(`${to}T00:00:00Z`) - (days - 1) * 864e5));
  const start = new Date(Date.parse(`${from}T00:00:00Z`) - TZ_HOURS * 3600e3);
  const end = new Date(Date.parse(`${to}T00:00:00Z`) + 864e5 - TZ_HOURS * 3600e3);
  const sql = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
  return { from, to, startUtc: sql(start), endUtc: sql(end) };
}

function eachDay(from, to) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 864e5) out.push(fmt(new Date(t)));
  return out;
}

/** UTC "YYYY-MM-DD HH:MM:SS" -> Date, so mysql2 compares it correctly against TIMESTAMP columns. */
const toDbTime = (s) => new Date(`${s.replace(' ', 'T')}Z`);

/** Orders in a UTC window (excludes cancelled / refunded / failed and trashed), with their Dubai day. */
async function ordersBetween(startUtc, endUtc) {
  const rows = await db.query(
    `SELECT created_at, total_amount FROM orders
      WHERE created_at >= ? AND created_at < ? AND deleted_at IS NULL AND status NOT IN ('cancelled','refunded','failed')`,
    [toDbTime(startUtc), toDbTime(endUtc)]
  );
  return rows.map((r) => ({ day: fmt(new Date(new Date(r.created_at).getTime() + TZ_HOURS * 3600e3)), total: Number(r.total_amount) }));
}

async function salesBetween(startUtc, endUtc) {
  const o = await ordersBetween(startUtc, endUtc);
  return { orders: o.length, total: round(o.reduce((n, x) => n + x.total, 0)) };
}

module.exports = new AnalyticsService();
module.exports.classifySource = classifySource;
