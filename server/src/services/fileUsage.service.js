/**
 * Where is a stored file (or anything inside a folder) used? Products, categories, brands, notes,
 * scent families, set items, journal, pages, settings (banners, logos) and user avatars.
 * Used by the File Manager so renaming or deleting a file never silently breaks an image on the site.
 *
 * Matching: stored values contain the file's path after "uploads/" (full Blob URL or "/uploads/..."),
 * plain or URL-encoded (spaces as %20). Candidates come from SQL LIKE, then an exact check in JS so
 * "a.jpg" does not match "a.jpg.jpeg".
 */
const db = require('../config/db');

const enc = (rel) => rel.split('/').map(encodeURIComponent).join('/');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const likeEsc = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// [label, SQL returning { label, val } rows for a LIKE pattern on each column]
const SOURCES = [
  ['Product', (cols) => `SELECT p.name AS label, pi.url AS val FROM product_images pi JOIN products p ON p.id = pi.product_id WHERE p.deleted_at IS NULL AND (${cols('pi.url')})`],
  ['Category', (cols) => `SELECT name AS label, CONCAT_WS(' ', image, icon_image, mobile_image) AS val FROM categories WHERE ${cols('image')} OR ${cols('icon_image')} OR ${cols('mobile_image')}`],
  ['Brand', (cols) => `SELECT name AS label, logo_url AS val FROM brands WHERE ${cols('logo_url')}`],
  ['Fragrance note', (cols) => `SELECT name AS label, image_url AS val FROM fragrance_notes WHERE ${cols('image_url')}`],
  ['Scent family', (cols) => `SELECT name AS label, icon_url AS val FROM olfactory_families WHERE ${cols('icon_url')}`],
  ['Set item', (cols) => `SELECT name AS label, image_url AS val FROM product_bundle_items WHERE ${cols('image_url')}`],
  ['Journal', (cols) => `SELECT title_en AS label, CONCAT_WS(' ', cover_image, content_en, content_ar) AS val FROM journal_entries WHERE ${cols('cover_image')} OR ${cols('content_en')} OR ${cols('content_ar')}`],
  ['Page', (cols) => `SELECT title_en AS label, CONCAT_WS(' ', content_en, content_ar) AS val FROM static_pages WHERE ${cols('content_en')} OR ${cols('content_ar')}`],
  ['Setting', (cols) => `SELECT \`key\` AS label, \`value\` AS val FROM system_settings WHERE ${cols('`value`')}`],
  ['User photo', (cols) => `SELECT full_name AS label, avatar_url AS val FROM users WHERE ${cols('avatar_url')}`],
];

/**
 * @param {string} rel  path inside uploads, e.g. "Products/formula 7.jpg" or a folder "Products"
 * @param {boolean} isDir  match everything inside the folder
 * @returns {Promise<string[]>} e.g. ["Product: Formula 7", "Setting: hero_slides"], at most 12
 */
async function usageOf(rel, isDir = false) {
  const tails = [...new Set([rel, enc(rel)])].map((r) => `uploads/${r}${isDir ? '/' : ''}`);
  const likes = tails.map((t) => `%${likeEsc(t)}%`);
  // exact check: the path must not continue with more name characters ("a.jpg" vs "a.jpg.jpeg")
  const res = tails.map((t) => new RegExp(escapeRe(t) + (isDir ? '' : '(?![\\w.%-])'), 'i'));
  const cols = (c) => `(${likes.map(() => `${c} LIKE ?`).join(' OR ')})`;

  const out = [];
  for (const [kind, sql] of SOURCES) {
    const q = sql(cols);
    const nCols = (q.match(/LIKE \?/g) || []).length;
    const params = Array.from({ length: nCols }, (_, i) => likes[i % likes.length]);
    let rows = [];
    try { rows = await db.query(q, params); } catch { continue; } // table missing in this install
    for (const r of rows) {
      if (res.some((re) => re.test(String(r.val || '')))) out.push(`${kind}: ${r.label}`);
    }
    if (out.length >= 12) break;
  }
  return [...new Set(out)].slice(0, 12);
}

module.exports = { usageOf };
