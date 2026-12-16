const router = require('express').Router();
const auth = require('../middleware/auth');
const { requirePermission } = require('../middleware/permission');
const brandingUpload = require('../middleware/brandingUpload');
const settingsController = require('../controllers/settings.controller');

// All admin settings routes require authentication
router.use(auth());

// ── Settings CRUD ──────────────────────────────────────────
router.get('/', requirePermission('settings.read'), settingsController.getSettings);
router.put('/', requirePermission('settings.update'), settingsController.updateSettings);

// ── Branding Upload (Logo & Favicon) ───────────────────────
router.post(
  '/upload',
  requirePermission('settings.update'),
  brandingUpload.single('file'),
  settingsController.uploadBrandingAsset
);

// ── Cache & Performance ────────────────────────────────────
router.post('/cache/flush', requirePermission('settings.update'), settingsController.flushCache);
router.post('/trash/empty', requirePermission('settings.update'), settingsController.emptyTrash);
router.post('/system/optimize', requirePermission('settings.update'), settingsController.optimizeDatabase);
router.get('/system/metrics', requirePermission('settings.read'), settingsController.getSystemMetrics);

// ── Email / Notifications Test ─────────────────────────────
router.post('/email/test', requirePermission('settings.update'), settingsController.testSmtp);
// Tell Bing & co. about every page in the sitemap (IndexNow)
router.post('/indexnow', requirePermission('settings.update'), async (req, res, next) => {
  try {
    const r = await require('../services/indexnow.service').submitSitemap();
    if (!r.ok) return res.status(502).json({ success: false, error: `Search engines did not accept the list (status ${r.status || 'no answer'}). Try again later.` });
    res.json({ success: true, message: `${r.count} pages sent to Bing and other IndexNow search engines`, count: r.count });
  } catch (e) { next(e); }
});

module.exports = router;
