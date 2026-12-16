/**
 * IndexNow: tells Bing (and Yandex, Seznam, Naver; ChatGPT search and Copilot read Bing) that a page
 * was added, changed or removed, so it is recrawled within hours instead of days.
 *
 * - The key is public by design: the storefront serves it at https://www.alaynaas.com/<key>.txt
 *   (d:/alaynaas-fe/public/<key>.txt). Change both together.
 * - Saving a product, category, journal article or policy page in the admin pings its English and
 *   Arabic URLs automatically (routes use indexNow.after(type)).
 * - Admin > Storefront > Pages > SEO has a button that submits every URL in the sitemap.
 * Errors are logged, never shown to the admin user and never block a save.
 */
const db = require('../config/db');
const logger = require('../config/winston');

const KEY = process.env.INDEXNOW_KEY || 'aa09555832c59394cd792189b445f6f3';
const SITE = (process.env.STOREFRONT_URL || 'https://www.alaynaas.com').replace(/\/$/, '');
const HOST = new URL(SITE).host;
const ENDPOINT = 'https://api.indexnow.org/indexnow';

/** Path builders per content type. Each URL is sent in English and Arabic. */
const TYPES = {
  product: { table: 'products', paths: (s) => [`/fragrance/${s}`], extra: ['/shop'] },
  category: { table: 'categories', paths: (s) => [`/shop/${s}`], extra: ['/shop'] },
  journal: { table: 'journal_entries', paths: (s) => [`/journal/${s}`], extra: ['/journal'] },
  page: { table: 'static_pages', paths: (s) => [`/policies/${s}`], extra: [] },
};

const both = (path) => [`${SITE}${path === '/' ? '/' : path}`, `${SITE}/ar${path === '/' ? '' : path}`];

/** Send up to 10,000 URLs. Returns { ok, status, count }. */
async function submit(urls) {
  const urlList = [...new Set(urls.filter((u) => typeof u === 'string' && u.startsWith(SITE)))].slice(0, 10000);
  if (!urlList.length || process.env.INDEXNOW_DISABLED === 'true') return { ok: true, status: 0, count: 0 };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList }),
      signal: ctrl.signal,
    });
    // 200 = accepted, 202 = accepted (key check pending). 4xx = key file or URL problem.
    const ok = r.status === 200 || r.status === 202;
    if (!ok) logger.warn(`[indexnow] ${r.status} for ${urlList.length} URL(s): ${(await r.text().catch(() => '')).slice(0, 200)}`);
    return { ok, status: r.status, count: urlList.length };
  } catch (e) {
    logger.warn(`[indexnow] request failed: ${e.message}`);
    return { ok: false, status: 0, count: urlList.length, error: e.message };
  } finally {
    clearTimeout(timer);
  }
}

async function slugsFor(type, ids) {
  const t = TYPES[type];
  const clean = ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!t || !clean.length) return [];
  try {
    const rows = await db.query(`SELECT slug FROM ${t.table} WHERE id IN (${clean.map(() => '?').join(',')})`, clean);
    return rows.map((r) => r.slug).filter(Boolean);
  } catch (e) {
    logger.warn(`[indexnow] slug lookup failed for ${type}: ${e.message}`);
    return [];
  }
}

function urlsFor(type, slugs) {
  const t = TYPES[type];
  return [...slugs.flatMap((s) => t.paths(s)), ...t.extra].flatMap(both);
}

/**
 * Route middleware: after a successful save or delete, ping the item's URLs.
 * The slug is read before the change (renames, deletes) and after it (new slug, new items).
 */
function after(type) {
  return async (req, res, next) => {
    const ids = [req.params.id, ...(Array.isArray(req.body?.ids) ? req.body.ids : [])].filter((x) => x != null);
    let before = [];
    try { before = await slugsFor(type, ids); } catch { /* ignore */ }

    let settle;
    const finished = new Promise((resolve) => { settle = resolve; });
    const json = res.json.bind(res);
    let payload;
    res.json = (body) => { payload = body; return json(body); };
    res.on('finish', () => settle());
    res.on('close', () => settle());

    const work = finished.then(async () => {
      if (res.statusCode >= 300) return;
      const createdId = payload?.data?.id;
      const afterSlugs = await slugsFor(type, ids.length ? ids : [createdId].filter(Boolean));
      const slugs = [...new Set([...before, ...afterSlugs, payload?.data?.slug].filter(Boolean))];
      if (!slugs.length) return;
      const r = await submit(urlsFor(type, slugs));
      if (r.ok && r.count) logger.info(`[indexnow] ${type}: sent ${r.count} URL(s)`);
    }).catch((e) => logger.warn(`[indexnow] ${e.message}`));
    try { require('@vercel/functions').waitUntil(work); } catch { /* not on Vercel */ }
    next();
  };
}

/** Every URL in the live sitemap (English and Arabic). */
async function submitSitemap() {
  const r = await fetch(`${SITE}/sitemap.xml`, { headers: { 'user-agent': 'ALAYNAAS-IndexNow/1.0' } });
  if (!r.ok) throw Object.assign(new Error(`The sitemap could not be read (${r.status})`), { statusCode: 502 });
  const xml = await r.text();
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  return submit(urls);
}

module.exports = { submit, submitSitemap, after, KEY };
